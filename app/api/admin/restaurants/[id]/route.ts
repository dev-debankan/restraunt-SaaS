import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { deleteMenuCache } from '@/lib/server/redis';
import { isValidSheetUrl, isValidUuid, sanitizeSheetRange } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['super_admin']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'admin_rest_patch', 30, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid restaurant id.' }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = new Set(['plan', 'is_active', 'name', 'sheet_url', 'sheet_range']);
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  const patch: Record<string, unknown> = {};
  if (body.plan === 'one_time' || body.plan === 'monthly') {
    patch.plan = body.plan;
  }
  if (typeof body.is_active === 'boolean') {
    patch.is_active = body.is_active;
  }
  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 120) {
      return NextResponse.json({ error: 'Name must be 2 to 120 characters.' }, { status: 400 });
    }
    patch.name = name;
  }
  if (body.sheet_url !== undefined) {
    const raw = String(body.sheet_url ?? '').trim();
    if (raw === '') patch.sheet_url = null;
    else if (!isValidSheetUrl(raw)) {
      return NextResponse.json({ error: 'Invalid Google Sheet URL.' }, { status: 400 });
    } else patch.sheet_url = raw;
  }
  if (body.sheet_range !== undefined) {
    patch.sheet_range = sanitizeSheetRange(body.sheet_range);
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  let { data, error } = await (admin as any)
    .from('restaurants')
    .update(patch)
    .eq('id', id)
    .is('deleted_at', null)
    .select(
      'id, name, slug, plan, is_active, sheet_url, sheet_range, gst_rate, last_menu_sync_at, last_menu_sync_status, created_at'
    )
    .single();

  if (error?.code === '42703') {
    ({ data, error } = await (admin as any)
      .from('restaurants')
      .update(patch)
      .eq('id', id)
      .select(
        'id, name, slug, plan, is_active, sheet_url, sheet_range, gst_rate, last_menu_sync_at, last_menu_sync_status, created_at'
      )
      .single());
  }

  if (error || !data) {
    return NextResponse.json({ error: 'Restaurant not found.' }, { status: 404 });
  }

  await logAudit({
    restaurantId: id,
    actorUserId: auth.staff.user_id,
    actorRole: 'super_admin',
    action: 'restaurant_updated',
    entityType: 'restaurant',
    entityId: id,
    metadata: { fields: Object.keys(patch), is_active: patch.is_active, plan: patch.plan },
    req,
  });

  return NextResponse.json({ restaurant: data });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['super_admin']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'admin_rest_delete', 10, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid restaurant id.' }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  for (const k of Object.keys(body)) {
    if (k !== 'confirmName') {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }
  const confirmName = typeof body.confirmName === 'string' ? body.confirmName.trim() : '';

  const admin = createAdminSupabase();
  const { data: existing, error: fetchErr } = await (admin as any)
    .from('restaurants')
    .select('id, name, slug, deleted_at')
    .eq('id', id)
    .single();

  if (fetchErr?.code === '42703') {
    return NextResponse.json(
      {
        error:
          'Delete requires migration 0007_restaurant_soft_delete.sql to be applied in Supabase SQL Editor.',
      },
      { status: 503 }
    );
  }
  if (fetchErr || !existing || existing.deleted_at) {
    return NextResponse.json({ error: 'Restaurant not found.' }, { status: 404 });
  }

  if (confirmName.toLowerCase() !== String(existing.name).trim().toLowerCase()) {
    return NextResponse.json(
      { error: 'Restaurant name confirmation did not match.' },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();

  // Archive restaurant so immutable audit logs and order history remain intact.
  const { error: delErr } = await (admin as any)
    .from('restaurants')
    .update({ is_active: false, deleted_at: nowIso })
    .eq('id', id);

  if (delErr) {
    return NextResponse.json({ error: 'Could not delete restaurant.' }, { status: 500 });
  }

  // Disable tables & close open table sessions so old QR links stop working immediately.
  const [staffRes] = await Promise.all([
    (admin as any).from('staff_profiles').select('user_id').eq('restaurant_id', id),
    (admin as any)
      .from('tables')
      .update({ is_active: false, accepts_scans: false })
      .eq('restaurant_id', id),
    (admin as any)
      .from('table_sessions')
      .update({ status: 'closed', closed_by: auth.staff.user_id, closed_at: nowIso })
      .eq('restaurant_id', id)
      .in('status', ['pending_acceptance', 'active']),
    deleteMenuCache(id),
  ]);

  // Deactivate and ban restaurant staff accounts so they cannot sign in again.
  const staffIds: string[] = (staffRes.data ?? []).map((s: { user_id: string }) => s.user_id);
  if (staffIds.length > 0) {
    await (admin as any)
      .from('staff_profiles')
      .update({ is_active: false })
      .eq('restaurant_id', id);
    await Promise.allSettled(
      staffIds.map((uid) =>
        admin.auth.admin.updateUserById(uid, { ban_duration: '876000h' })
      )
    );
  }

  await logAudit({
    restaurantId: id,
    actorUserId: auth.staff.user_id,
    actorRole: 'super_admin',
    action: 'restaurant_deleted',
    entityType: 'restaurant',
    entityId: id,
    metadata: { name: existing.name, slug: existing.slug, disabledStaffCount: staffIds.length },
    req,
  });

  return NextResponse.json({ deletedId: id });
}
