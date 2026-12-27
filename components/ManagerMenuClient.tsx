'use client';

import { useState } from 'react';
import { formatDateTime, formatMoney } from '@/lib/format';
import type { BadMenuRow } from '@/lib/types';

interface MenuItemRow {
  id: string;
  category: string;
  name: string;
  description: string;
  price_paise: number;
  is_veg: boolean;
  image_url: string | null;
  is_available: boolean;
}

interface SyncLogRow {
  id: string;
  status: string;
  total_rows: number;
  synced_rows: number;
  bad_rows: BadMenuRow[];
  error_message: string | null;
  created_at: string;
}

interface MenuState {
  restaurant: {
    sheet_url: string | null;
    sheet_range: string;
    last_menu_sync_at: string | null;
    last_menu_sync_status: string;
    menu_version: number;
    pending_menu_approval?: {
      valid?: unknown[];
      previousCount?: number;
      capturedAt?: string;
    } | null;
  } | null;
  items: MenuItemRow[];
  logs: SyncLogRow[];
  cache: {
    configured: boolean;
    warm: boolean;
    version: number | null;
    itemCount: number;
    syncedAt: string | null;
  };
}

export function ManagerMenuClient({ initial }: { initial: MenuState }) {
  const [data, setData] = useState<MenuState>(initial);
  const [syncing, setSyncing] = useState(false);
  const [warming, setWarming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [badRows, setBadRows] = useState<BadMenuRow[]>(initial.logs[0]?.bad_rows ?? []);

  async function reload() {
    const res = await fetch('/api/manager/menu', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as MenuState;
      setData(json);
      setBadRows(json.logs[0]?.bad_rows ?? []);
    }
  }

  async function handleSync() {
    setSyncing(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/manager/menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync' }),
      });
      const json = (await res.json()) as {
        queued?: boolean;
        message?: string;
        status?: string;
        syncedRows?: number;
        totalRows?: number;
        badRows?: BadMenuRow[];
        errorMessage?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setError(json.errorMessage || json.error || 'Sync failed. Last good menu kept.');
        setBadRows(json.badRows ?? []);
      } else if (json.queued) {
        setMessage(json.message || 'Menu sync started in the background.');
        setTimeout(() => void reload(), 3500);
      } else {
        setMessage(
          `Synced ${json.syncedRows ?? 0} of ${json.totalRows ?? 0} rows (${json.status}).`
        );
        setBadRows(json.badRows ?? []);
      }
      await reload();
    } catch {
      setError('Network error while syncing menu.');
    } finally {
      setSyncing(false);
    }
  }

  async function handleWarmCache() {
    setWarming(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/manager/menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'warm_cache' }),
      });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) setError(json.error || 'Failed to refresh cache.');
      else setMessage(json.message || 'Cache refreshed.');
      await reload();
    } catch {
      setError('Network error while refreshing cache.');
    } finally {
      setWarming(false);
    }
  }

  async function heldAction(action: 'approve_held' | 'discard_held') {
    setSyncing(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/manager/menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { message?: string; error?: string; syncedRows?: number };
      if (!res.ok) setError(json.error || 'Action failed.');
      else setMessage(json.message || `Approved and published ${json.syncedRows ?? 0} items.`);
      await reload();
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Menu sync</h1>
          <p className="mt-1 text-sm text-stone-600">
            Customers read only the Redis cache. If a sync fails, the last good menu stays live.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleWarmCache}
            disabled={warming || syncing}
            className="min-h-11 rounded-lg border border-stone-300 bg-white px-4 text-sm font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-50"
          >
            {warming ? 'Refreshing...' : 'Refresh cache'}
          </button>
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing || warming}
            className="min-h-11 rounded-lg bg-[var(--accent)] px-5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {syncing ? 'Syncing sheet...' : 'Sync from Google Sheet'}
          </button>
        </div>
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

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">Sheet source</div>
          <div className="mt-1 truncate text-sm font-medium text-stone-900">
            {data.restaurant?.sheet_url ? (
              <a
                href={data.restaurant.sheet_url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline decoration-stone-300 hover:decoration-stone-700"
              >
                Open sheet
              </a>
            ) : (
              'Not configured (set in Settings)'
            )}
          </div>
          <div className="mt-1 text-xs text-stone-500">
            Range: {data.restaurant?.sheet_range || 'Sheet1!A:H'}
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">Last sync</div>
          <div className="mt-1 text-sm font-medium text-stone-900">
            {formatDateTime(data.restaurant?.last_menu_sync_at)}
          </div>
          <div className="mt-1 text-xs text-stone-500">
            Status: {data.restaurant?.last_menu_sync_status || 'never'} · Version{' '}
            {data.restaurant?.menu_version ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs text-stone-500">Menu cache</div>
          <div className="mt-1 text-sm font-medium text-stone-900">
            {data.cache.warm ? `Ready (${data.cache.itemCount} items)` : 'Empty'}
          </div>
          <div className="mt-1 text-xs text-stone-500">
            {data.cache.configured ? 'Upstash Redis connected' : 'Local memory fallback (no Redis URL)'}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="text-base font-semibold text-stone-900">Expected sheet columns</h2>
        <p className="mt-1 text-sm text-stone-600">
          Header row 1: <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">category</code>,{' '}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">name</code>,{' '}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">description</code>,{' '}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">price</code>,{' '}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">veg</code>,{' '}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">image_url</code>,{' '}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">available</code>,{' '}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">sort_order</code>
        </p>
      </section>

      {data.restaurant?.pending_menu_approval?.valid ? (
        <section className="rounded-xl border-2 border-[var(--accent)] bg-white p-4">
          <h2 className="text-base font-semibold text-stone-900">Menu held for approval</h2>
          <p className="mt-1 text-sm text-stone-700">
            The latest sheet has {data.restaurant.pending_menu_approval.valid.length} valid items,
            less than half of your current {data.restaurant.pending_menu_approval.previousCount ?? 'previous'} items.
            Your last good menu stays live until you approve or discard this change.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void heldAction('approve_held')}
              className="min-h-11 rounded-lg bg-[var(--accent)] px-4 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Approve held menu
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void heldAction('discard_held')}
              className="min-h-11 rounded-lg border border-stone-300 px-4 text-sm font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-50"
            >
              Discard
            </button>
          </div>
        </section>
      ) : null}

      {badRows.length > 0 ? (
        <section className="rounded-xl border border-stone-300 bg-white p-4">
          <h2 className="text-base font-semibold text-stone-900">
            Skipped bad rows ({badRows.length})
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 text-xs text-stone-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Row</th>
                  <th className="py-2 pr-4 font-medium">Reason</th>
                  <th className="py-2 font-medium">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {badRows.map((b, i) => (
                  <tr key={`${b.row}-${i}`}>
                    <td className="py-2 pr-4 font-mono text-xs text-stone-900">Row {b.row}</td>
                    <td className="py-2 pr-4 text-stone-800">{b.reason}</td>
                    <td className="py-2 text-xs text-stone-500">{b.raw || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="text-base font-semibold text-stone-900">
          Current synced menu ({data.items.length} items)
        </h2>
        {data.items.length === 0 ? (
          <p className="mt-3 text-sm text-stone-500">No items synced yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 text-xs text-stone-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Category</th>
                  <th className="py-2 pr-4 font-medium">Item</th>
                  <th className="py-2 pr-4 font-medium">Diet</th>
                  <th className="py-2 pr-4 font-medium">Price</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 pr-4 text-stone-600">{item.category}</td>
                    <td className="py-2.5 pr-4">
                      <div className="font-medium text-stone-900">{item.name}</div>
                      {item.description ? (
                        <div className="text-xs text-stone-500">{item.description}</div>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-stone-700">
                      {item.is_veg ? 'Veg' : 'Non-veg'}
                    </td>
                    <td className="py-2.5 pr-4 font-medium text-stone-900">
                      {formatMoney(item.price_paise)}
                    </td>
                    <td className="py-2.5 text-xs text-stone-600">
                      {item.is_available ? 'Available' : 'Hidden'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="text-base font-semibold text-stone-900">Recent sync history</h2>
        {data.logs.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">No sync runs yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 text-xs text-stone-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Time</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Rows</th>
                  <th className="py-2 font-medium">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {data.logs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-4 text-xs text-stone-600">
                      {formatDateTime(log.created_at)}
                    </td>
                    <td className="py-2 pr-4 text-xs font-medium text-stone-900">{log.status}</td>
                    <td className="py-2 pr-4 text-xs text-stone-700">
                      {log.synced_rows}/{log.total_rows} synced ({log.bad_rows?.length ?? 0} bad)
                    </td>
                    <td className="py-2 text-xs text-stone-600">{log.error_message || '—'}</td>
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
