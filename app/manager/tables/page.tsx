import { headers } from 'next/headers';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { ManagerTablesClient } from '@/components/ManagerTablesClient';

export const dynamic = 'force-dynamic';

export default async function ManagerTablesPage() {
  const { staff } = await requireStaffPage(['manager']);
  const admin = createAdminSupabase();
  const h = await headers();
  const rawHost = h.get('x-forwarded-host') || h.get('host') || 'localhost:3000';
  const host = /^[a-zA-Z0-9.:-]+$/.test(rawHost) ? rawHost : 'localhost:3000';
  const rawProto = h.get('x-forwarded-proto');
  const proto = rawProto === 'https' || rawProto === 'http' ? rawProto : host.startsWith('localhost') ? 'http' : 'https';
  const appOrigin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') || `${proto}://${host}`;

  const { data } = await (admin as any)
    .from('tables')
    .select('id, label, qr_token_rotated_at, is_active, accepts_scans')
    .eq('restaurant_id', staff.restaurant_id!)
    .order('label', { ascending: true });

  return <ManagerTablesClient initialTables={data ?? []} appOrigin={appOrigin} />;
}
