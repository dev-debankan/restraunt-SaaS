'use client';

import { useState } from 'react';
import Link from 'next/link';
import { QrCode } from './QrCode';

interface TableRow {
  id: string;
  label: string;
  qr_token: string;
  qr_token_rotated_at: string;
  is_active: boolean;
}

export function ManagerTablesClient({
  initialTables,
  appOrigin,
}: {
  initialTables: TableRow[];
  appOrigin: string;
}) {
  const [tables, setTables] = useState<TableRow[]>(initialTables);
  const [newLabel, setNewLabel] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch('/api/manager/tables', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as { tables: TableRow[] };
      setTables(json.tables);
    }
  }

  async function createTable(e: React.FormEvent) {
    e.preventDefault();
    if (!newLabel.trim()) return;
    setBusyId('new');
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/manager/tables', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: newLabel.trim() }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error || 'Could not add table.');
      else {
        setNewLabel('');
        setMessage('Table added with a fresh random QR token.');
      }
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function updateTable(id: string, payload: Record<string, unknown>, doneMsg: string) {
    setBusyId(id);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/manager/tables/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error || 'Update failed.');
      else setMessage(doneMsg);
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Tables and QR codes</h1>
          <p className="mt-1 text-sm text-stone-600">
            Every table uses a random 256-bit token. Rotating a QR invalidates old links immediately.
          </p>
        </div>
        <Link
          href="/manager/tables/print"
          className="inline-flex min-h-11 items-center rounded-lg border border-stone-300 bg-white px-4 text-sm font-medium text-stone-900 hover:bg-stone-50"
        >
          Open printable QR sheet
        </Link>
      </div>

      <form onSubmit={createTable} className="flex flex-wrap gap-2 rounded-xl border border-stone-200 bg-white p-4">
        <input
          type="text"
          placeholder="New table label (e.g. T4, Balcony 2)"
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          maxLength={40}
          required
          className="min-h-12 flex-1 rounded-lg border border-stone-300 px-3.5 text-sm"
        />
        <button
          type="submit"
          disabled={busyId === 'new'}
          className="min-h-12 rounded-lg bg-[var(--accent)] px-5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          Add table
        </button>
      </form>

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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((t) => {
          const url = `${appOrigin}/t/${t.qr_token}`;
          return (
            <div key={t.id} className="rounded-xl border border-stone-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-stone-900">{t.label}</h2>
                <span className="rounded bg-stone-100 px-2 py-0.5 text-xs text-stone-700">
                  {t.is_active ? 'Active' : 'Disabled'}
                </span>
              </div>

              <div className="mt-3 flex justify-center">
                <QrCode value={url} size={156} label={`QR code for table ${t.label}`} />
              </div>

              <p className="mt-3 truncate rounded bg-stone-50 px-2 py-1.5 font-mono text-[11px] text-stone-600">
                /t/{t.qr_token.slice(0, 12)}…
              </p>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyId === t.id}
                  onClick={() =>
                    updateTable(t.id, { rotate: true }, `Rotated QR for ${t.label}. Old link revoked.`)
                  }
                  className="min-h-10 rounded-lg border border-stone-300 px-2 text-xs font-medium text-stone-900 hover:bg-stone-50 disabled:opacity-50"
                >
                  Rotate QR
                </button>
                <button
                  type="button"
                  disabled={busyId === t.id}
                  onClick={() =>
                    updateTable(
                      t.id,
                      { is_active: !t.is_active },
                      `${t.label} ${t.is_active ? 'disabled' : 'enabled'}.`
                    )
                  }
                  className="min-h-10 rounded-lg border border-stone-300 px-2 text-xs font-medium text-stone-900 hover:bg-stone-50 disabled:opacity-50"
                >
                  {t.is_active ? 'Disable' : 'Enable'}
                </button>
              </div>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 block text-center text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Test table link
              </a>
            </div>
          );
        })}
      </div>
    </div>
  );
}
