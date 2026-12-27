import Link from 'next/link';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { formatDateTime, formatMoney } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function ManagerOverviewPage() {
  const { staff, restaurant } = await requireStaffPage(['manager']);
  const restaurantId = staff.restaurant_id!;
  const admin = createAdminSupabase();

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const [tablesRes, pendingPayRes, openSessRes, todayOrdersRes] = await Promise.all([
    (admin as any)
      .from('tables')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId)
      .eq('is_active', true),
    (admin as any)
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId)
      .eq('status', 'pending'),
    (admin as any)
      .from('table_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId)
      .in('status', ['pending_acceptance', 'active']),
    (admin as any)
      .from('orders')
      .select('total_paise, status')
      .eq('restaurant_id', restaurantId)
      .gte('created_at', startOfDay.toISOString()),
  ]);

  const todayValid = ((todayOrdersRes.data ?? []) as any[]).filter((o) => o.status !== 'Cancelled');
  const todayTotal = todayValid.reduce((s, o) => s + Number(o.total_paise), 0);

  const tiles = [
    { href: '/kitchen', title: 'Kitchen board', desc: 'Accept tables and update live order status' },
    { href: '/manager/menu', title: 'Menu sync', desc: 'Pull from Google Sheet and check bad rows' },
    { href: '/manager/tables', title: 'Tables & QR', desc: 'Manage tables, rotate links, print QR sheet' },
    { href: '/manager/payments', title: 'Payments', desc: 'Confirm QR, counter, and table payments' },
    { href: '/manager/sales', title: 'Sales', desc: 'Daily and monthly totals with GST' },
    { href: '/manager/settings', title: 'Settings', desc: 'GST rate, UPI ID, payment QR, sheet link' },
    { href: '/manager/staff', title: 'Staff accounts', desc: 'Add or disable manager and kitchen logins' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">{restaurant?.name ?? 'Dashboard'}</h1>
        <p className="mt-1 text-sm text-stone-600">
          Plan: {restaurant?.plan === 'one_time' ? 'One-time' : 'Monthly'} · GST{' '}
          {restaurant?.gst_rate ?? 0}% · Status: {restaurant?.is_active ? 'Active' : 'Paused'}
        </p>
      </div>

      {!restaurant?.is_active ? (
        <p className="rounded-xl border border-stone-400 bg-white px-4 py-3 text-sm text-stone-900">
          Your restaurant is currently paused by the platform admin. Customer QR ordering is disabled.
        </p>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">Orders today</div>
          <div className="mt-1 text-2xl font-semibold text-stone-900">{todayValid.length}</div>
          <div className="mt-1 text-xs text-stone-500">Billed {formatMoney(todayTotal)}</div>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">Open tables</div>
          <div className="mt-1 text-2xl font-semibold text-stone-900">{openSessRes.count ?? 0}</div>
          <div className="mt-1 text-xs text-stone-500">of {tablesRes.count ?? 0} active tables</div>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">Pending payments</div>
          <div className="mt-1 text-2xl font-semibold text-stone-900">{pendingPayRes.count ?? 0}</div>
          <div className="mt-1 text-xs text-stone-500">Awaiting confirmation</div>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">Last menu sync</div>
          <div className="mt-1 text-sm font-semibold text-stone-900">
            {formatDateTime(restaurant?.last_menu_sync_at)}
          </div>
          <div className="mt-1 text-xs text-stone-500">
            Status: {restaurant?.last_menu_sync_status ?? 'never'}
          </div>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((tile) => (
          <Link
            key={tile.href}
            href={tile.href}
            className="rounded-xl border border-stone-200 bg-white p-4 hover:border-[var(--accent)]"
          >
            <h2 className="text-base font-semibold text-stone-900">{tile.title}</h2>
            <p className="mt-1 text-sm text-stone-600">{tile.desc}</p>
          </Link>
        ))}
      </section>
    </div>
  );
}
