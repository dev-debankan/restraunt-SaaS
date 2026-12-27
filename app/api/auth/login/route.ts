import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { checkRateLimit } from '@/lib/server/redis';
import { getClientIp } from '@/lib/server/rate-limit';
import { logAudit } from '@/lib/server/audit';
import { isValidEmail } from '@/lib/validate';
import { sha256Hex } from '@/lib/server/crypto';
import { ROLE_SESSION_SECONDS, STAFF_SESSION_START_COOKIE } from '@/lib/server/auth';
import type { StaffRole } from '@/lib/types';

const MAX_FAILURES = 5;
const LOCKOUT_WINDOW_SECONDS = 15 * 60; // 15 minutes
const ALLOWED_KEYS = new Set(['email', 'password']);

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = ALLOWED_KEYS;
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!isValidEmail(email) || password.length === 0 || password.length > 128) {
    return NextResponse.json({ error: 'Invalid email or password.' }, { status: 400 });
  }

  const ip = getClientIp(req);
  const acctBucket = `login_fail_acct:${sha256Hex(email).slice(0, 24)}`;
  const ipBucket = `login_fail_ip:${ip}`;

  // Check both account and IP lockout windows (5 failures per 15 min -> lock 15 min).
  const [acctCheck, ipCheck] = await Promise.all([
    checkRateLimit(`${acctBucket}:probe`, 1000, LOCKOUT_WINDOW_SECONDS),
    checkRateLimit(`${ipBucket}:probe`, 1000, LOCKOUT_WINDOW_SECONDS),
  ]);
  void acctCheck;
  void ipCheck;

  const supabase = await createServerSupabase();
  const { data: lockAcct } = await (async () => {
    const { getRateLimitCount } = await import('@/lib/server/redis');
    const [a, p] = await Promise.all([
      getRateLimitCount(acctBucket),
      getRateLimitCount(ipBucket),
    ]);
    return { data: a >= MAX_FAILURES || p >= MAX_FAILURES };
  })();

  if (lockAcct) {
    await logAudit({
      actorRole: 'system',
      action: 'staff_login_locked',
      entityType: 'auth',
      metadata: { emailHash: sha256Hex(email).slice(0, 16) },
      req,
    });
    return NextResponse.json(
      { error: 'Too many failed sign-in attempts. Locked for 15 minutes.' },
      { status: 429, headers: { 'Retry-After': String(LOCKOUT_WINDOW_SECONDS) } }
    );
  }

  const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (signInErr || !signInData.user) {
    const [aRes, ipRes] = await Promise.all([
      checkRateLimit(acctBucket, MAX_FAILURES, LOCKOUT_WINDOW_SECONDS),
      checkRateLimit(ipBucket, MAX_FAILURES, LOCKOUT_WINDOW_SECONDS),
    ]);
    await logAudit({
      actorRole: 'system',
      action: 'staff_login_failed',
      entityType: 'auth',
      metadata: { emailHash: sha256Hex(email).slice(0, 16) },
      req,
    });
    if (!aRes.allowed || !ipRes.allowed) {
      return NextResponse.json(
        { error: 'Too many failed sign-in attempts. Locked for 15 minutes.' },
        { status: 429, headers: { 'Retry-After': String(LOCKOUT_WINDOW_SECONDS) } }
      );
    }
    return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
  }

  const admin = createAdminSupabase();
  const { data: profile } = await (admin as any)
    .from('staff_profiles')
    .select('user_id, restaurant_id, role, is_active, must_change_password, full_name')
    .eq('user_id', signInData.user.id)
    .single();

  if (!profile || !profile.is_active) {
    await supabase.auth.signOut();
    return NextResponse.json({ error: 'No active staff profile found for this account.' }, { status: 403 });
  }

  const role = profile.role as StaffRole;
  let mfaRequired = false;
  if (role === 'super_admin') {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    mfaRequired = aal?.currentLevel !== 'aal2';
  }

  await logAudit({
    restaurantId: profile.restaurant_id,
    actorUserId: profile.user_id,
    actorRole: role,
    action: 'staff_login',
    entityType: 'auth',
    entityId: profile.user_id,
    metadata: { mfaRequired },
    req,
  });

  const res = NextResponse.json({
    role,
    mustChangePassword: Boolean(profile.must_change_password),
    mfaRequired,
  });

  res.cookies.set(STAFF_SESSION_START_COOKIE, String(Date.now()), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: ROLE_SESSION_SECONDS[role],
  });

  return res;
}
