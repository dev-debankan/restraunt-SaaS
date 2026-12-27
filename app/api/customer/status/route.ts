import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireActiveCustomerSession } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { deriveSessionChannel } from '@/lib/server/crypto';

export async function GET(req: Request) {
  const auth = await requireActiveCustomerSession();
  if ('response' in auth) return auth.response;

  const { session } = auth;
  const limited = await enforceRateLimit(req, 'customer_status', 60, 60, session.sessionId);
  if (limited) return limited;

  const admin = createAdminSupabase();

  const [ordersRes, paymentsRes] = await Promise.all([
    (admin as any)
      .from('orders')
      .select(
        `id, order_number, status, released_to_kitchen, subtotal_paise, gst_rate, gst_paise, total_paise, note, cancel_reason, created_at, updated_at,
         order_items(id, item_name, is_veg, unit_price_paise, quantity, line_total_paise)`
      )
      .eq('session_id', session.sessionId)
      .eq('restaurant_id', session.restaurantId)
      .order('created_at', { ascending: false }),
    (admin as any)
      .from('payments')
      .select('id, method, status, amount_paise, reference_note, created_at, confirmed_at')
      .eq('session_id', session.sessionId)
      .eq('restaurant_id', session.restaurantId)
      .order('created_at', { ascending: false }),
  ]);

  const orders = (ordersRes.data ?? []) as any[];
  const payments = (paymentsRes.data ?? []) as any[];

  const billable = orders.filter((o) => o.status !== 'Cancelled');
  const subtotalPaise = billable.reduce((s, o) => s + Number(o.subtotal_paise), 0);
  const gstPaise = billable.reduce((s, o) => s + Number(o.gst_paise), 0);
  const totalPaise = billable.reduce((s, o) => s + Number(o.total_paise), 0);
  const confirmedPaidPaise = payments
    .filter((p) => p.status === 'confirmed')
    .reduce((s, p) => s + Number(p.amount_paise), 0);
  const remainingDuePaise = Math.max(0, totalPaise - confirmedPaidPaise);
  const pendingPayment = payments.find((p) => p.status === 'pending') ?? null;

  return NextResponse.json({
    session: {
      tableLabel: session.tableLabel,
      restaurantName: session.restaurantName,
      gstRate: session.restaurantGstRate,
      status: session.status,
      upiId: session.restaurantUpiId,
      paymentQrUrl: session.restaurantPaymentQrUrl,
    },
    realtimeChannel: deriveSessionChannel(session.sessionId),
    orders,
    payments,
    summary: {
      subtotalPaise,
      gstRate: session.restaurantGstRate,
      gstPaise,
      totalPaise,
      confirmedPaidPaise,
      remainingDuePaise,
      pendingPayment,
    },
  });
}
