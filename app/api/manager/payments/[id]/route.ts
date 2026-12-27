import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { isValidUuid } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';
import { broadcastSessionUpdate } from '@/lib/server/realtime';

const ALLOWED_KEYS = new Set(['action']);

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

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = ALLOWED_KEYS;
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }
  if (body.action !== 'confirm' && body.action !== 'reject') {
    return NextResponse.json({ error: 'Action must be confirm or reject.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  const { data: payment, error } = await (admin as any)
    .from('payments')
    .select('id, restaurant_id, session_id, status, amount_paise, method, confirmed_by, confirmed_at')
    .eq('id', id)
    .single();

  if (error || !payment || payment.restaurant_id !== auth.staff.restaurant_id) {
    return NextResponse.json({ error: 'Payment not found.' }, { status: 404 });
  }

  // Confirming twice does nothing the second time (idempotent no-op, keeps original confirmer).
  if (body.action === 'confirm' && payment.status === 'confirmed') {
    return NextResponse.json({ payment, alreadyConfirmed: true });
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
    .select('id, status, confirmed_by, confirmed_at')
    .single();

  if (updErr || !updated) {
    if (body.action === 'confirm') {
      const { data: current } = await (admin as any)
        .from('payments')
        .select('id, status, confirmed_by, confirmed_at')
        .eq('id', payment.id)
        .eq('restaurant_id', auth.staff.restaurant_id!)
        .single();
      if (current?.status === 'confirmed') {
        return NextResponse.json({ payment: current, alreadyConfirmed: true });
      }
    }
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

  return NextResponse.json({ payment: updated, alreadyConfirmed: false });
}
