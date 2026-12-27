import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { getCurrentStaff } from '@/lib/server/auth';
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

  return NextResponse.json({ ok: true });
}
