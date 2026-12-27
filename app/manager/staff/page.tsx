import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { ManagerStaffClient } from '@/components/ManagerStaffClient';

export const dynamic = 'force-dynamic';

export default async function ManagerStaffPage() {
  const { staff } = await requireStaffPage(['manager']);
  const admin = createAdminSupabase();
  const { data } = await (admin as any)
    .from('staff_profiles')
    .select('user_id, email, full_name, role, is_active, created_at')
    .eq('restaurant_id', staff.restaurant_id!)
    .order('created_at', { ascending: true });

  return <ManagerStaffClient initialStaff={data ?? []} currentUserId={staff.user_id} />;
}
