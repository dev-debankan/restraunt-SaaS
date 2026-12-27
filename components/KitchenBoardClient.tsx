'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { canCancelOrder, formatDateTime, formatMoney, getNextOrderStatus } from '@/lib/format';
import type { OrderStatus, StaffRole } from '@/lib/types';

interface PendingSessionDTO {
  id: string;
  tableId: string;
  tableLabel: string;
  createdAt: string;
  heldOrderCount: number;
}

interface ActiveSessionDTO {
  id: string;
  tableId: string;
  tableLabel: string;
  acceptedAt: string | null;
  orderCount: number;
  totalPaise: number;
  paidPaise: number;
  unpaidPaise: number;
  hasPendingPayment: boolean;
}

interface BoardOrderDTO {
  id: string;
  order_number: number;
  table_id: string;
  session_id: string;
  tableLabel: string;
  status: OrderStatus;
  total_paise: number;
  note: string;
  created_at: string;
  order_items: Array<{
    id: string;
    item_name: string;
    is_veg: boolean;
    quantity: number;
  }>;
}

interface BoardState {
  restaurantId: string;
  role: StaffRole;
  pendingSessions: PendingSessionDTO[];
  activeSessions: ActiveSessionDTO[];
  orders: BoardOrderDTO[];
  pendingPaymentCount: number;
}

const SOUND_PREF_KEY = 'kitchen_sound_enabled';

function playAlertTone(ctx: AudioContext, double = true) {
  const start = ctx.currentTime + 0.02;
  const sequence = double
    ? [
        { freq: 880, offset: 0 },
        { freq: 1174.66, offset: 0.14 },
        { freq: 1567.98, offset: 0.28 },
        { freq: 880, offset: 0.62 },
        { freq: 1174.66, offset: 0.76 },
        { freq: 1567.98, offset: 0.9 },
      ]
    : [
        { freq: 880, offset: 0 },
        { freq: 1174.66, offset: 0.14 },
        { freq: 1567.98, offset: 0.28 },
      ];

  for (const note of sequence) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(note.freq, start + note.offset);
    gain.gain.setValueAtTime(0.0001, start + note.offset);
    gain.gain.exponentialRampToValueAtTime(0.45, start + note.offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + note.offset + 0.32);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start + note.offset);
    osc.stop(start + note.offset + 0.35);
  }
}

export function KitchenBoardClient({ restaurantId, role }: { restaurantId: string; role: StaffRole }) {
  const [board, setBoard] = useState<BoardState | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [alertBanner, setAlertBanner] = useState<string | null>(null);
  const [showServed, setShowServed] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(false);
  const initializedRef = useRef(false);
  const inFlightRef = useRef(false);
  const pendingCountsRef = useRef<Map<string, number>>(new Map());
  const seenOrderIdsRef = useRef<Set<string>>(new Set());

  const ensureAudioUnlocked = useCallback(async (withTestTone = false): Promise<boolean> => {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return false;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    const running = audioCtxRef.current.state === 'running';
    setAudioUnlocked(running);
    if (running && withTestTone) {
      playAlertTone(audioCtxRef.current, false);
    }
    return running;
  }, []);

  const ringAlert = useCallback(
    async (label: string) => {
      setAlertBanner(label);
      if (!soundEnabledRef.current) return;
      try {
        const ok = await ensureAudioUnlocked(false);
        if (ok && audioCtxRef.current) {
          playAlertTone(audioCtxRef.current, true);
        }
      } catch {
        // Browser may block audio until a user gesture occurs.
      }
    },
    [ensureAudioUnlocked]
  );

  // Restore saved sound preference and auto-unlock AudioContext on first user interaction.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(SOUND_PREF_KEY) === '1') {
        setSoundEnabled(true);
        soundEnabledRef.current = true;
      }
    } catch {
      // Ignore storage errors.
    }

    const unlockOnGesture = () => {
      if (soundEnabledRef.current) {
        void ensureAudioUnlocked(false);
      }
    };
    window.addEventListener('pointerdown', unlockOnGesture, { passive: true });
    window.addEventListener('keydown', unlockOnGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnGesture);
      window.removeEventListener('keydown', unlockOnGesture);
    };
  }, [ensureAudioUnlocked]);

  // Keep soundEnabledRef synced without recreating loadBoard or tearing down Realtime.
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const loadBoard = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const res = await fetch('/api/staff/board', { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as BoardState;
      setBoard(json);

      const nextPendingCounts = new Map<string, number>();
      for (const s of json.pendingSessions) {
        nextPendingCounts.set(s.id, s.heldOrderCount);
      }
      const currentReceivedIds = new Set(
        json.orders.filter((o) => o.status === 'Received').map((o) => o.id)
      );

      if (initializedRef.current) {
        const alertReasons: string[] = [];

        for (const s of json.pendingSessions) {
          const prevCount = pendingCountsRef.current.get(s.id);
          if (prevCount === undefined) {
            alertReasons.push(`New table ${s.tableLabel}`);
          } else if (s.heldOrderCount > prevCount) {
            alertReasons.push(`New order waiting on Table ${s.tableLabel}`);
          }
        }

        for (const o of json.orders) {
          if (o.status === 'Received' && !seenOrderIdsRef.current.has(o.id)) {
            alertReasons.push(`New order #${o.order_number} (Table ${o.tableLabel})`);
          }
        }

        if (alertReasons.length > 0) {
          void ringAlert(alertReasons.join(' · '));
        }
      } else {
        initializedRef.current = true;
      }

      pendingCountsRef.current = nextPendingCounts;
      for (const id of currentReceivedIds) {
        seenOrderIdsRef.current.add(id);
      }
    } catch {
      // Next poll/event retries.
    } finally {
      inFlightRef.current = false;
    }
  }, [ringAlert]);

  useEffect(() => {
    void loadBoard();

    let cleanupRealtime = () => {};
    try {
      const supabase = createClient();
      const ch = supabase
        .channel(`kitchen:${restaurantId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantId}` },
          () => void loadBoard()
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'table_sessions', filter: `restaurant_id=eq.${restaurantId}` },
          () => void loadBoard()
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'payments', filter: `restaurant_id=eq.${restaurantId}` },
          () => void loadBoard()
        )
        .subscribe();
      cleanupRealtime = () => {
        void supabase.removeChannel(ch);
      };
    } catch {
      // Fall back to polling below.
    }

    // Poll even when tab is in the background so sound alerts still trigger while testing/multitasking.
    const timer = setInterval(() => {
      void loadBoard();
    }, 5000);

    return () => {
      cleanupRealtime();
      clearInterval(timer);
    };
  }, [restaurantId, loadBoard]);

  async function toggleSound() {
    if (soundEnabled && audioUnlocked) {
      setSoundEnabled(false);
      soundEnabledRef.current = false;
      try {
        window.localStorage.setItem(SOUND_PREF_KEY, '0');
      } catch {
        // Ignore storage errors.
      }
      return;
    }
    try {
      const ok = await ensureAudioUnlocked(true);
      if (!ok) {
        setError('Audio alerts could not start in this browser. Click anywhere and try again.');
        return;
      }
      setSoundEnabled(true);
      soundEnabledRef.current = true;
      setError(null);
      try {
        window.localStorage.setItem(SOUND_PREF_KEY, '1');
      } catch {
        // Ignore storage errors.
      }
    } catch {
      setError('Audio alerts are not supported in this browser.');
    }
  }

  async function sessionAction(sessionId: string, action: 'accept' | 'reject' | 'close') {
    setBusyId(sessionId);
    setError(null);
    setMessage(null);
    setAlertBanner(null);
    try {
      const res = await fetch(`/api/staff/sessions/${sessionId}/${action}`, { method: 'POST' });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error || `Could not ${action} table.`);
      else {
        setMessage(
          action === 'accept'
            ? 'Table accepted. Waiting orders sent to kitchen.'
            : action === 'reject'
              ? 'Table request declined.'
              : 'Table closed and session ended.'
        );
      }
      await loadBoard();
    } catch {
      setError('Network error.');
    } finally {
      setBusyId(null);
    }
  }

  async function updateOrderStatus(orderId: string, status: OrderStatus) {
    setBusyId(orderId);
    setError(null);
    setMessage(null);
    setAlertBanner(null);
    try {
      const res = await fetch(`/api/staff/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error || 'Could not update order status.');
      await loadBoard();
    } catch {
      setError('Network error.');
    } finally {
      setBusyId(null);
    }
  }

  const visibleOrders = (board?.orders ?? []).filter((o) =>
    showServed ? true : o.status !== 'Served'
  );

  // Group live orders by table label
  const ordersByTable = new Map<string, BoardOrderDTO[]>();
  for (const order of visibleOrders) {
    const key = order.tableLabel;
    const list = ordersByTable.get(key) ?? [];
    list.push(order);
    ordersByTable.set(key, list);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Kitchen board</h1>
          <p className="mt-1 text-sm text-stone-600">
            Accept new tables before their first order enters the live queue.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {role === 'manager' && (board?.pendingPaymentCount ?? 0) > 0 ? (
            <Link
              href="/manager/payments"
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] px-4 text-sm font-medium text-[var(--accent)]"
            >
              {board!.pendingPaymentCount} pending payment
              {board!.pendingPaymentCount === 1 ? '' : 's'}
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => setShowServed((s) => !s)}
            className="min-h-11 rounded-lg border border-stone-300 bg-white px-4 text-sm font-medium text-stone-800 hover:bg-stone-50"
          >
            {showServed ? 'Hide served' : 'Show served'}
          </button>
          <button
            type="button"
            onClick={toggleSound}
            className={`min-h-11 rounded-lg px-4 text-sm font-medium ${
              soundEnabled && audioUnlocked
                ? 'bg-[var(--accent)] text-white'
                : 'border border-stone-300 bg-white text-stone-900'
            }`}
          >
            {soundEnabled && audioUnlocked
              ? 'Sound alerts on'
              : soundEnabled
                ? 'Tap to arm sound'
                : 'Enable sound alerts'}
          </button>
          {soundEnabled && audioUnlocked ? (
            <button
              type="button"
              onClick={() => void ensureAudioUnlocked(true)}
              className="min-h-11 rounded-lg border border-stone-300 bg-white px-3 text-sm font-medium text-stone-700 hover:bg-stone-50"
            >
              Test sound
            </button>
          ) : null}
        </div>
      </div>

      {alertBanner ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border-2 border-[var(--accent)] bg-[var(--accent-soft)] px-4 py-3 text-sm font-medium text-stone-900">
          <span>{alertBanner}</span>
          <button
            type="button"
            onClick={() => setAlertBanner(null)}
            className="rounded border border-stone-300 bg-white px-2.5 py-1 text-xs text-stone-700"
          >
            Dismiss
          </button>
        </div>
      ) : null}
      {message ? (
        <p className="rounded-lg border border-stone-300 bg-[var(--accent-soft)] px-4 py-3 text-sm text-stone-900">
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-lg border border-stone-400 bg-stone-100 px-4 py-3 text-sm text-stone-900">
          {error}
        </p>
      ) : null}

      {/* New tables awaiting acceptance */}
      {(board?.pendingSessions.length ?? 0) > 0 ? (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-stone-900">
            New tables awaiting acceptance ({board!.pendingSessions.length})
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {board!.pendingSessions.map((s) => (
              <div key={s.id} className="rounded-xl border-2 border-[var(--accent)] bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-semibold text-stone-900">
                    Table {s.tableLabel}
                  </span>
                  <span className="text-xs text-stone-500">{formatDateTime(s.createdAt)}</span>
                </div>
                <p className="mt-1 text-sm text-stone-600">
                  {s.heldOrderCount > 0
                    ? `${s.heldOrderCount} order${s.heldOrderCount === 1 ? '' : 's'} waiting to enter kitchen`
                    : 'Scanned table QR — waiting to start'}
                </p>
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    disabled={busyId === s.id}
                    onClick={() => sessionAction(s.id, 'accept')}
                    className="min-h-12 flex-1 rounded-lg bg-[var(--accent)] px-3 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
                  >
                    Accept table
                  </button>
                  <button
                    type="button"
                    disabled={busyId === s.id}
                    onClick={() => sessionAction(s.id, 'reject')}
                    className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-60"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Live orders grouped by table */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-stone-900">Live orders by table</h2>
        {!board ? (
          <p className="text-sm text-stone-500">Loading board...</p>
        ) : ordersByTable.size === 0 ? (
          <div className="rounded-xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
            No active orders right now.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {Array.from(ordersByTable.entries()).map(([tableLabel, tableOrders]) => (
              <div key={tableLabel} className="space-y-3 rounded-xl border border-stone-200 bg-white p-4">
                <div className="border-b border-stone-200 pb-2 text-lg font-semibold text-stone-900">
                  Table {tableLabel}
                </div>
                {tableOrders.map((order) => {
                  const next = getNextOrderStatus(order.status);
                  const nextLabel =
                    next === 'Preparing'
                      ? 'Start preparing'
                      : next === 'Ready'
                        ? 'Mark ready'
                        : next === 'Served'
                          ? 'Mark served'
                          : null;
                  return (
                    <article
                      key={order.id}
                      className="rounded-lg border border-stone-200 bg-stone-50 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-stone-900">
                          #{order.order_number}
                        </span>
                        <span className="rounded border border-stone-200 bg-white px-2 py-0.5 text-xs font-medium text-stone-800">
                          {order.status}
                        </span>
                      </div>

                      <ul className="mt-2 space-y-1 text-sm">
                        {order.order_items.map((item) => (
                          <li key={item.id} className="flex items-center justify-between gap-2">
                            <span className="font-medium text-stone-900">
                              {item.quantity} × {item.item_name}
                            </span>
                            <span className="text-xs text-stone-500">
                              {item.is_veg ? 'Veg' : 'Non-veg'}
                            </span>
                          </li>
                        ))}
                      </ul>

                      {order.note ? (
                        <p className="mt-2 rounded border border-stone-200 bg-white px-2 py-1 text-xs text-stone-700">
                          Note: {order.note}
                        </p>
                      ) : null}

                      <div className="mt-3 flex gap-2">
                        {next && nextLabel ? (
                          <button
                            type="button"
                            disabled={busyId === order.id}
                            onClick={() => updateOrderStatus(order.id, next)}
                            className="min-h-12 flex-1 rounded-lg bg-[var(--accent)] px-3 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
                          >
                            {nextLabel}
                          </button>
                        ) : null}
                        {canCancelOrder(order.status) ? (
                          <button
                            type="button"
                            disabled={busyId === order.id}
                            onClick={() => updateOrderStatus(order.id, 'Cancelled')}
                            className="min-h-12 rounded-lg border border-stone-300 bg-white px-3 text-sm font-medium text-stone-800 hover:bg-stone-100 disabled:opacity-60"
                          >
                            Cancel
                          </button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Active open tables */}
      {(board?.activeSessions.length ?? 0) > 0 ? (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-stone-900">
            Open tables ({board!.activeSessions.length})
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {board!.activeSessions.map((s) => (
              <div key={s.id} className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="text-base font-semibold text-stone-900">
                    Table {s.tableLabel}
                  </span>
                  <span className="text-xs text-stone-500">{s.orderCount} orders</span>
                </div>
                <div className="mt-2 text-sm text-stone-700">
                  Total {formatMoney(s.totalPaise)} ·{' '}
                  {s.unpaidPaise > 0
                    ? `Due ${formatMoney(s.unpaidPaise)}${s.hasPendingPayment ? ' (pending)' : ''}`
                    : 'Paid'}
                </div>
                <button
                  type="button"
                  disabled={busyId === s.id || s.unpaidPaise > 0}
                  onClick={() => sessionAction(s.id, 'close')}
                  className="mt-3 min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 text-sm font-medium text-stone-900 hover:bg-stone-50 disabled:opacity-50"
                >
                  {s.unpaidPaise > 0 ? 'Payment required to close' : 'Close table'}
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
