import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createServerSupabase } from '../supabase/server';
import { createAdminSupabase } from '../supabase/admin';
import { sha256Hex } from './crypto';
import { isValidToken } from '../validate';
import type { StaffProfile, StaffRole, TableSessionStatus } from '../types';

export const TABLE_SESSION_COOKIE = 'table_session';
export const STAFF_SESSION_START_COOKIE = 'staff_session_started_at';
export const SESSION_IDLE_MS = 4 * 60 * 60 * 1000; // 4 hours idle expiry
export const ROLE_SESSION_SECONDS: Record<StaffRole, number> = {
  kitchen: 12 * 60 * 60, // 12 hours
  manager: 8 * 60 * 60, // 8 hours
  super_admin: 2 * 60 * 60, // 2 hours
};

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
    const role = profile.role as StaffRole;
    const maxAgeMs = ROLE_SESSION_SECONDS[role] * 1000;
    const cookieStore = await cookies();
    const startRaw = cookieStore.get(STAFF_SESSION_START_COOKIE)?.value;
    const startedMs = startRaw ? Number(startRaw) : user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : Date.now();
    if (Number.isFinite(startedMs) && Date.now() - startedMs > maxAgeMs) {
      return null;
    }

    return profile as StaffProfile;
  } catch {
    return null;
  }
}

export async function requireStaff(
  allowedRoles: StaffRole[],
  opts?: { restaurantId?: string; allowTempPassword?: boolean; allowPendingMfa?: boolean }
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
  if (staff.role === 'super_admin' && !opts?.allowPendingMfa) {
    const supabase = await createServerSupabase();
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== 'aal2') {
      return {
        response: NextResponse.json(
          { error: 'Two-factor authentication required for super admin.' },
          { status: 403 }
        ),
      };
    }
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
  reason?: 'missing' | 'invalid' | 'closed' | 'idle_expired' | 'rejected' | 'rotated' | 'paused';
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
      `id, restaurant_id, table_id, status, qr_token_version, last_active_at, updated_at, created_at,
       tables!inner(id, label, is_active, qr_token_rotated_at),
       restaurants!inner(id, name, is_active, gst_rate, upi_id, payment_qr_url)`
    )
    .eq('session_token_hash', hash)
    .single();

  if (error || !row) return { session: null, reason: 'invalid' };
  if (row.status === 'closed') return { session: null, reason: 'closed' };
  if (row.status === 'rejected') return { session: null, reason: 'rejected' };

  const lastActiveIso = row.last_active_at || row.updated_at || row.created_at;
  const lastActiveMs = new Date(lastActiveIso).getTime();
  if (!Number.isFinite(lastActiveMs) || Date.now() - lastActiveMs > SESSION_IDLE_MS) {
    const nowIso = new Date().toISOString();
    await (admin as any)
      .from('table_sessions')
      .update({ status: 'closed', closed_reason: 'idle_expired', closed_at: nowIso })
      .eq('id', row.id)
      .in('status', ['pending_acceptance', 'active']);
    await (admin as any)
      .from('tables')
      .update({ accepts_scans: false })
      .eq('id', row.table_id);
    return { session: null, reason: 'idle_expired' };
  }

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

export async function touchCustomerSession(sessionId: string): Promise<void> {
  const admin = createAdminSupabase();
  await (admin as any)
    .from('table_sessions')
    .update({ last_active_at: new Date().toISOString() })
    .eq('id', sessionId)
    .in('status', ['pending_acceptance', 'active']);
}

export async function requireActiveCustomerSession(): Promise<
  { session: CustomerSessionContext } | { response: NextResponse }
> {
  const { session, reason } = await getCustomerSession();
  if (!session) {
    const message =
      reason === 'closed' || reason === 'idle_expired'
        ? 'Ask staff to open this table.'
        : reason === 'rejected'
          ? 'This table request was declined by staff.'
          : reason === 'rotated'
            ? 'This QR link is no longer valid. Please ask staff for the latest QR code.'
            : reason === 'paused'
              ? 'Ordering is temporarily paused for this restaurant.'
              : 'Please scan your table QR code to continue.';
    const status =
      reason === 'closed' || reason === 'idle_expired' || reason === 'rotated'
        ? 410
        : reason === 'paused'
          ? 503
          : 401;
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
    maxAge: 60 * 60 * 4,
  });
}
