import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';

export async function GET(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_payments_get', 60, 60, auth.staff.user_id);
  if (limited) return limited;

  const restaurantId = auth.staff.restaurant_id!;
  const admin = createAdminSupabase();

  const [paymentsRes, sessionsRes, ordersRes] = await Promise.all([
    (admin as any)
      .from('payments')
      .select(
        `id, session_id, table_id, method, status, amount_paise, reference_note, created_at, confirmed_at,
         tables!inner(label)`
      )
      .eq('restaurant_id', restaurantId)
      .order('created_at', { ascending: false })
      .limit(100),
    (admin as any)
      .from('table_sessions')
      .select('id, table_id, status, created_at, accepted_at, tables!inner(label)')
      .eq('restaurant_id', restaurantId)
      .in('status', ['pending_acceptance', 'active'])
      .order('created_at', { ascending: true }),
    (admin as any)
      .from('orders')
      .select('session_id, total_paise, status')
      .eq('restaurant_id', restaurantId)
      .neq('status', 'Cancelled'),
  ]);

  const payments = (paymentsRes.data ?? []) as any[];
  const orders = (ordersRes.data ?? []) as any[];
  const openSessions = ((sessionsRes.data ?? []) as any[]).map((s) => {
    const totalPaise = orders
      .filter((o) => o.session_id === s.id)
      .reduce((acc, o) => acc + Number(o.total_paise), 0);
    const confirmedPaidPaise = payments
      .filter((p) => p.session_id === s.id && p.status === 'confirmed')
      .reduce((acc, p) => acc + Number(p.amount_paise), 0);
    return {
      id: s.id,
      tableLabel: s.tables?.label ?? 'Table',
      status: s.status,
      totalPaise,
      confirmedPaidPaise,
      unpaidPaise: Math.max(0, totalPaise - confirmedPaidPaise),
    };
  });

  return NextResponse.json({
    payments: payments.map((p) => ({
      ...p,
      tableLabel: p.tables?.label ?? 'Table',
    })),
    openSessions,
  });
}
