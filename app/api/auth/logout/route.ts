import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { getCurrentStaff, STAFF_SESSION_START_COOKIE } from '@/lib/server/auth';
import { logAudit } from '@/lib/server/audit';

export async function POST(req: Request) {
  const staff = await getCurrentStaff();
  const supabase = await createServerSupabase();
  await supabase.auth.signOut();

  if (staff) {
    await logAudit({
      restaurantId: staff.restaurant_id,
      actorUserId: staff.user_id,
      actorRole: staff.role,
      action: 'staff_logout',
      entityType: 'auth',
      entityId: staff.user_id,
      req,
    });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.delete(STAFF_SESSION_START_COOKIE);
  return res;
}
