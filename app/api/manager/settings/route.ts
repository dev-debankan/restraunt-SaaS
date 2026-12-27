import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import {
  isSafeImageUrl,
  isValidSheetUrl,
  isValidUpiId,
  parseGstRate,
  sanitizeSheetRange,
} from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';

export async function GET(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_settings_get', 40, 60, auth.staff.user_id);
  if (limited) return limited;

  const admin = createAdminSupabase();
  const { data, error } = await (admin as any)
    .from('restaurants')
    .select(
      'id, name, slug, plan, is_active, gst_rate, max_order_total_paise, upi_id, payment_qr_url, sheet_url, sheet_range'
    )
    .eq('id', auth.staff.restaurant_id!)
    .single();

  if (error || !data) {
    return NextResponse.json({ error: 'Restaurant not found.' }, { status: 404 });
  }
  return NextResponse.json({ settings: data });
}

export async function PATCH(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_settings_patch', 20, 60, auth.staff.user_id);
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  // Reject unknown fields — managers cannot alter plan, is_active, slug, or inject arbitrary columns.
  const allowedKeys = new Set([
    'gst_rate',
    'max_order_total_paise',
    'upi_id',
    'payment_qr_url',
    'sheet_url',
    'sheet_range',
  ]);
  for (const key of Object.keys(body)) {
    if (!allowedKeys.has(key)) {
      return NextResponse.json({ error: 'Unknown field in settings.' }, { status: 400 });
    }
  }

  const patch: Record<string, unknown> = {};

  if (body.max_order_total_paise !== undefined) {
    const cap = Number(body.max_order_total_paise);
    if (!Number.isInteger(cap) || cap < 10000 || cap > 100000000) {
      return NextResponse.json(
        { error: 'Maximum order total must be between ₹100 and ₹10,00,000.' },
        { status: 400 }
      );
    }
    patch.max_order_total_paise = cap;
  }

  if (body.gst_rate !== undefined) {
    const rate = parseGstRate(body.gst_rate);
    if (rate === null) {
      return NextResponse.json({ error: 'GST rate must be between 0 and 28.' }, { status: 400 });
    }
    patch.gst_rate = rate;
  }

  if (body.upi_id !== undefined) {
    const raw = String(body.upi_id ?? '').trim();
    if (raw === '') {
      patch.upi_id = null;
    } else if (!isValidUpiId(raw)) {
      return NextResponse.json({ error: 'Enter a valid UPI ID (e.g. name@bank).' }, { status: 400 });
    } else {
      patch.upi_id = raw;
    }
  }

  if (body.payment_qr_url !== undefined) {
    const raw = String(body.payment_qr_url ?? '').trim();
    if (raw === '') {
      patch.payment_qr_url = null;
    } else if (!isSafeImageUrl(raw, true)) {
      return NextResponse.json(
        { error: 'Payment QR must be an https:// image URL or a PNG/JPEG/WebP image under 200 KB.' },
        { status: 400 }
      );
    } else {
      patch.payment_qr_url = raw;
    }
  }

  if (body.sheet_url !== undefined) {
    const raw = String(body.sheet_url ?? '').trim();
    if (raw === '') {
      patch.sheet_url = null;
    } else if (!isValidSheetUrl(raw)) {
      return NextResponse.json(
        { error: 'Sheet URL must be a valid Google Sheets link.' },
        { status: 400 }
      );
    } else {
      patch.sheet_url = raw;
    }
  }

  if (body.sheet_range !== undefined) {
    patch.sheet_range = sanitizeSheetRange(body.sheet_range);
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'No valid settings provided.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  const { data, error } = await (admin as any)
    .from('restaurants')
    .update(patch)
    .eq('id', auth.staff.restaurant_id!)
    .select(
      'id, name, slug, plan, is_active, gst_rate, max_order_total_paise, upi_id, payment_qr_url, sheet_url, sheet_range'
    )
    .single();

  if (error || !data) {
    return NextResponse.json({ error: 'Could not save settings.' }, { status: 500 });
  }

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: 'manager',
    action: 'restaurant_settings_updated',
    entityType: 'restaurant',
    entityId: auth.staff.restaurant_id,
    metadata: { fields: Object.keys(patch) },
    req,
  });

  return NextResponse.json({ settings: data });
}
