import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { isValidEmail } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';
import { isBreachedPassword } from '@/lib/server/password-check';

export async function GET(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_staff_get', 40, 60, auth.staff.user_id);
  if (limited) return limited;

  const admin = createAdminSupabase();
  const { data, error } = await (admin as any)
    .from('staff_profiles')
    .select('user_id, email, full_name, role, is_active, created_at')
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .order('created_at', { ascending: true });

  if (error) {
    return NextResponse.json({ error: 'Could not load staff accounts.' }, { status: 500 });
  }
  return NextResponse.json({ staff: data ?? [] });
}

export async function POST(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_staff_post', 10, 60, auth.staff.user_id);
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = new Set(['email', 'full_name', 'password', 'role']);
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const role = body.role === 'manager' || body.role === 'kitchen' ? body.role : null;

  if (!isValidEmail(email)) {
    return NextResponse.json({ error: 'Valid email is required.' }, { status: 400 });
  }
  if (!fullName || fullName.length > 120) {
    return NextResponse.json({ error: 'Full name is required.' }, { status: 400 });
  }
  if (password.length < 10 || password.length > 128) {
    return NextResponse.json({ error: 'Password must be at least 10 characters.' }, { status: 400 });
  }
  if (await isBreachedPassword(password)) {
    return NextResponse.json(
      { error: 'This password appears in known data breaches. Choose another.' },
      { status: 400 }
    );
  }
  if (!role) {
    return NextResponse.json({ error: 'Role must be manager or kitchen.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  const { data: createdUser, error: authErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role, restaurant_id: auth.staff.restaurant_id! },
  });

  if (authErr || !createdUser.user) {
    console.error('[manager/staff] createUser failed:', authErr?.code || 'unknown');
    return NextResponse.json(
      { error: 'Could not create staff account. The email may already be in use.' },
      { status: 400 }
    );
  }

  const { data: profile, error: profErr } = await (admin as any)
    .from('staff_profiles')
    .insert({
      user_id: createdUser.user.id,
      restaurant_id: auth.staff.restaurant_id!,
      email,
      full_name: fullName,
      role,
      is_active: true,
    })
    .select('user_id, email, full_name, role, is_active, created_at')
    .single();

  if (profErr || !profile) {
    await admin.auth.admin.deleteUser(createdUser.user.id);
    return NextResponse.json({ error: 'Could not save staff profile.' }, { status: 500 });
  }

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: 'manager',
    action: 'staff_created',
    entityType: 'staff_profile',
    entityId: profile.user_id,
    metadata: { role, email },
    req,
  });

  return NextResponse.json({ staff: profile }, { status: 201 });
}
