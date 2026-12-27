'use client';

import { useEffect, useState } from 'react';
import { formatMoney } from '@/lib/format';

interface Bucket {
  date?: string;
  month?: string;
  orderCount: number;
  cancelledCount: number;
  subtotalPaise: number;
  gstPaise: number;
  totalPaise: number;
  confirmedPaise: number;
}

interface SalesData {
  today: Bucket;
  thisMonth: Bucket;
  daily: Bucket[];
  monthly: Bucket[];
}

export function ManagerSalesClient() {
  const [data, setData] = useState<SalesData | null>(null);
  const [view, setView] = useState<'daily' | 'monthly'>('daily');

  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/manager/sales', { cache: 'no-store' });
      if (res.ok) setData((await res.json()) as SalesData);
    })();
  }, []);

  if (!data) {
    return <p className="text-sm text-stone-500">Loading sales...</p>;
  }

  const rows = view === 'daily' ? data.daily : data.monthly;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Sales</h1>
          <p className="mt-1 text-sm text-stone-600">
            Daily and monthly billed orders, GST, and confirmed payments (IST).
          </p>
        </div>
        <div className="flex rounded-lg border border-stone-200 bg-white p-0.5">
          <button
            type="button"
            onClick={() => setView('daily')}
            className={`min-h-10 rounded-md px-4 text-sm font-medium ${
              view === 'daily' ? 'bg-[var(--accent)] text-white' : 'text-stone-700'
            }`}
          >
            Daily
          </button>
          <button
            type="button"
            onClick={() => setView('monthly')}
            className={`min-h-10 rounded-md px-4 text-sm font-medium ${
              view === 'monthly' ? 'bg-[var(--accent)] text-white' : 'text-stone-700'
            }`}
          >
            Monthly
          </button>
        </div>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">Today billed</div>
          <div className="mt-1 text-2xl font-semibold text-stone-900">
            {formatMoney(data.today.totalPaise)}
          </div>
          <div className="mt-1 text-xs text-stone-500">{data.today.orderCount} orders</div>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">Today confirmed paid</div>
          <div className="mt-1 text-2xl font-semibold text-stone-900">
            {formatMoney(data.today.confirmedPaise)}
          </div>
          <div className="mt-1 text-xs text-stone-500">GST {formatMoney(data.today.gstPaise)}</div>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">This month billed</div>
          <div className="mt-1 text-2xl font-semibold text-stone-900">
            {formatMoney(data.thisMonth.totalPaise)}
          </div>
          <div className="mt-1 text-xs text-stone-500">{data.thisMonth.orderCount} orders</div>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">This month confirmed</div>
          <div className="mt-1 text-2xl font-semibold text-stone-900">
            {formatMoney(data.thisMonth.confirmedPaise)}
          </div>
          <div className="mt-1 text-xs text-stone-500">
            GST {formatMoney(data.thisMonth.gstPaise)}
          </div>
        </div>
      </section>

      <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white p-4">
        {rows.length === 0 ? (
          <p className="text-sm text-stone-500">No orders recorded yet.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-200 text-xs text-stone-500">
              <tr>
                <th className="py-2 pr-4 font-medium">{view === 'daily' ? 'Date' : 'Month'}</th>
                <th className="py-2 pr-4 font-medium">Orders</th>
                <th className="py-2 pr-4 font-medium">Cancelled</th>
                <th className="py-2 pr-4 font-medium">Subtotal</th>
                <th className="py-2 pr-4 font-medium">GST</th>
                <th className="py-2 pr-4 font-medium">Billed total</th>
                <th className="py-2 font-medium">Confirmed paid</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((r) => (
                <tr key={r.date || r.month}>
                  <td className="py-2.5 pr-4 font-medium text-stone-900">{r.date || r.month}</td>
                  <td className="py-2.5 pr-4">{r.orderCount}</td>
                  <td className="py-2.5 pr-4 text-stone-500">{r.cancelledCount}</td>
                  <td className="py-2.5 pr-4">{formatMoney(r.subtotalPaise)}</td>
                  <td className="py-2.5 pr-4">{formatMoney(r.gstPaise)}</td>
                  <td className="py-2.5 pr-4 font-medium">{formatMoney(r.totalPaise)}</td>
                  <td className="py-2.5 font-medium text-[var(--accent)]">
                    {formatMoney(r.confirmedPaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
