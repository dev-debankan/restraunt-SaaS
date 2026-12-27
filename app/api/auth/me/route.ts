import { NextResponse } from 'next/server';
import { getCurrentStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';

export async function GET(req: Request) {
  const limited = await enforceRateLimit(req, 'auth_me', 30, 60);
  if (limited) return limited;

  const staff = await getCurrentStaff();
  if (!staff) {
    return NextResponse.json({ error: 'No active staff profile found.' }, { status: 401 });
  }
  return NextResponse.json({
    userId: staff.user_id,
    role: staff.role,
    restaurantId: staff.restaurant_id,
    fullName: staff.full_name,
    email: staff.email,
    mustChangePassword: Boolean(staff.must_change_password),
  });
}
