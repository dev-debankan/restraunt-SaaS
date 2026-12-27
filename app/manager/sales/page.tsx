import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { ManagerSalesClient } from '@/components/ManagerSalesClient';

export const dynamic = 'force-dynamic';

export default async function ManagerSalesPage() {
  await requireStaffPage(['manager']);
  return <ManagerSalesClient />;
}
