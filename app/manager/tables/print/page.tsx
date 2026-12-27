import Link from 'next/link';
import { headers } from 'next/headers';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { QrCode } from '@/components/QrCode';
import { PrintButton } from '@/components/PrintButton';

export const dynamic = 'force-dynamic';

export default async function PrintTablesPage() {
  const { staff, restaurant } = await requireStaffPage(['manager']);
  const admin = createAdminSupabase();
  const h = await headers();
  const rawHost = h.get('x-forwarded-host') || h.get('host') || 'localhost:3000';
  const host = /^[a-zA-Z0-9.:-]+$/.test(rawHost) ? rawHost : 'localhost:3000';
  const rawProto = h.get('x-forwarded-proto');
  const proto = rawProto === 'https' || rawProto === 'http' ? rawProto : host.startsWith('localhost') ? 'http' : 'https';
  const appOrigin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') || `${proto}://${host}`;

  const { data } = await (admin as any)
    .from('tables')
    .select('id, label, qr_token')
    .eq('restaurant_id', staff.restaurant_id!)
    .eq('is_active', true)
    .order('label', { ascending: true });

  const tables = (data ?? []) as Array<{ id: string; label: string; qr_token: string }>;

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/manager/tables" className="text-sm text-stone-600 hover:underline">
            ← Back to tables
          </Link>
          <h1 className="mt-1 text-2xl font-semibold text-stone-900">Printable QR sheet</h1>
        </div>
        <PrintButton />
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {tables.map((t) => (
          <div
            key={t.id}
            className="print-card flex flex-col items-center rounded-xl border border-stone-300 bg-white p-5 text-center"
          >
            <div className="text-sm font-medium text-stone-600">{restaurant?.name}</div>
            <div className="mt-1 text-2xl font-semibold text-stone-900">{t.label}</div>
            <div className="my-3">
              <QrCode
                value={`${appOrigin}/t/${t.qr_token}`}
                size={180}
                label={`Table ${t.label} QR code`}
              />
            </div>
            <p className="text-xs text-stone-600">Scan to view menu and order</p>
          </div>
        ))}
      </div>
    </div>
  );
}
