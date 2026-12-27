import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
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
  const { data, error } = await (admin as any)
    .from('restaurants')
    .update(patch)
    .eq('id', id)
    .select(
      'id, name, slug, plan, is_active, sheet_url, sheet_range, gst_rate, last_menu_sync_at, last_menu_sync_status, created_at'
    )
    .single();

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
