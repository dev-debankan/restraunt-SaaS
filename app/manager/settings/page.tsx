import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { ManagerSettingsClient } from '@/components/ManagerSettingsClient';

export const dynamic = 'force-dynamic';

export default async function ManagerSettingsPage() {
  const { restaurant } = await requireStaffPage(['manager']);
  return (
    <ManagerSettingsClient
      initial={{
        gst_rate: Number(restaurant?.gst_rate ?? 5),
        max_order_total_rupees: Math.round(Number(restaurant?.max_order_total_paise ?? 2500000) / 100),
        upi_id: restaurant?.upi_id ?? null,
        payment_qr_url: restaurant?.payment_qr_url ?? null,
        sheet_url: restaurant?.sheet_url ?? null,
        sheet_range: restaurant?.sheet_range ?? 'Sheet1!A:H',
      }}
    />
  );
}
