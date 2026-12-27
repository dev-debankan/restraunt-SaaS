import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';

export async function GET(req: Request) {
  const auth = await requireStaff(['kitchen', 'manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'staff_board', 90, 60, auth.staff.user_id);
  if (limited) return limited;

  const restaurantId = auth.staff.restaurant_id!;
  const admin = createAdminSupabase();
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

  const [sessionsRes, ordersRes, paymentsRes] = await Promise.all([
    (admin as any)
      .from('table_sessions')
      .select('id, table_id, status, created_at, accepted_at, tables!inner(label)')
      .eq('restaurant_id', restaurantId)
      .in('status', ['pending_acceptance', 'active'])
      .order('created_at', { ascending: true }),
    (admin as any)
      .from('orders')
      .select(
        `id, order_number, table_id, session_id, status, released_to_kitchen, subtotal_paise, gst_rate, gst_paise, total_paise, note, created_at, updated_at,
         tables!inner(label),
         order_items(id, item_name, is_veg, quantity, unit_price_paise, line_total_paise)`
      )
      .eq('restaurant_id', restaurantId)
      .or(`status.in.(Received,Preparing,Ready),and(status.eq.Served,updated_at.gte.${twoHoursAgo})`)
      .order('created_at', { ascending: true }),
    (admin as any)
      .from('payments')
      .select('id, session_id, table_id, method, status, amount_paise, created_at')
      .eq('restaurant_id', restaurantId)
      .in('status', ['pending', 'confirmed']),
  ]);

  const sessions = (sessionsRes.data ?? []) as any[];
  const orders = (ordersRes.data ?? []) as any[];
  const payments = (paymentsRes.data ?? []) as any[];

  const pendingSessions = sessions
    .filter((s) => s.status === 'pending_acceptance')
    .map((s) => ({
      id: s.id,
      tableId: s.table_id,
      tableLabel: s.tables?.label ?? 'Table',
      createdAt: s.created_at,
      heldOrderCount: orders.filter((o) => o.session_id === s.id && !o.released_to_kitchen && o.status !== 'Cancelled').length,
    }));

  const activeSessions = sessions
    .filter((s) => s.status === 'active')
    .map((s) => {
      const sOrders = orders.filter((o) => o.session_id === s.id && o.status !== 'Cancelled');
      const totalPaise = sOrders.reduce((acc, o) => acc + Number(o.total_paise), 0);
      const paidPaise = payments
        .filter((p) => p.session_id === s.id && p.status === 'confirmed')
        .reduce((acc, p) => acc + Number(p.amount_paise), 0);
      return {
        id: s.id,
        tableId: s.table_id,
        tableLabel: s.tables?.label ?? 'Table',
        acceptedAt: s.accepted_at,
        orderCount: sOrders.length,
        totalPaise,
        paidPaise,
        unpaidPaise: Math.max(0, totalPaise - paidPaise),
        hasPendingPayment: payments.some((p) => p.session_id === s.id && p.status === 'pending'),
      };
    });

  // Kitchen queue strictly shows orders released after staff accepted the table.
  const kitchenOrders = orders
    .filter((o) => o.released_to_kitchen)
    .map((o) => ({
      ...o,
      tableLabel: o.tables?.label ?? 'Table',
    }));

  return NextResponse.json({
    restaurantId,
    role: auth.staff.role,
    pendingSessions,
    activeSessions,
    orders: kitchenOrders,
    pendingPaymentCount: payments.filter((p) => p.status === 'pending').length,
  });
}
