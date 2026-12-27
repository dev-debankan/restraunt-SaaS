import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireActiveCustomerSession, touchCustomerSession } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { computeBill } from '@/lib/format';
import { isValidUuid } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';
import { broadcastSessionUpdate } from '@/lib/server/realtime';

const IDEM_RE = /^[A-Za-z0-9_-]{8,100}$/;
const ALLOWED_BODY_KEYS = new Set(['items', 'note', 'idempotencyKey']);
const ALLOWED_ITEM_KEYS = new Set(['id', 'quantity']);
const MAX_QTY_PER_ITEM = 20;
const MAX_ITEMS_PER_ORDER = 30;
const MAX_OPEN_ORDERS_PER_SESSION = 10;

interface OrderRequestItem {
  id?: unknown;
  quantity?: unknown;
}

export async function POST(req: Request) {
  const auth = await requireActiveCustomerSession();
  if ('response' in auth) return auth.response;

  const { session } = auth;
  if (session.status !== 'active') {
    return NextResponse.json(
      { error: 'Ask staff to accept your table before placing an order.' },
      { status: 403 }
    );
  }

  // Spec: 10 orders per minute per table session.
  const limited = await enforceRateLimit(req, 'customer_order', 10, 60, session.sessionId);
  if (limited) return limited;
  void touchCustomerSession(session.sessionId);

  const rawBody = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  // Reject unknown fields (blocks forged price, total, gst, discount, status, restaurant_id, table_id).
  const allowedKeys = ALLOWED_BODY_KEYS;
  for (const key of Object.keys(rawBody)) {
    if (!allowedKeys.has(key)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  const headerIdem = req.headers.get('idempotency-key')?.trim();
  const bodyIdem = typeof rawBody.idempotencyKey === 'string' ? rawBody.idempotencyKey.trim() : '';
  const idempotencyKey = headerIdem || bodyIdem;
  if (!idempotencyKey || !IDEM_RE.test(idempotencyKey)) {
    return NextResponse.json(
      { error: 'A valid Idempotency-Key (8-100 letters/numbers/_/-) is required.' },
      { status: 400 }
    );
  }

  const items = rawBody.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS_PER_ORDER) {
    return NextResponse.json(
      { error: `Add between 1 and ${MAX_ITEMS_PER_ORDER} items to place an order.` },
      { status: 400 }
    );
  }

  const note = typeof rawBody.note === 'string' ? rawBody.note.trim().slice(0, 300) : '';
  if (rawBody.note !== undefined && typeof rawBody.note !== 'string') {
    return NextResponse.json({ error: 'Note must be text.' }, { status: 400 });
  }

  const qtyByItemId = new Map<string, number>();
  let totalQty = 0;
  for (const entry of items as OrderRequestItem[]) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return NextResponse.json({ error: 'Invalid menu item entry.' }, { status: 400 });
    }
    for (const k of Object.keys(entry)) {
      if (!ALLOWED_ITEM_KEYS.has(k)) {
        return NextResponse.json({ error: 'Unknown field in order item.' }, { status: 400 });
      }
    }
    if (!isValidUuid(entry.id)) {
      return NextResponse.json({ error: 'Invalid menu item.' }, { status: 400 });
    }
    const q = typeof entry.quantity === 'number' ? entry.quantity : Number.NaN;
    if (!Number.isInteger(q) || q < 1 || q > MAX_QTY_PER_ITEM) {
      return NextResponse.json(
        { error: `Item quantity must be an integer between 1 and ${MAX_QTY_PER_ITEM}.` },
        { status: 400 }
      );
    }
    const nextQty = (qtyByItemId.get(entry.id) ?? 0) + q;
    if (nextQty > MAX_QTY_PER_ITEM) {
      return NextResponse.json(
        { error: `Maximum ${MAX_QTY_PER_ITEM} of a single item per order.` },
        { status: 400 }
      );
    }
    qtyByItemId.set(entry.id, nextQty);
    totalQty += q;
    if (totalQty > MAX_ITEMS_PER_ORDER) {
      return NextResponse.json(
        { error: `Maximum ${MAX_ITEMS_PER_ORDER} total items per order.` },
        { status: 400 }
      );
    }
  }

  const admin = createAdminSupabase();

  // Check idempotency key first so retries return the original order cleanly.
  const { data: existingOrder } = await (admin as any)
    .from('orders')
    .select('id, order_number, status, released_to_kitchen, subtotal_paise, gst_rate, gst_paise, total_paise, created_at')
    .eq('session_id', session.sessionId)
    .eq('restaurant_id', session.restaurantId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  if (existingOrder) {
    return NextResponse.json({ order: existingOrder, idempotent: true }, { status: 200 });
  }

  // Enforce max 10 open orders per table session.
  const { count: openCount } = await (admin as any)
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .eq('session_id', session.sessionId)
    .eq('restaurant_id', session.restaurantId)
    .in('status', ['Received', 'Preparing', 'Ready']);

  if ((openCount ?? 0) >= MAX_OPEN_ORDERS_PER_SESSION) {
    return NextResponse.json(
      { error: `Maximum ${MAX_OPEN_ORDERS_PER_SESSION} open orders allowed per table.` },
      { status: 409 }
    );
  }

  // Recalculate every price, item snapshot, GST rate, and order total cap strictly from the DB.
  const itemIds = Array.from(qtyByItemId.keys());
  const [restRes, menuRes] = await Promise.all([
    (admin as any)
      .from('restaurants')
      .select('gst_rate, max_order_total_paise, is_active')
      .eq('id', session.restaurantId)
      .single(),
    (admin as any)
      .from('menu_items')
      .select('id, name, is_veg, price_paise, is_available')
      .eq('restaurant_id', session.restaurantId)
      .in('id', itemIds),
  ]);

  if (restRes.error || !restRes.data || !restRes.data.is_active) {
    return NextResponse.json({ error: 'Ordering is unavailable for this restaurant.' }, { status: 503 });
  }
  if (menuRes.error || !menuRes.data) {
    return NextResponse.json({ error: 'Could not verify menu prices.' }, { status: 500 });
  }

  const menuMap = new Map<string, any>(
    (menuRes.data as any[]).map((item) => [item.id, item])
  );
  const lineItems: Array<{
    restaurant_id: string;
    menu_item_id: string;
    item_name: string;
    is_veg: boolean;
    unit_price_paise: number;
    quantity: number;
    line_total_paise: number;
  }> = [];

  let subtotalPaise = 0;
  for (const [itemId, quantity] of qtyByItemId.entries()) {
    const item = menuMap.get(itemId);
    if (!item || !item.is_available) {
      return NextResponse.json(
        { error: 'One or more items are no longer available. Refresh the menu.' },
        { status: 409 }
      );
    }
    const unitPrice = Number(item.price_paise);
    const lineTotal = unitPrice * quantity;
    subtotalPaise += lineTotal;
    lineItems.push({
      restaurant_id: session.restaurantId,
      menu_item_id: item.id,
      item_name: item.name,
      is_veg: Boolean(item.is_veg),
      unit_price_paise: unitPrice,
      quantity,
      line_total_paise: lineTotal,
    });
  }

  const bill = computeBill(subtotalPaise, Number(restRes.data.gst_rate));
  const maxOrderTotalPaise = Number(restRes.data.max_order_total_paise ?? 2500000);
  if (bill.totalPaise > maxOrderTotalPaise) {
    return NextResponse.json(
      { error: 'Order exceeds the maximum order total allowed by this restaurant.' },
      { status: 400 }
    );
  }

  const { data: order, error: orderErr } = await (admin as any)
    .from('orders')
    .insert({
      restaurant_id: session.restaurantId,
      table_id: session.tableId,
      session_id: session.sessionId,
      order_number: 0, // Assigned atomically by DB trigger.
      idempotency_key: idempotencyKey,
      status: 'Received',
      released_to_kitchen: true,
      subtotal_paise: bill.subtotalPaise,
      gst_rate: bill.gstRate,
      gst_paise: bill.gstPaise,
      total_paise: bill.totalPaise,
      note,
    })
    .select('id, order_number, status, released_to_kitchen, subtotal_paise, gst_rate, gst_paise, total_paise, created_at')
    .single();

  if (orderErr?.code === '23505') {
    const { data: winner } = await (admin as any)
      .from('orders')
      .select('id, order_number, status, released_to_kitchen, subtotal_paise, gst_rate, gst_paise, total_paise, created_at')
      .eq('session_id', session.sessionId)
      .eq('restaurant_id', session.restaurantId)
      .eq('idempotency_key', idempotencyKey)
      .single();
    if (winner) {
      return NextResponse.json({ order: winner, idempotent: true }, { status: 200 });
    }
  }

  if (orderErr || !order) {
    return NextResponse.json({ error: 'Could not place order. Please try again.' }, { status: 500 });
  }

  const { error: itemsErr } = await (admin as any).from('order_items').insert(
    lineItems.map((line) => ({ ...line, order_id: order.id }))
  );

  if (itemsErr) {
    await (admin as any).from('orders').update({ status: 'Cancelled', cancel_reason: 'Failed saving line items' }).eq('id', order.id);
    return NextResponse.json({ error: 'Could not save order items.' }, { status: 500 });
  }

  await logAudit({
    restaurantId: session.restaurantId,
    actorRole: 'customer',
    action: 'order_placed',
    entityType: 'order',
    entityId: order.id,
    metadata: {
      sessionId: session.sessionId,
      orderNumber: order.order_number,
      totalPaise: order.total_paise,
    },
    req,
  });

  await broadcastSessionUpdate(session.sessionId, 'order_update', {
    orderId: order.id,
    status: order.status,
  });

  return NextResponse.json({ order }, { status: 201 });
}
