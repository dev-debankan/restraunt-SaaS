import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { logAudit } from '@/lib/server/audit';
import { broadcastSessionUpdate } from '@/lib/server/realtime';
import { isValidUuid } from '@/lib/validate';
import { formatMoney } from '@/lib/format';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['kitchen', 'manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'session_close', 30, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid session id.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  const { data: session, error } = await (admin as any)
    .from('table_sessions')
    .select('id, restaurant_id, table_id, status')
    .eq('id', id)
    .single();

  if (error || !session || session.restaurant_id !== auth.staff.restaurant_id) {
    return NextResponse.json({ error: 'Table session not found.' }, { status: 404 });
  }
  if (session.status === 'closed' || session.status === 'rejected') {
    return NextResponse.json({ error: 'This table session is already closed.' }, { status: 409 });
  }

  const [ordersRes, paymentsRes] = await Promise.all([
    (admin as any)
      .from('orders')
      .select('total_paise, status')
      .eq('session_id', session.id)
      .eq('restaurant_id', auth.staff.restaurant_id!),
    (admin as any)
      .from('payments')
      .select('amount_paise, status')
      .eq('session_id', session.id)
      .eq('restaurant_id', auth.staff.restaurant_id!),
  ]);

  const totalPaise = ((ordersRes.data ?? []) as any[])
    .filter((o) => o.status !== 'Cancelled')
    .reduce((acc, o) => acc + Number(o.total_paise), 0);

  const confirmedPaidPaise = ((paymentsRes.data ?? []) as any[])
    .filter((p) => p.status === 'confirmed')
    .reduce((acc, p) => acc + Number(p.amount_paise), 0);

  const unpaid = totalPaise - confirmedPaidPaise;
  if (unpaid > 0) {
    return NextResponse.json(
      { error: `Cannot close table: ${formatMoney(unpaid)} payment is still pending confirmation.` },
      { status: 409 }
    );
  }

  const nowIso = new Date().toISOString();
  const { data: closed, error: closeErr } = await (admin as any)
    .from('table_sessions')
    .update({
      status: 'closed',
      closed_reason: 'closed_by_staff',
      closed_by: auth.staff.user_id,
      closed_at: nowIso,
    })
    .eq('id', session.id)
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .in('status', ['pending_acceptance', 'active'])
    .select('id')
    .single();

  if (closeErr || !closed) {
    return NextResponse.json({ error: 'This table session is already closed.' }, { status: 409 });
  }

  // Block old QR link from silently reopening the table until staff reopen or rotate QR.
  await (admin as any)
    .from('tables')
    .update({ accepts_scans: false })
    .eq('id', session.table_id)
    .eq('restaurant_id', auth.staff.restaurant_id!);

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: auth.staff.role,
    action: 'table_session_closed',
    entityType: 'table_session',
    entityId: session.id,
    metadata: { tableId: session.table_id, totalPaise },
    req,
  });

  await broadcastSessionUpdate(session.id, 'session_update', { status: 'closed' });
  return NextResponse.json({ ok: true });
}
