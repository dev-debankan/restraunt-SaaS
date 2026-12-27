import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireActiveCustomerSession, touchCustomerSession } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { logAudit } from '@/lib/server/audit';
import { broadcastSessionUpdate } from '@/lib/server/realtime';
import type { PaymentMethod } from '@/lib/types';

const ALLOWED_METHODS: PaymentMethod[] = ['qr', 'counter', 'table'];
const ALLOWED_BODY_KEYS = new Set(['method', 'referenceNote']);

export async function POST(req: Request) {
  const auth = await requireActiveCustomerSession();
  if ('response' in auth) return auth.response;

  const { session } = auth;
  if (session.status !== 'active') {
    return NextResponse.json(
      { error: 'Ask staff to accept your table before paying.' },
      { status: 403 }
    );
  }
  const limited = await enforceRateLimit(req, 'customer_payment', 10, 60, session.sessionId);
  if (limited) return limited;
  void touchCustomerSession(session.sessionId);

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = ALLOWED_BODY_KEYS;
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  if (typeof body.method !== 'string' || !ALLOWED_METHODS.includes(body.method as PaymentMethod)) {
    return NextResponse.json({ error: 'Choose pay by QR, at counter, or at table.' }, { status: 400 });
  }
  if (body.referenceNote !== undefined && typeof body.referenceNote !== 'string') {
    return NextResponse.json({ error: 'Reference note must be text.' }, { status: 400 });
  }
  const method = body.method as PaymentMethod;
  const referenceNote =
    typeof body.referenceNote === 'string' ? body.referenceNote.trim().slice(0, 120) : '';

  const admin = createAdminSupabase();

  // Compute authoritative due balance strictly from DB (never trust client amount or status).
  const [ordersRes, paymentsRes] = await Promise.all([
    (admin as any)
      .from('orders')
      .select('total_paise, status')
      .eq('session_id', session.sessionId)
      .eq('restaurant_id', session.restaurantId),
    (admin as any)
      .from('payments')
      .select('id, status, amount_paise')
      .eq('session_id', session.sessionId)
      .eq('restaurant_id', session.restaurantId),
  ]);

  const totalPaise = ((ordersRes.data ?? []) as any[])
    .filter((o) => o.status !== 'Cancelled')
    .reduce((sum, o) => sum + Number(o.total_paise), 0);

  const confirmedPaidPaise = ((paymentsRes.data ?? []) as any[])
    .filter((p) => p.status === 'confirmed')
    .reduce((sum, p) => sum + Number(p.amount_paise), 0);

  const remainingDuePaise = totalPaise - confirmedPaidPaise;
  if (remainingDuePaise <= 0) {
    return NextResponse.json({ error: 'There is no unpaid balance for this table.' }, { status: 400 });
  }

  // Replace any existing pending request so the partial unique index stays clean.
  const existingPending = ((paymentsRes.data ?? []) as any[]).filter((p) => p.status === 'pending');
  for (const old of existingPending) {
    await (admin as any)
      .from('payments')
      .update({ status: 'rejected', reference_note: 'Replaced by updated customer request' })
      .eq('id', old.id)
      .eq('session_id', session.sessionId)
      .eq('restaurant_id', session.restaurantId)
      .eq('status', 'pending');
  }

  const { data: payment, error } = await (admin as any)
    .from('payments')
    .insert({
      restaurant_id: session.restaurantId,
      session_id: session.sessionId,
      table_id: session.tableId,
      method,
      status: 'pending', // Always stays pending until staff confirm.
      amount_paise: remainingDuePaise,
      reference_note: referenceNote,
    })
    .select('id, method, status, amount_paise, reference_note, created_at')
    .single();

  if (error?.code === '23505') {
    return NextResponse.json(
      { error: 'A payment request is already being processed. Please refresh.' },
      { status: 409 }
    );
  }
  if (error || !payment) {
    return NextResponse.json({ error: 'Could not submit payment request.' }, { status: 500 });
  }

  await logAudit({
    restaurantId: session.restaurantId,
    actorRole: 'customer',
    action: 'payment_requested',
    entityType: 'payment',
    entityId: payment.id,
    metadata: { sessionId: session.sessionId, method, amountPaise: remainingDuePaise },
    req,
  });

  await broadcastSessionUpdate(session.sessionId, 'payment_update', {
    paymentId: payment.id,
    status: 'pending',
  });

  return NextResponse.json({ payment }, { status: 201 });
}
