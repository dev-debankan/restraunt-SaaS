import Link from 'next/link';
import { headers } from 'next/headers';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { PrintButton } from '@/components/PrintButton';
import { PrintTablesClient } from '@/components/PrintTablesClient';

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

  let { data, error } = await (admin as any)
    .from('tables')
    .select('id, label')
    .eq('restaurant_id', staff.restaurant_id!)
    .eq('is_active', true)
    .is('deleted_at', null)
    .order('label', { ascending: true });

  // Safe fallback if migration 0008_table_soft_delete.sql is not yet applied.
  if (error?.code === '42703') {
    ({ data } = await (admin as any)
      .from('tables')
      .select('id, label')
      .eq('restaurant_id', staff.restaurant_id!)
      .eq('is_active', true)
      .order('label', { ascending: true }));
  }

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

      <PrintTablesClient
        restaurantName={restaurant?.name ?? ''}
        tables={(data ?? []) as Array<{ id: string; label: string }>}
        appOrigin={appOrigin}
      />
    </div>
  );
}
