import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { StaffNav } from '@/components/StaffNav';
import { AdminDashboardClient } from '@/components/AdminDashboardClient';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const { staff } = await requireStaffPage(['super_admin']);
  const admin = createAdminSupabase();

  let restRes = await (admin as any)
    .from('restaurants')
    .select(
      'id, name, slug, plan, is_active, sheet_url, sheet_range, gst_rate, last_menu_sync_at, last_menu_sync_status, created_at'
    )
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  // Safe fallback if migration 0007_restaurant_soft_delete.sql is not yet applied.
  if (restRes.error?.code === '42703') {
    restRes = await (admin as any)
      .from('restaurants')
      .select(
        'id, name, slug, plan, is_active, sheet_url, sheet_range, gst_rate, last_menu_sync_at, last_menu_sync_status, created_at'
      )
      .order('created_at', { ascending: false });
  }

  const exportsRes = await (admin as any)
    .from('export_logs')
    .select('id, restaurant_id, format, status, target_sheet_url, error_message, created_at')
    .order('created_at', { ascending: false })
    .limit(20);

  return (
    <div className="min-h-screen bg-stone-50">
      <StaffNav role={staff.role} staffName={staff.full_name} />
      <main className="mx-auto max-w-6xl px-4 py-6">
        <AdminDashboardClient
          initialRestaurants={restRes.data ?? []}
          initialExports={exportsRes.data ?? []}
        />
      </main>
    </div>
  );
}
