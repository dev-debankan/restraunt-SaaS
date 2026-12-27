import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { isValidUuid } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ userId: string }> }
) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_staff_patch', 20, 60, auth.staff.user_id);
  if (limited) return limited;

  const { userId } = await context.params;
  if (!isValidUuid(userId)) {
    return NextResponse.json({ error: 'Invalid user id.' }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = new Set(['is_active', 'password']);
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  const admin = createAdminSupabase();
  const { data: target, error } = await (admin as any)
    .from('staff_profiles')
    .select('user_id, restaurant_id, role, is_active')
    .eq('user_id', userId)
    .single();

  if (
    error ||
    !target ||
    target.restaurant_id !== auth.staff.restaurant_id ||
    target.role === 'super_admin'
  ) {
    return NextResponse.json({ error: 'Staff member not found.' }, { status: 404 });
  }

  if (typeof body?.is_active === 'boolean') {
    if (userId === auth.staff.user_id && body.is_active === false) {
      return NextResponse.json({ error: 'You cannot deactivate your own account.' }, { status: 400 });
    }
    await (admin as any)
      .from('staff_profiles')
      .update({ is_active: body.is_active })
      .eq('user_id', userId)
      .eq('restaurant_id', auth.staff.restaurant_id!);

    // Revoke/ban in Supabase Auth immediately so existing JWT refresh/Realtime sessions stop working.
    await admin.auth.admin.updateUserById(userId, {
      ban_duration: body.is_active ? 'none' : '876000h',
    });
  }

  if (typeof body?.password === 'string' && body.password.length > 0) {
    if (body.password.length < 10 || body.password.length > 128) {
      return NextResponse.json({ error: 'Password must be at least 10 characters.' }, { status: 400 });
    }
    const { error: pwErr } = await admin.auth.admin.updateUserById(userId, {
      password: body.password,
    });
    if (pwErr) {
      return NextResponse.json({ error: 'Could not update password.' }, { status: 500 });
    }
  }

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: 'manager',
    action: 'staff_updated',
    entityType: 'staff_profile',
    entityId: userId,
    metadata: {
      is_active: typeof body?.is_active === 'boolean' ? body.is_active : undefined,
      passwordReset: typeof body?.password === 'string' && body.password.length > 0,
    },
    req,
  });

  return NextResponse.json({ ok: true });
}
