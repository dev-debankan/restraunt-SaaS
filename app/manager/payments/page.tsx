import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { ManagerPaymentsClient } from '@/components/ManagerPaymentsClient';

export const dynamic = 'force-dynamic';

export default async function ManagerPaymentsPage() {
  await requireStaffPage(['manager']);
  return <ManagerPaymentsClient />;
}
