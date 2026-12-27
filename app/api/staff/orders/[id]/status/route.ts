import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { canTransitionOrderStatus, ORDER_STATUSES } from '@/lib/format';
import { isValidUuid } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';
import { broadcastSessionUpdate } from '@/lib/server/realtime';
import type { OrderStatus } from '@/lib/types';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['kitchen', 'manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'order_status', 90, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid order id.' }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = new Set(['status', 'reason']);
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  if (typeof body.status !== 'string' || !ORDER_STATUSES.includes(body.status as OrderStatus)) {
    return NextResponse.json({ error: 'Invalid order status.' }, { status: 400 });
  }
  if (body.reason !== undefined && typeof body.reason !== 'string') {
    return NextResponse.json({ error: 'Cancel reason must be text.' }, { status: 400 });
  }

  const nextStatus = body.status as OrderStatus;
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : null;

  const admin = createAdminSupabase();
  const { data: order, error } = await (admin as any)
    .from('orders')
    .select('id, restaurant_id, session_id, status, released_to_kitchen')
    .eq('id', id)
    .single();

  if (error || !order || order.restaurant_id !== auth.staff.restaurant_id) {
    return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
  }

  if (!order.released_to_kitchen) {
    return NextResponse.json(
      { error: 'Accept the table before updating its orders.' },
      { status: 409 }
    );
  }

  if (!canTransitionOrderStatus(order.status as OrderStatus, nextStatus)) {
    return NextResponse.json(
      {
        error:
          nextStatus === 'Cancelled'
            ? 'Orders can only be cancelled before Preparing.'
            : `Cannot move order from ${order.status} to ${nextStatus}.`,
      },
      { status: 409 }
    );
  }

  const patch: Record<string, unknown> = {
    status: nextStatus,
    status_updated_by: auth.staff.user_id,
  };
  if (nextStatus === 'Cancelled') {
    patch.cancelled_by = auth.staff.user_id;
    patch.cancelled_at = new Date().toISOString();
    patch.cancel_reason = reason || 'Cancelled by staff';
  }

  const { data: updated, error: updErr } = await (admin as any)
    .from('orders')
    .update(patch)
    .eq('id', order.id)
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .eq('status', order.status)
    .select('id, status, updated_at')
    .single();

  if (updErr || !updated) {
    return NextResponse.json({ error: 'Order status changed concurrently. Refresh and retry.' }, { status: 409 });
  }

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: auth.staff.role,
    action: nextStatus === 'Cancelled' ? 'order_cancelled' : 'order_status_updated',
    entityType: 'order',
    entityId: order.id,
    metadata: { from: order.status, to: nextStatus, reason: nextStatus === 'Cancelled' ? patch.cancel_reason : undefined },
    req,
  });

  await broadcastSessionUpdate(order.session_id, 'order_update', {
    orderId: order.id,
    status: nextStatus,
  });

  return NextResponse.json({ order: updated });
}
