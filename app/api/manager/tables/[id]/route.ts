import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { generateOpaqueToken, sha256Hex } from '@/lib/server/crypto';
import { isValidUuid } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_tables_patch', 30, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid table id.' }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = new Set(['label', 'is_active', 'accepts_scans', 'rotate']);
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  const patch: Record<string, unknown> = {};
  if (body.label !== undefined) {
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    if (!label || label.length > 40) {
      return NextResponse.json({ error: 'Label must be 1 to 40 characters.' }, { status: 400 });
    }
    patch.label = label;
  }
  if (typeof body.is_active === 'boolean') {
    patch.is_active = body.is_active;
  }
  if (typeof body.accepts_scans === 'boolean') {
    patch.accepts_scans = body.accepts_scans;
  }

  let newRawToken: string | null = null;
  if (body.rotate === true) {
    newRawToken = generateOpaqueToken(32);
    patch.qr_token_hash = sha256Hex(newRawToken);
    patch.qr_token_rotated_at = new Date().toISOString();
    patch.accepts_scans = true;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  const { data: table, error } = await (admin as any)
    .from('tables')
    .update(patch)
    .eq('id', id)
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .select('id, label, qr_token_rotated_at, is_active, accepts_scans')
    .single();

  if (error || !table) {
    return NextResponse.json({ error: 'Table not found or update failed.' }, { status: 404 });
  }

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: 'manager',
    action: body.rotate === true ? 'table_qr_rotated' : 'table_updated',
    entityType: 'table',
    entityId: table.id,
    metadata: { rotated: body.rotate === true, is_active: table.is_active, accepts_scans: table.accepts_scans },
    req,
  });

  return NextResponse.json({
    table: newRawToken ? { ...table, qr_token: newRawToken } : table,
  });
}
