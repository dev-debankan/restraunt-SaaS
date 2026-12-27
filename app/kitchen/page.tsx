import { redirect } from 'next/navigation';
import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { StaffNav } from '@/components/StaffNav';
import { KitchenBoardClient } from '@/components/KitchenBoardClient';

export const dynamic = 'force-dynamic';

export default async function KitchenPage() {
  const { staff, restaurant } = await requireStaffPage(['kitchen', 'manager', 'super_admin']);
  if (staff.role === 'super_admin' || !staff.restaurant_id) {
    redirect('/admin');
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <StaffNav
        role={staff.role}
        restaurantName={restaurant?.name ?? null}
        staffName={staff.full_name}
      />
      <main className="mx-auto max-w-6xl px-4 py-6">
        <KitchenBoardClient restaurantId={staff.restaurant_id} role={staff.role} />
      </main>
    </div>
  );
}
