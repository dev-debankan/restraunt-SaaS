'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { computeBill, formatDateTime, formatMoney } from '@/lib/format';
import { buildUpiPaymentUri } from '@/lib/validate';
import type { CachedMenu, OrderStatus, PaymentMethod } from '@/lib/types';
import { QrCode } from './QrCode';

interface OrderItemDTO {
  id: string;
  item_name: string;
  is_veg: boolean;
  unit_price_paise: number;
  quantity: number;
  line_total_paise: number;
}

interface OrderDTO {
  id: string;
  order_number: number;
  status: OrderStatus;
  released_to_kitchen: boolean;
  subtotal_paise: number;
  gst_rate: number;
  gst_paise: number;
  total_paise: number;
  note: string;
  cancel_reason: string | null;
  created_at: string;
  order_items: OrderItemDTO[];
}

interface PaymentDTO {
  id: string;
  method: PaymentMethod;
  status: 'pending' | 'confirmed' | 'rejected';
  amount_paise: number;
  reference_note: string;
  created_at: string;
  confirmed_at: string | null;
}

interface StatusPayload {
  session: {
    tableLabel: string;
    restaurantName: string;
    gstRate: number;
    status: string;
    upiId: string | null;
    paymentQrUrl: string | null;
  };
  realtimeChannel: string;
  orders: OrderDTO[];
  payments: PaymentDTO[];
  summary: {
    subtotalPaise: number;
    gstRate: number;
    gstPaise: number;
    totalPaise: number;
    confirmedPaidPaise: number;
    remainingDuePaise: number;
    pendingPayment: PaymentDTO | null;
  };
}

const STEPS: OrderStatus[] = ['Received', 'Preparing', 'Ready', 'Served'];

function VegMark({ isVeg }: { isVeg: boolean }) {
  return (
    <span
      title={isVeg ? 'Veg' : 'Non-veg'}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border ${
        isVeg ? 'border-[var(--accent)]' : 'border-stone-700'
      }`}
    >
      <span
        className={`h-2 w-2 rounded-full ${isVeg ? 'bg-[var(--accent)]' : 'bg-stone-700'}`}
      />
    </span>
  );
}

export function CustomerOrderClient({
  restaurantName,
  tableLabel,
  gstRate,
  upiId,
  paymentQrUrl,
  initialSessionStatus,
  initialMenu,
  initialChannel,
}: {
  restaurantName: string;
  tableLabel: string;
  gstRate: number;
  upiId: string | null;
  paymentQrUrl: string | null;
  initialSessionStatus: string;
  initialMenu: CachedMenu | null;
  initialChannel: string;
}) {
  const [tab, setTab] = useState<'menu' | 'orders'>('menu');
  const [category, setCategory] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [vegOnly, setVegOnly] = useState(false);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [note, setNote] = useState('');
  const [placing, setPlacing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sessionEndedMessage, setSessionEndedMessage] = useState<string | null>(null);

  const [statusData, setStatusData] = useState<StatusPayload | null>(null);
  const [realtimeChannel, setRealtimeChannel] = useState(initialChannel);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('qr');
  const [payRef, setPayRef] = useState('');
  const [paying, setPaying] = useState(false);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const checkoutKeyRef = useRef<string | null>(null);

  const menuItems = useMemo(
    () => (initialMenu?.items ?? []).filter((i) => i.isAvailable),
    [initialMenu]
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of menuItems) set.add(item.category);
    return ['All', ...Array.from(set)];
  }, [menuItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (vegOnly && !item.isVeg) return false;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q) &&
        !item.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [menuItems, category, vegOnly, search]);

  const cartLines = useMemo(() => {
    const byId = new Map(menuItems.map((i) => [i.id, i]));
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => {
        const item = byId.get(id);
        return item ? { item, qty, lineTotal: item.pricePaise * qty } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [cart, menuItems]);

  const cartCount = cartLines.reduce((s, l) => s + l.qty, 0);
  const cartSubtotal = cartLines.reduce((s, l) => s + l.lineTotal, 0);
  const cartBill = computeBill(cartSubtotal, statusData?.session.gstRate ?? gstRate);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/customer/status', { cache: 'no-store' });
      if (res.status === 401 || res.status === 410 || res.status === 503) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setSessionEndedMessage(body.error || 'This table session has ended.');
        return;
      }
      if (!res.ok) return;
      const json = (await res.json()) as StatusPayload;
      setStatusData(json);
      if (json.realtimeChannel) setRealtimeChannel(json.realtimeChannel);
    } catch {
      // Transient offline; next poll retries.
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    if (sessionEndedMessage) return;

    // Subscribe to unguessable HMAC-derived Broadcast channel (no anon table access).
    let cleanupRealtime = () => {};
    try {
      const supabase = createClient();
      const ch = supabase
        .channel(realtimeChannel)
        .on('broadcast', { event: 'session_update' }, () => void fetchStatus())
        .on('broadcast', { event: 'order_update' }, () => void fetchStatus())
        .on('broadcast', { event: 'payment_update' }, () => void fetchStatus())
        .subscribe();
      cleanupRealtime = () => {
        void supabase.removeChannel(ch);
      };
    } catch {
      // Realtime optional fallback to polling below.
    }

    pollTimerRef.current = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchStatus();
      }
    }, 6000);

    return () => {
      cleanupRealtime();
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [realtimeChannel, fetchStatus, sessionEndedMessage]);

  function updateQty(itemId: string, delta: number) {
    checkoutKeyRef.current = null;
    setCart((prev) => {
      const currentTotal = Object.values(prev).reduce((s, n) => s + n, 0);
      if (delta > 0 && currentTotal >= 30) return prev;
      const next = Math.max(0, Math.min(20, (prev[itemId] ?? 0) + delta));
      const copy = { ...prev };
      if (next === 0) delete copy[itemId];
      else copy[itemId] = next;
      return copy;
    });
  }

  async function placeOrder() {
    if (cartLines.length === 0) return;
    if (!checkoutKeyRef.current) {
      checkoutKeyRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `ord_${crypto.randomUUID().replace(/-/g, '')}`
          : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    }
    setPlacing(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/customer/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': checkoutKeyRef.current,
        },
        body: JSON.stringify({
          items: cartLines.map((l) => ({ id: l.item.id, quantity: l.qty })),
          note,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        order?: { order_number: number; released_to_kitchen: boolean };
      };
      if (res.status === 401 || res.status === 410 || res.status === 503) {
        setSessionEndedMessage(json.error || 'This table session has ended.');
        return;
      }
      if (!res.ok || !json.order) {
        setError(json.error || 'Could not place order.');
        return;
      }
      checkoutKeyRef.current = null;
      setCart({});
      setNote('');
      setCartOpen(false);
      setTab('orders');
      setFeedback(
        json.order.released_to_kitchen
          ? `Order #${json.order.order_number} sent to the kitchen.`
          : `Order #${json.order.order_number} saved. Staff will accept your table shortly.`
      );
      await fetchStatus();
    } catch {
      setError('Network error while placing order.');
    } finally {
      setPlacing(false);
    }
  }

  async function requestPayment() {
    setPaying(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/customer/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: payMethod, referenceNote: payRef }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Could not submit payment choice.');
        return;
      }
      setPayRef('');
      setFeedback('Payment marked as pending. Staff will confirm it shortly.');
      await fetchStatus();
    } catch {
      setError('Network error while sending payment request.');
    } finally {
      setPaying(false);
    }
  }

  if (sessionEndedMessage) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
        <h1 className="text-xl font-semibold text-stone-900">Session ended</h1>
        <p className="mt-2 text-sm text-stone-600">{sessionEndedMessage}</p>
      </main>
    );
  }

  const sessionStatus = statusData?.session.status ?? initialSessionStatus;
  const activeUpiId = statusData?.session.upiId ?? upiId;
  const activeQrUrl = statusData?.session.paymentQrUrl ?? paymentQrUrl;
  const summary = statusData?.summary;
  const upiUri =
    activeUpiId && summary && summary.remainingDuePaise > 0
      ? buildUpiPaymentUri({
          upiId: activeUpiId,
          payeeName: restaurantName,
          amountPaise: summary.remainingDuePaise,
          note: `Table ${tableLabel}`,
        })
      : null;

  return (
    <div className="min-h-screen bg-stone-50 pb-28">
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold text-stone-900">{restaurantName}</h1>
            <p className="text-xs text-stone-500">
              Table {tableLabel} · GST {statusData?.session.gstRate ?? gstRate}%
            </p>
          </div>
          <div className="flex rounded-lg border border-stone-200 bg-stone-100 p-0.5">
            <button
              type="button"
              onClick={() => setTab('menu')}
              className={`min-h-10 rounded-md px-3.5 text-sm font-medium ${
                tab === 'menu' ? 'bg-white text-stone-900' : 'text-stone-600'
              }`}
            >
              Menu
            </button>
            <button
              type="button"
              onClick={() => setTab('orders')}
              className={`min-h-10 rounded-md px-3.5 text-sm font-medium ${
                tab === 'orders' ? 'bg-white text-stone-900' : 'text-stone-600'
              }`}
            >
              Bill ({statusData?.orders.length ?? 0})
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-xl px-4 py-4">
        {sessionStatus === 'pending_acceptance' ? (
          <div className="mb-4 rounded-xl border border-stone-300 bg-white px-4 py-3 text-sm text-stone-800">
            Waiting for staff to accept your table. You can browse the menu now; ordering unlocks
            as soon as staff accept.
          </div>
        ) : null}

        {feedback ? (
          <p className="mb-4 rounded-xl border border-stone-300 bg-[var(--accent-soft)] px-4 py-3 text-sm text-stone-900">
            {feedback}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mb-4 rounded-xl border border-stone-400 bg-white px-4 py-3 text-sm text-stone-900">
            {error}
          </p>
        ) : null}

        {tab === 'menu' ? (
          <>
            {!initialMenu || menuItems.length === 0 ? (
              <div className="rounded-xl border border-stone-200 bg-white p-6 text-center">
                <p className="text-sm font-medium text-stone-900">
                  Menu is being prepared by staff.
                </p>
                <p className="mt-1 text-xs text-stone-500">
                  Please check back in a moment or ask your server.
                </p>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  <input
                    type="search"
                    placeholder="Search dishes..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="min-h-12 flex-1 rounded-xl border border-stone-300 bg-white px-4 text-sm text-stone-900 focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setVegOnly((v) => !v)}
                    aria-pressed={vegOnly}
                    className={`min-h-12 shrink-0 rounded-xl border px-4 text-sm font-medium ${
                      vegOnly
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                        : 'border-stone-300 bg-white text-stone-800'
                    }`}
                  >
                    Veg only
                  </button>
                </div>

                <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`min-h-10 shrink-0 rounded-lg border px-3.5 text-sm font-medium ${
                        category === cat
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                          : 'border-stone-200 bg-white text-stone-700'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <ul className="mt-4 space-y-3">
                  {filteredItems.length === 0 ? (
                    <li className="rounded-xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
                      No matching dishes.
                    </li>
                  ) : (
                    filteredItems.map((item) => {
                      const qty = cart[item.id] ?? 0;
                      return (
                        <li
                          key={item.id}
                          className="flex gap-3 rounded-xl border border-stone-200 bg-white p-3.5"
                        >
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={item.name}
                              loading="lazy"
                              decoding="async"
                              className="h-20 w-20 shrink-0 rounded-lg border border-stone-200 object-cover"
                            />
                          ) : null}
                          <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <VegMark isVeg={item.isVeg} />
                                <h2 className="truncate text-base font-medium text-stone-900">
                                  {item.name}
                                </h2>
                              </div>
                              {item.description ? (
                                <p className="mt-1 line-clamp-2 text-xs text-stone-500">
                                  {item.description}
                                </p>
                              ) : null}
                            </div>

                            <div className="flex items-center justify-between gap-3">
                              <span className="text-sm font-semibold text-stone-900">
                                {formatMoney(item.pricePaise)}
                              </span>
                              {qty === 0 ? (
                                <button
                                  type="button"
                                  disabled={sessionStatus !== 'active'}
                                  onClick={() => updateQty(item.id, 1)}
                                  className="min-h-11 rounded-lg border border-[var(--accent)] px-5 text-sm font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
                                >
                                  {sessionStatus === 'active' ? 'Add' : 'Waiting'}
                                </button>
                              ) : (
                                <div className="flex items-center rounded-lg border border-[var(--accent)] bg-[var(--accent)] text-white">
                                  <button
                                    type="button"
                                    aria-label={`Remove one ${item.name}`}
                                    onClick={() => updateQty(item.id, -1)}
                                    className="min-h-11 w-11 text-lg font-medium"
                                  >
                                    −
                                  </button>
                                  <span className="min-w-7 text-center text-sm font-semibold">
                                    {qty}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Add one ${item.name}`}
                                    onClick={() => updateQty(item.id, 1)}
                                    className="min-h-11 w-11 text-lg font-medium"
                                  >
                                    +
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })
                  )}
                </ul>
              </>
            )}
          </>
        ) : (
          <div className="space-y-4">
            {statusData && statusData.orders.length > 0 ? (
              <>
                <section className="space-y-3">
                  {statusData.orders.map((order) => {
                    const stepIndex = STEPS.indexOf(order.status);
                    return (
                      <article
                        key={order.id}
                        className="rounded-xl border border-stone-200 bg-white p-4"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h2 className="text-base font-semibold text-stone-900">
                              Order #{order.order_number}
                            </h2>
                            <p className="text-xs text-stone-500">
                              {formatDateTime(order.created_at)}
                            </p>
                          </div>
                          <span
                            className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                              order.status === 'Cancelled'
                                ? 'bg-stone-200 text-stone-700'
                                : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            }`}
                          >
                            {!order.released_to_kitchen && order.status === 'Received'
                              ? 'Awaiting table approval'
                              : order.status}
                          </span>
                        </div>

                        {order.status !== 'Cancelled' ? (
                          <div className="mt-3 grid grid-cols-4 gap-1.5">
                            {STEPS.map((step, i) => (
                              <div key={step} className="text-center">
                                <div
                                  className={`h-1.5 rounded-full ${
                                    stepIndex >= i && order.released_to_kitchen
                                      ? 'bg-[var(--accent)]'
                                      : 'bg-stone-200'
                                  }`}
                                />
                                <span className="mt-1 block text-[11px] text-stone-600">
                                  {step}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : order.cancel_reason ? (
                          <p className="mt-2 text-xs text-stone-600">
                            Cancelled: {order.cancel_reason}
                          </p>
                        ) : null}

                        <ul className="mt-3 divide-y divide-stone-100 text-sm">
                          {order.order_items.map((line) => (
                            <li key={line.id} className="flex justify-between py-1.5">
                              <span className="text-stone-800">
                                {line.quantity} × {line.item_name}
                              </span>
                              <span className="text-stone-900">
                                {formatMoney(line.line_total_paise)}
                              </span>
                            </li>
                          ))}
                        </ul>
                        <div className="mt-2 flex justify-between border-t border-stone-200 pt-2 text-xs text-stone-600">
                          <span>Subtotal {formatMoney(order.subtotal_paise)} + GST {order.gst_rate}% ({formatMoney(order.gst_paise)})</span>
                          <span className="font-semibold text-stone-900">
                            {formatMoney(order.total_paise)}
                          </span>
                        </div>
                      </article>
                    );
                  })}
                </section>

                {summary ? (
                  <section className="rounded-xl border border-stone-200 bg-white p-4">
                    <h2 className="text-base font-semibold text-stone-900">Running bill</h2>
                    <dl className="mt-3 space-y-1.5 text-sm">
                      <div className="flex justify-between">
                        <dt className="text-stone-600">Subtotal</dt>
                        <dd className="text-stone-900">{formatMoney(summary.subtotalPaise)}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-stone-600">GST ({summary.gstRate}%)</dt>
                        <dd className="text-stone-900">{formatMoney(summary.gstPaise)}</dd>
                      </div>
                      <div className="flex justify-between border-t border-stone-200 pt-2 font-semibold">
                        <dt>Total</dt>
                        <dd>{formatMoney(summary.totalPaise)}</dd>
                      </div>
                      {summary.confirmedPaidPaise > 0 ? (
                        <div className="flex justify-between text-xs text-stone-600">
                          <dt>Confirmed paid</dt>
                          <dd>− {formatMoney(summary.confirmedPaidPaise)}</dd>
                        </div>
                      ) : null}
                      <div className="flex justify-between text-sm font-semibold text-stone-900">
                        <dt>Balance due</dt>
                        <dd>{formatMoney(summary.remainingDuePaise)}</dd>
                      </div>
                    </dl>

                    {summary.remainingDuePaise > 0 ? (
                      <div className="mt-5 border-t border-stone-200 pt-4">
                        <h3 className="text-sm font-semibold text-stone-900">Choose how to pay</h3>
                        <p className="mt-1 text-xs text-stone-500">
                          Payments stay pending until staff confirm.
                        </p>

                        <div className="mt-3 grid grid-cols-3 gap-2">
                          {(
                            [
                              ['qr', 'Pay by QR'],
                              ['counter', 'At counter'],
                              ['table', 'At table'],
                            ] as const
                          ).map(([value, label]) => (
                            <button
                              key={value}
                              type="button"
                              onClick={() => setPayMethod(value)}
                              className={`min-h-12 rounded-lg border px-2 text-xs font-medium ${
                                payMethod === value
                                  ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                                  : 'border-stone-300 bg-white text-stone-800'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>

                        {payMethod === 'qr' ? (
                          <div className="mt-4 flex flex-col items-center rounded-xl border border-stone-200 bg-stone-50 p-4">
                            {activeQrUrl ? (
                              <img
                                src={activeQrUrl}
                                alt="Restaurant payment QR"
                                className="h-48 w-48 rounded-lg border border-stone-200 bg-white object-contain"
                              />
                            ) : upiUri ? (
                              <QrCode value={upiUri} size={192} label="UPI payment QR code" />
                            ) : (
                              <p className="text-xs text-stone-600">
                                Ask staff for the payment QR code.
                              </p>
                            )}
                            {activeUpiId ? (
                              <p className="mt-2 text-xs font-medium text-stone-800">
                                UPI ID: {activeUpiId}
                              </p>
                            ) : null}
                            <input
                              type="text"
                              placeholder="Optional UPI reference / last 4 digits"
                              value={payRef}
                              onChange={(e) => setPayRef(e.target.value)}
                              className="mt-3 min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 text-sm"
                            />
                          </div>
                        ) : null}

                        {summary.pendingPayment ? (
                          <p className="mt-3 rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-800">
                            Pending staff confirmation: {formatMoney(summary.pendingPayment.amount_paise)} (
                            {summary.pendingPayment.method === 'qr'
                              ? 'Pay by QR'
                              : summary.pendingPayment.method === 'counter'
                                ? 'At counter'
                                : 'At table'}
                            ).
                          </p>
                        ) : null}

                        <button
                          type="button"
                          onClick={requestPayment}
                          disabled={paying}
                          className="mt-3 flex min-h-12 w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
                        >
                          {paying
                            ? 'Sending...'
                            : summary.pendingPayment
                              ? 'Update payment method'
                              : `Confirm choice (${formatMoney(summary.remainingDuePaise)})`}
                        </button>
                      </div>
                    ) : summary.totalPaise > 0 ? (
                      <p className="mt-4 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-sm font-medium text-stone-900">
                        Paid in full. Thank you for dining with us.
                      </p>
                    ) : null}
                  </section>
                ) : null}
              </>
            ) : (
              <div className="rounded-xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
                No orders yet. Add items from the menu to place your first order.
              </div>
            )}
          </div>
        )}
      </main>

      {tab === 'menu' && cartCount > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white p-3">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="mx-auto flex min-h-12 w-full max-w-xl items-center justify-between rounded-xl bg-[var(--accent)] px-5 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            <span>
              {cartCount} {cartCount === 1 ? 'item' : 'items'}
            </span>
            <span>View bill · {formatMoney(cartBill.totalPaise)}</span>
          </button>
        </div>
      ) : null}

      {cartOpen ? (
        <div className="fixed inset-0 z-40 flex items-end bg-black/40 sm:items-center sm:justify-center">
          <div className="max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-stone-900">Your order</h2>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                className="min-h-10 rounded-lg border border-stone-300 px-3 text-sm text-stone-700"
              >
                Close
              </button>
            </div>

            <ul className="mt-4 divide-y divide-stone-100">
              {cartLines.map(({ item, qty, lineTotal }) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <VegMark isVeg={item.isVeg} />
                      <span className="truncate text-sm font-medium text-stone-900">
                        {item.name}
                      </span>
                    </div>
                    <span className="text-xs text-stone-500">
                      {formatMoney(item.pricePaise)} each
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex items-center rounded-lg border border-stone-300">
                      <button
                        type="button"
                        onClick={() => updateQty(item.id, -1)}
                        className="min-h-10 w-10 text-base"
                      >
                        −
                      </button>
                      <span className="min-w-6 text-center text-sm font-medium">{qty}</span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.id, 1)}
                        className="min-h-10 w-10 text-base"
                      >
                        +
                      </button>
                    </div>
                    <span className="min-w-16 text-right text-sm font-semibold text-stone-900">
                      {formatMoney(lineTotal)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>

            <div className="mt-4">
              <label htmlFor="order-note" className="block text-xs font-medium text-stone-600">
                Kitchen note (optional)
              </label>
              <input
                id="order-note"
                type="text"
                maxLength={300}
                placeholder="e.g. Less spicy, no onions"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="mt-1.5 min-h-11 w-full rounded-lg border border-stone-300 px-3 text-sm"
              />
            </div>

            <dl className="mt-4 space-y-1.5 border-t border-stone-200 pt-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-stone-600">Subtotal</dt>
                <dd>{formatMoney(cartBill.subtotalPaise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-stone-600">GST ({cartBill.gstRate}%)</dt>
                <dd>{formatMoney(cartBill.gstPaise)}</dd>
              </div>
              <div className="flex justify-between text-base font-semibold">
                <dt>Total</dt>
                <dd>{formatMoney(cartBill.totalPaise)}</dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={placeOrder}
              disabled={placing || cartLines.length === 0 || sessionStatus !== 'active'}
              className="mt-4 flex min-h-12 w-full items-center justify-center rounded-xl bg-[var(--accent)] px-4 text-base font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              {placing ? 'Placing order...' : `Place order · ${formatMoney(cartBill.totalPaise)}`}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
