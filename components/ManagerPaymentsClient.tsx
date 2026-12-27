'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDateTime, formatMoney } from '@/lib/format';
import type { PaymentMethod, PaymentStatus } from '@/lib/types';

interface PaymentRow {
  id: string;
  session_id: string;
  tableLabel: string;
  method: PaymentMethod;
  status: PaymentStatus;
  amount_paise: number;
  reference_note: string;
  created_at: string;
  confirmed_at: string | null;
}

interface OpenSessionRow {
  id: string;
  tableLabel: string;
  status: string;
  totalPaise: number;
  confirmedPaidPaise: number;
  unpaidPaise: number;
}

const METHOD_LABEL: Record<PaymentMethod, string> = {
  qr: 'Pay by QR',
  counter: 'At counter',
  table: 'At table',
};

export function ManagerPaymentsClient() {
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [openSessions, setOpenSessions] = useState<OpenSessionRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/manager/payments', { cache: 'no-store' });
    if (!res.ok) return;
    const json = (await res.json()) as {
      payments: PaymentRow[];
      openSessions: OpenSessionRow[];
    };
    setPayments(json.payments);
    setOpenSessions(json.openSessions);
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 8000);
    return () => clearInterval(timer);
  }, [load]);

  async function act(paymentId: string, action: 'confirm' | 'reject') {
    setBusyId(paymentId);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/manager/payments/${paymentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error || 'Could not update payment.');
      else setMessage(action === 'confirm' ? 'Payment confirmed.' : 'Payment rejected.');
      await load();
    } catch {
      setError('Network error.');
    } finally {
      setBusyId(null);
    }
  }

  async function closeTable(sessionId: string) {
    setBusyId(sessionId);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/staff/sessions/${sessionId}/close`, { method: 'POST' });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error || 'Could not close table.');
      else setMessage('Table closed and session ended.');
      await load();
    } catch {
      setError('Network error.');
    } finally {
      setBusyId(null);
    }
  }

  const pending = payments.filter((p) => p.status === 'pending');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Payments</h1>
        <p className="mt-1 text-sm text-stone-600">
          Payments stay pending until you confirm them. Close a table only once the balance is paid.
        </p>
      </div>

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

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-stone-900">
          Pending confirmation ({pending.length})
        </h2>
        {pending.length === 0 ? (
          <div className="rounded-xl border border-stone-200 bg-white p-5 text-sm text-stone-500">
            No pending payment requests.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {pending.map((p) => (
              <div key={p.id} className="rounded-xl border-2 border-[var(--accent)] bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-semibold text-stone-900">
                    Table {p.tableLabel}
                  </span>
                  <span className="text-lg font-semibold text-stone-900">
                    {formatMoney(p.amount_paise)}
                  </span>
                </div>
                <p className="mt-1 text-sm text-stone-600">
                  Method: {METHOD_LABEL[p.method]} · {formatDateTime(p.created_at)}
                </p>
                {p.reference_note ? (
                  <p className="mt-1 text-xs text-stone-700">Ref: {p.reference_note}</p>
                ) : null}
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => act(p.id, 'confirm')}
                    className="min-h-12 flex-1 rounded-lg bg-[var(--accent)] px-3 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
                  >
                    Confirm payment
                  </button>
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => act(p.id, 'reject')}
                    className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-60"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="text-base font-semibold text-stone-900">
          Open tables ({openSessions.length})
        </h2>
        {openSessions.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">No open tables right now.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 text-xs text-stone-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Table</th>
                  <th className="py-2 pr-4 font-medium">State</th>
                  <th className="py-2 pr-4 font-medium">Total</th>
                  <th className="py-2 pr-4 font-medium">Due</th>
                  <th className="py-2 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {openSessions.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 pr-4 font-medium text-stone-900">{s.tableLabel}</td>
                    <td className="py-2.5 pr-4 text-xs text-stone-600">{s.status}</td>
                    <td className="py-2.5 pr-4">{formatMoney(s.totalPaise)}</td>
                    <td className="py-2.5 pr-4 font-medium">{formatMoney(s.unpaidPaise)}</td>
                    <td className="py-2.5">
                      <button
                        type="button"
                        disabled={busyId === s.id || s.unpaidPaise > 0}
                        onClick={() => closeTable(s.id)}
                        className="min-h-10 rounded-lg border border-stone-300 px-3 text-xs font-medium text-stone-900 hover:bg-stone-50 disabled:opacity-50"
                      >
                        Close table
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="text-base font-semibold text-stone-900">Recent payment history</h2>
        {payments.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">No payments recorded yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 text-xs text-stone-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Time</th>
                  <th className="py-2 pr-4 font-medium">Table</th>
                  <th className="py-2 pr-4 font-medium">Method</th>
                  <th className="py-2 pr-4 font-medium">Amount</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-4 text-xs text-stone-600">
                      {formatDateTime(p.created_at)}
                    </td>
                    <td className="py-2 pr-4 text-stone-900">{p.tableLabel}</td>
                    <td className="py-2 pr-4 text-stone-700">{METHOD_LABEL[p.method]}</td>
                    <td className="py-2 pr-4 font-medium text-stone-900">
                      {formatMoney(p.amount_paise)}
                    </td>
                    <td className="py-2 text-xs text-stone-700">{p.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
