import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireActiveCustomerSession } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { getMenuFromCache, isRedisConfigured } from '@/lib/server/redis';
import { refreshMenuCacheFromDb } from '@/lib/server/menu-sync';
import { computeBill } from '@/lib/format';
import { isValidUuid } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';
import { broadcastSessionUpdate } from '@/lib/server/realtime';

interface OrderRequestItem {
  id?: unknown;
  quantity?: unknown;
}

export async function POST(req: Request) {
  const auth = await requireActiveCustomerSession();
  if ('response' in auth) return auth.response;

  const { session } = auth;
  const limited = await enforceRateLimit(req, 'customer_order', 12, 60, session.sessionId);
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as {
    items?: OrderRequestItem[];
    note?: unknown;
  } | null;

  if (!body || !Array.isArray(body.items) || body.items.length === 0 || body.items.length > 40) {
    return NextResponse.json({ error: 'Add at least one item to place an order.' }, { status: 400 });
  }

  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';

  // Aggregate duplicate IDs and validate quantities strictly.
  const qtyByItemId = new Map<string, number>();
  let totalQty = 0;
  for (const entry of body.items) {
    if (!entry || !isValidUuid(entry.id)) {
      return NextResponse.json({ error: 'Invalid menu item.' }, { status: 400 });
    }
    const q = typeof entry.quantity === 'number' ? Math.floor(entry.quantity) : Number.NaN;
    if (!Number.isInteger(q) || q < 1 || q > 50) {
      return NextResponse.json({ error: 'Item quantity must be between 1 and 50.' }, { status: 400 });
    }
    const nextQty = (qtyByItemId.get(entry.id) ?? 0) + q;
    if (nextQty > 50) {
      return NextResponse.json({ error: 'Maximum 50 of a single item per order.' }, { status: 400 });
    }
    qtyByItemId.set(entry.id, nextQty);
    totalQty += q;
    if (totalQty > 100) {
      return NextResponse.json({ error: 'Maximum 100 total items per order.' }, { status: 400 });
    }
  }

  // Price & availability strictly from server-side cached menu (never trust client prices/totals).
  let cachedMenu = await getMenuFromCache(session.restaurantId);
  if (!cachedMenu && !isRedisConfigured()) {
    const warmed = await refreshMenuCacheFromDb(session.restaurantId);
    if (warmed) cachedMenu = await getMenuFromCache(session.restaurantId);
  }
  if (!cachedMenu) {
    return NextResponse.json(
      { error: 'Menu cache is unavailable. Please ask staff to sync the menu.' },
      { status: 503 }
    );
  }

  const menuMap = new Map(cachedMenu.items.map((item) => [item.id, item]));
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
    if (!item || !item.isAvailable) {
      return NextResponse.json(
        { error: 'One or more items are no longer available. Refresh the menu.' },
        { status: 409 }
      );
    }
    const lineTotal = item.pricePaise * quantity;
    subtotalPaise += lineTotal;
    lineItems.push({
      restaurant_id: session.restaurantId,
      menu_item_id: item.id,
      item_name: item.name,
      is_veg: item.isVeg,
      unit_price_paise: item.pricePaise,
      quantity,
      line_total_paise: lineTotal,
    });
  }

  const bill = computeBill(subtotalPaise, session.restaurantGstRate);
  const releasedToKitchen = session.status === 'active';

  const admin = createAdminSupabase();
  const { data: order, error: orderErr } = await (admin as any)
    .from('orders')
    .insert({
      restaurant_id: session.restaurantId,
      table_id: session.tableId,
      session_id: session.sessionId,
      order_number: 0, // Assigned atomically by DB trigger.
      status: 'Received',
      released_to_kitchen: releasedToKitchen,
      subtotal_paise: bill.subtotalPaise,
      gst_rate: bill.gstRate,
      gst_paise: bill.gstPaise,
      total_paise: bill.totalPaise,
      note,
    })
    .select('id, order_number, status, released_to_kitchen, subtotal_paise, gst_rate, gst_paise, total_paise, created_at')
    .single();

  if (orderErr || !order) {
    return NextResponse.json({ error: 'Could not place order. Please try again.' }, { status: 500 });
  }

  const { error: itemsErr } = await (admin as any).from('order_items').insert(
    lineItems.map((line) => ({ ...line, order_id: order.id }))
  );

  if (itemsErr) {
    await (admin as any).from('orders').delete().eq('id', order.id);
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
      releasedToKitchen,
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
