'use client';

import { useState } from 'react';
import { formatDateTime } from '@/lib/format';
import type { PlanType } from '@/lib/types';

interface RestaurantRow {
  id: string;
  name: string;
  slug: string;
  plan: PlanType;
  is_active: boolean;
  sheet_url: string | null;
  sheet_range: string;
  gst_rate: number;
  last_menu_sync_at: string | null;
  last_menu_sync_status: string;
  created_at: string;
}

interface ExportLogRow {
  id: string;
  restaurant_id: string;
  format: string;
  status: string;
  target_sheet_url: string | null;
  error_message: string | null;
  created_at: string;
}

export function AdminDashboardClient({
  initialRestaurants,
  initialExports,
}: {
  initialRestaurants: RestaurantRow[];
  initialExports: ExportLogRow[];
}) {
  const [restaurants, setRestaurants] = useState<RestaurantRow[]>(initialRestaurants);
  const [exportsLog, setExportsLog] = useState<ExportLogRow[]>(initialExports);

  const [name, setName] = useState('');
  const [plan, setPlan] = useState<PlanType>('monthly');
  const [gstRate, setGstRate] = useState('5');
  const [sheetUrl, setSheetUrl] = useState('');
  const [managerName, setManagerName] = useState('');
  const [managerEmail, setManagerEmail] = useState('');
  const [managerPassword, setManagerPassword] = useState('');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tempCreds, setTempCreds] = useState<{ email: string; password: string } | null>(null);

  async function refresh() {
    const res = await fetch('/api/admin/restaurants', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as {
        restaurants: RestaurantRow[];
        exports: ExportLogRow[];
      };
      setRestaurants(json.restaurants);
      setExportsLog(json.exports);
    }
  }

  async function addRestaurant(e: React.FormEvent) {
    e.preventDefault();
    setBusyId('create');
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/restaurants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          plan,
          gst_rate: Number(gstRate),
          sheet_url: sheetUrl,
          manager_name: managerName,
          manager_email: managerEmail,
          manager_password: managerPassword,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        restaurant?: RestaurantRow;
        managerCreated?: boolean;
        managerError?: string | null;
        tempCredentials?: { email: string; password: string } | null;
      };
      if (!res.ok) setError(json.error || 'Could not add restaurant.');
      else {
        if (json.restaurant) {
          setRestaurants((prev) => [json.restaurant!, ...prev.filter((r) => r.id !== json.restaurant!.id)]);
        }
        setName('');
        setSheetUrl('');
        setManagerName('');
        setManagerEmail('');
        setManagerPassword('');
        setTempCreds(json.tempCredentials ?? null);
        if (json.managerError) {
          setError(`Restaurant created, but manager login failed: ${json.managerError}`);
        }
        setMessage(
          json.managerCreated
            ? 'Restaurant created with temporary manager credentials (must be changed on first login).'
            : 'Restaurant created.'
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  async function patchRestaurant(id: string, patch: Record<string, unknown>, okMsg: string) {
    setBusyId(id);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/admin/restaurants/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as { error?: string; restaurant?: RestaurantRow };
      if (!res.ok) setError(json.error || 'Update failed.');
      else {
        if (json.restaurant) {
          setRestaurants((prev) => prev.map((r) => (r.id === id ? json.restaurant! : r)));
        }
        setMessage(okMsg);
      }
    } finally {
      setBusyId(null);
    }
  }

  async function exportRestaurant(r: RestaurantRow, format: 'google_sheet' | 'csv') {
    setBusyId(`${r.id}-${format}`);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/admin/restaurants/${r.id}/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format }),
      });

      if (format === 'csv' && res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${r.slug}-export.csv`;
        a.click();
        URL.revokeObjectURL(url);
        setMessage(`Exported ${r.name} to CSV.`);
        await refresh();
        return;
      }

      const json = (await res.json()) as { spreadsheetUrl?: string; error?: string };
      if (!res.ok) {
        setError(json.error || 'Export failed.');
      } else {
        setMessage(`Exported ${r.name} to Google Sheet.`);
        if (json.spreadsheetUrl) window.open(json.spreadsheetUrl, '_blank', 'noopener,noreferrer');
      }
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function deleteRestaurant(r: RestaurantRow) {
    setBusyId(`${r.id}-delete`);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/admin/restaurants/${r.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmName: confirmDeleteName }),
      });
      const json = (await res.json()) as { error?: string; deletedId?: string };
      if (!res.ok) {
        setError(json.error || 'Could not delete restaurant.');
        return;
      }
      setRestaurants((prev) => prev.filter((item) => item.id !== r.id));
      setConfirmDeleteId(null);
      setConfirmDeleteName('');
      setMessage(`${r.name} deleted.`);
    } finally {
      setBusyId(null);
    }
  }

  const nameById = new Map(restaurants.map((r) => [r.id, r.name]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Super admin</h1>
        <p className="mt-1 text-sm text-stone-600">
          Add restaurants, manage plans and active status, inspect sheet links, and export data.
        </p>
      </div>

      <form onSubmit={addRestaurant} className="space-y-4 rounded-xl border border-stone-200 bg-white p-5">
        <h2 className="text-base font-semibold text-stone-900">Add restaurant</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input
            type="text"
            placeholder="Restaurant name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm"
          />
          <select
            value={plan}
            onChange={(e) => setPlan(e.target.value as PlanType)}
            className="min-h-12 rounded-lg border border-stone-300 bg-white px-3 text-sm"
          >
            <option value="monthly">Monthly plan</option>
            <option value="one_time">One-time plan</option>
          </select>
          <input
            type="number"
            min="0"
            max="28"
            step="0.01"
            placeholder="GST %"
            value={gstRate}
            onChange={(e) => setGstRate(e.target.value)}
            className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm"
          />
          <input
            type="url"
            placeholder="Menu Google Sheet URL (optional)"
            value={sheetUrl}
            onChange={(e) => setSheetUrl(e.target.value)}
            className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <input
            type="text"
            placeholder="Initial manager name (optional)"
            value={managerName}
            onChange={(e) => setManagerName(e.target.value)}
            className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm"
          />
          <input
            type="email"
            placeholder="Initial manager email (optional)"
            value={managerEmail}
            onChange={(e) => setManagerEmail(e.target.value)}
            className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm"
          />
          <input
            type="password"
            minLength={10}
            placeholder="Temp password (auto-generated if blank)"
            value={managerPassword}
            onChange={(e) => setManagerPassword(e.target.value)}
            className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={busyId === 'create'}
          className="min-h-12 rounded-lg bg-[var(--accent)] px-6 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          {busyId === 'create' ? 'Creating...' : 'Create restaurant'}
        </button>
      </form>

      {message ? (
        <p className="rounded-lg border border-stone-300 bg-[var(--accent-soft)] px-4 py-3 text-sm text-stone-900">
          {message}
        </p>
      ) : null}
      {tempCreds ? (
        <div className="rounded-lg border-2 border-[var(--accent)] bg-white px-4 py-3 text-sm text-stone-900">
          <div className="font-semibold">Temporary manager credentials (shown once)</div>
          <div className="mt-1 font-mono text-xs">
            Email: {tempCreds.email}
            <br />
            Password: {tempCreds.password}
          </div>
          <p className="mt-1 text-xs text-stone-600">
            The manager will be required to change this password on first login.
          </p>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-lg border border-stone-400 bg-stone-100 px-4 py-3 text-sm text-stone-900">
          {error}
        </p>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-stone-900">
          Restaurants ({restaurants.length})
        </h2>
        <div className="space-y-3">
          {restaurants.map((r) => (
            <div key={r.id} className="rounded-xl border border-stone-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold text-stone-900">{r.name}</h3>
                  <p className="mt-0.5 text-xs text-stone-500">
                    Slug: {r.slug} · GST {r.gst_rate}% · Last sync:{' '}
                    {formatDateTime(r.last_menu_sync_at)} ({r.last_menu_sync_status})
                  </p>
                  {r.sheet_url ? (
                    <a
                      href={r.sheet_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-block text-xs font-medium text-[var(--accent)] underline"
                    >
                      View menu Google Sheet
                    </a>
                  ) : (
                    <span className="mt-1 inline-block text-xs text-stone-400">
                      No sheet link set
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Plan for ${r.name}`}
                    value={r.plan}
                    disabled={busyId === r.id}
                    onChange={(e) =>
                      patchRestaurant(
                        r.id,
                        { plan: e.target.value },
                        `${r.name} switched to ${e.target.value === 'one_time' ? 'one-time' : 'monthly'} plan.`
                      )
                    }
                    className="min-h-10 rounded-lg border border-stone-300 bg-white px-2.5 text-xs font-medium"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="one_time">One-time</option>
                  </select>

                  <button
                    type="button"
                    disabled={busyId === r.id}
                    onClick={() =>
                      patchRestaurant(
                        r.id,
                        { is_active: !r.is_active },
                        `${r.name} ${r.is_active ? 'paused' : 'activated'}.`
                      )
                    }
                    className={`min-h-10 rounded-lg border px-3 text-xs font-medium ${
                      r.is_active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-stone-400 bg-stone-100 text-stone-800'
                    }`}
                  >
                    {r.is_active ? 'Active (Pause)' : 'Paused (Activate)'}
                  </button>

                  <button
                    type="button"
                    disabled={busyId === `${r.id}-google_sheet`}
                    onClick={() => exportRestaurant(r, 'google_sheet')}
                    className="min-h-10 rounded-lg border border-stone-300 px-3 text-xs font-medium text-stone-900 hover:bg-stone-50"
                  >
                    Export to Sheet
                  </button>

                  <button
                    type="button"
                    disabled={busyId === `${r.id}-csv`}
                    onClick={() => exportRestaurant(r, 'csv')}
                    className="min-h-10 rounded-lg border border-stone-300 px-3 text-xs font-medium text-stone-900 hover:bg-stone-50"
                  >
                    Export CSV
                  </button>

                  <button
                    type="button"
                    disabled={busyId === r.id || busyId === `${r.id}-delete`}
                    onClick={() => {
                      if (confirmDeleteId === r.id) {
                        setConfirmDeleteId(null);
                        setConfirmDeleteName('');
                      } else {
                        setConfirmDeleteId(r.id);
                        setConfirmDeleteName('');
                        setError(null);
                      }
                    }}
                    className="min-h-10 rounded-lg border border-red-300 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                  >
                    Delete
                  </button>
                </div>
              </div>

              {confirmDeleteId === r.id ? (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3.5">
                  <p className="text-xs font-medium text-red-900">
                    Delete <span className="font-semibold">{r.name}</span>?
                  </p>
                  <p className="mt-1 text-xs text-red-800">
                    This pauses QR ordering, closes open tables, disables staff logins for this
                    restaurant, and removes it from this list. Past orders and audit logs remain
                    archived.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={confirmDeleteName}
                      onChange={(e) => setConfirmDeleteName(e.target.value)}
                      placeholder={`Type "${r.name}" to confirm`}
                      aria-label={`Confirm name for deleting ${r.name}`}
                      className="min-h-10 flex-1 rounded-lg border border-red-300 bg-white px-3 text-xs text-stone-900 sm:max-w-xs"
                    />
                    <button
                      type="button"
                      disabled={
                        busyId === `${r.id}-delete` ||
                        confirmDeleteName.trim().toLowerCase() !== r.name.trim().toLowerCase()
                      }
                      onClick={() => deleteRestaurant(r)}
                      className="min-h-10 rounded-lg bg-red-700 px-3.5 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50"
                    >
                      {busyId === `${r.id}-delete` ? 'Deleting...' : 'Confirm delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteId(null);
                        setConfirmDeleteName('');
                      }}
                      className="min-h-10 rounded-lg border border-stone-300 bg-white px-3 text-xs font-medium text-stone-700 hover:bg-stone-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="text-base font-semibold text-stone-900">Recent exports</h2>
        {exportsLog.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">No exports yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 text-xs text-stone-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Time</th>
                  <th className="py-2 pr-4 font-medium">Restaurant</th>
                  <th className="py-2 pr-4 font-medium">Format</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 font-medium">Link / note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {exportsLog.map((e) => (
                  <tr key={e.id}>
                    <td className="py-2 pr-4 text-xs text-stone-600">
                      {formatDateTime(e.created_at)}
                    </td>
                    <td className="py-2 pr-4 text-stone-900">
                      {nameById.get(e.restaurant_id) ?? 'Deleted restaurant'}
                    </td>
                    <td className="py-2 pr-4 text-xs text-stone-700">{e.format}</td>
                    <td className="py-2 pr-4 text-xs font-medium text-stone-900">{e.status}</td>
                    <td className="py-2 text-xs text-stone-600">
                      {e.target_sheet_url ? (
                        <a
                          href={e.target_sheet_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--accent)] underline"
                        >
                          Open sheet
                        </a>
                      ) : (
                        e.error_message || 'Downloaded'
                      )}
                    </td>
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
