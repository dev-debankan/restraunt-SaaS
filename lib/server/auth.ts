import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createServerSupabase } from '../supabase/server';
import { createAdminSupabase } from '../supabase/admin';
import { sha256Hex } from './crypto';
import { isValidToken } from '../validate';
import type { StaffProfile, StaffRole, TableSessionStatus } from '../types';

export const TABLE_SESSION_COOKIE = 'table_session';

export interface CustomerSessionContext {
  sessionId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantGstRate: number;
  restaurantUpiId: string | null;
  restaurantPaymentQrUrl: string | null;
  tableId: string;
  tableLabel: string;
  status: TableSessionStatus;
}

export async function getCurrentStaff(): Promise<StaffProfile | null> {
  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) return null;

    const admin = createAdminSupabase();
    const { data: profile, error: profErr } = await (admin as any)
      .from('staff_profiles')
      .select('user_id, restaurant_id, email, full_name, role, is_active, must_change_password')
      .eq('user_id', user.id)
      .single();

    if (profErr || !profile || !profile.is_active) return null;
    return profile as StaffProfile;
  } catch {
    return null;
  }
}

export async function requireStaff(
  allowedRoles: StaffRole[],
  opts?: { restaurantId?: string; allowTempPassword?: boolean }
): Promise<{ staff: StaffProfile } | { response: NextResponse }> {
  const staff = await getCurrentStaff();
  if (!staff) {
    return {
      response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
    };
  }
  if (staff.must_change_password && !opts?.allowTempPassword) {
    return {
      response: NextResponse.json(
        { error: 'Password change required before continuing.' },
        { status: 403 }
      ),
    };
  }
  if (!allowedRoles.includes(staff.role)) {
    return {
      response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    };
  }
  if (staff.role !== 'super_admin') {
    if (!staff.restaurant_id) {
      return {
        response: NextResponse.json({ error: 'No restaurant assigned' }, { status: 403 }),
      };
    }
    if (opts?.restaurantId && staff.restaurant_id !== opts.restaurantId) {
      return {
        response: NextResponse.json({ error: 'Cross-restaurant access denied' }, { status: 403 }),
      };
    }
  }
  return { staff };
}

export async function getCustomerSession(): Promise<{
  session: CustomerSessionContext | null;
  reason?: 'missing' | 'invalid' | 'closed' | 'rejected' | 'rotated' | 'paused';
}> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(TABLE_SESSION_COOKIE)?.value;
  if (!rawToken || !isValidToken(rawToken)) {
    return { session: null, reason: 'missing' };
  }

  const hash = sha256Hex(rawToken);
  const admin = createAdminSupabase();
  const { data: row, error } = await (admin as any)
    .from('table_sessions')
    .select(
      `id, restaurant_id, table_id, status, qr_token_version,
       tables!inner(id, label, is_active, qr_token_rotated_at),
       restaurants!inner(id, name, is_active, gst_rate, upi_id, payment_qr_url)`
    )
    .eq('session_token_hash', hash)
    .single();

  if (error || !row) return { session: null, reason: 'invalid' };
  if (row.status === 'closed') return { session: null, reason: 'closed' };
  if (row.status === 'rejected') return { session: null, reason: 'rejected' };

  const table = row.tables;
  const restaurant = row.restaurants;

  if (!table?.is_active) return { session: null, reason: 'rotated' };
  if (!restaurant?.is_active) return { session: null, reason: 'paused' };

  const versionMs = new Date(row.qr_token_version).getTime();
  const rotatedMs = new Date(table.qr_token_rotated_at).getTime();
  if (
    !Number.isFinite(versionMs) ||
    !Number.isFinite(rotatedMs) ||
    versionMs < rotatedMs ||
    (versionMs === rotatedMs && row.qr_token_version !== table.qr_token_rotated_at)
  ) {
    return { session: null, reason: 'rotated' };
  }

  return {
    session: {
      sessionId: row.id,
      restaurantId: row.restaurant_id,
      restaurantName: restaurant.name,
      restaurantGstRate: Number(restaurant.gst_rate),
      restaurantUpiId: restaurant.upi_id ?? null,
      restaurantPaymentQrUrl: restaurant.payment_qr_url ?? null,
      tableId: row.table_id,
      tableLabel: table.label,
      status: row.status as TableSessionStatus,
    },
  };
}

export async function requireActiveCustomerSession(): Promise<
  { session: CustomerSessionContext } | { response: NextResponse }
> {
  const { session, reason } = await getCustomerSession();
  if (!session) {
    const message =
      reason === 'closed'
        ? 'This table session has ended. Please scan the QR code again.'
        : reason === 'rejected'
          ? 'This table request was declined by staff.'
          : reason === 'rotated'
            ? 'This QR link is no longer valid. Please ask staff for the latest QR code.'
            : reason === 'paused'
              ? 'Ordering is temporarily paused for this restaurant.'
              : 'Please scan your table QR code to continue.';
    const status = reason === 'closed' || reason === 'rotated' ? 410 : reason === 'paused' ? 503 : 401;
    const response = NextResponse.json({ error: message, reason }, { status });
    response.cookies.delete(TABLE_SESSION_COOKIE);
    return { response };
  }
  return { session };
}

export function setTableSessionCookie(res: NextResponse, rawToken: string): void {
  res.cookies.set(TABLE_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 8,
  });
}
