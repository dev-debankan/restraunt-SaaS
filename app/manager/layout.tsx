import { redirect } from 'next/navigation';
import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { StaffNav } from '@/components/StaffNav';

export default async function ManagerLayout({ children }: { children: React.ReactNode }) {
  const { staff, restaurant } = await requireStaffPage(['manager', 'super_admin']);
  if (staff.role === 'super_admin' && !staff.restaurant_id) {
    redirect('/admin');
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <StaffNav
        role={staff.role}
        restaurantName={restaurant?.name ?? null}
        staffName={staff.full_name}
      />
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
