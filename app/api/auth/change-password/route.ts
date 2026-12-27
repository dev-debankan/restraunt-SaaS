import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getCurrentStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { logAudit } from '@/lib/server/audit';

export async function POST(req: Request) {
  const limited = await enforceRateLimit(req, 'change_password', 10, 60);
  if (limited) return limited;

  const staff = await getCurrentStaff();
  if (!staff) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as {
    newPassword?: unknown;
  } | null;

  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
  if (newPassword.length < 10 || newPassword.length > 128) {
    return NextResponse.json(
      { error: 'New password must be at least 10 characters.' },
      { status: 400 }
    );
  }

  const admin = createAdminSupabase();
  const { error: pwErr } = await admin.auth.admin.updateUserById(staff.user_id, {
    password: newPassword,
  });
  if (pwErr) {
    return NextResponse.json({ error: 'Could not update password.' }, { status: 500 });
  }

  await (admin as any)
    .from('staff_profiles')
    .update({ must_change_password: false })
    .eq('user_id', staff.user_id);

  await logAudit({
    restaurantId: staff.restaurant_id,
    actorUserId: staff.user_id,
    actorRole: staff.role,
    action: 'staff_password_changed',
    entityType: 'staff_profile',
    entityId: staff.user_id,
    req,
  });

  return NextResponse.json({
    ok: true,
    redirectTo:
      staff.role === 'super_admin'
        ? '/admin'
        : staff.role === 'manager'
          ? '/manager'
          : '/kitchen',
  });
}
