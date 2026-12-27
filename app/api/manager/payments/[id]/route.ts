import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { isValidUuid } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';
import { broadcastSessionUpdate } from '@/lib/server/realtime';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_payment_upd', 40, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid payment id.' }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
  if (!body || (body.action !== 'confirm' && body.action !== 'reject')) {
    return NextResponse.json({ error: 'Action must be confirm or reject.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  const { data: payment, error } = await (admin as any)
    .from('payments')
    .select('id, restaurant_id, session_id, status, amount_paise, method')
    .eq('id', id)
    .single();

  if (error || !payment || payment.restaurant_id !== auth.staff.restaurant_id) {
    return NextResponse.json({ error: 'Payment not found.' }, { status: 404 });
  }

  if (payment.status !== 'pending') {
    return NextResponse.json({ error: 'Only pending payments can be updated.' }, { status: 409 });
  }

  const nextStatus = body.action === 'confirm' ? 'confirmed' : 'rejected';
  const patch: Record<string, unknown> = { status: nextStatus };
  if (nextStatus === 'confirmed') {
    patch.confirmed_by = auth.staff.user_id;
    patch.confirmed_at = new Date().toISOString();
  }

  const { data: updated, error: updErr } = await (admin as any)
    .from('payments')
    .update(patch)
    .eq('id', payment.id)
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .eq('status', 'pending')
    .select('id, status, confirmed_at')
    .single();

  if (updErr || !updated) {
    return NextResponse.json({ error: 'Payment was already updated.' }, { status: 409 });
  }

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: auth.staff.role,
    action: nextStatus === 'confirmed' ? 'payment_confirmed' : 'payment_rejected',
    entityType: 'payment',
    entityId: payment.id,
    metadata: { sessionId: payment.session_id, method: payment.method, amountPaise: payment.amount_paise },
    req,
  });

  await broadcastSessionUpdate(payment.session_id, 'payment_update', {
    paymentId: payment.id,
    status: nextStatus,
  });

  return NextResponse.json({ payment: updated });
}
