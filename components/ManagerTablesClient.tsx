'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { QrCode } from './QrCode';

interface TableRow {
  id: string;
  label: string;
  qr_token_rotated_at: string;
  is_active: boolean;
  accepts_scans: boolean;
  qr_token?: string;
}

const SESSION_QR_KEY = 'issued_table_qr_tokens';

function loadSessionTokens(): Record<string, string> {
  try {
    const raw = window.sessionStorage.getItem(SESSION_QR_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveSessionTokens(map: Record<string, string>) {
  try {
    window.sessionStorage.setItem(SESSION_QR_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

export function ManagerTablesClient({
  initialTables,
  appOrigin,
}: {
  initialTables: TableRow[];
  appOrigin: string;
}) {
  const [tables, setTables] = useState<TableRow[]>(initialTables);
  const [freshTokens, setFreshTokens] = useState<Record<string, string>>({});
  const [newLabel, setNewLabel] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    id: string;
    type: 'rotate' | 'remove';
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFreshTokens(loadSessionTokens());
  }, []);

  function rememberToken(id: string, token: string) {
    setFreshTokens((prev) => {
      const next = { ...prev, [id]: token };
      saveSessionTokens(next);
      return next;
    });
  }

  function forgetToken(id: string) {
    setFreshTokens((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      saveSessionTokens(next);
      return next;
    });
  }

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
      const json = (await res.json()) as { error?: string; table?: TableRow };
      if (!res.ok) setError(json.error || 'Could not add table.');
      else {
        if (json.table?.qr_token) rememberToken(json.table.id, json.table.qr_token);
        setNewLabel('');
        setMessage('Table added. Print or save this QR now — only its SHA-256 hash is stored in the database.');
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
      const json = (await res.json()) as { error?: string; table?: TableRow };
      if (!res.ok) setError(json.error || 'Update failed.');
      else {
        if (json.table?.qr_token) rememberToken(json.table.id, json.table.qr_token);
        if (payload.rotate === true) setConfirmAction(null);
        setMessage(doneMsg);
      }
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function removeTable(t: TableRow) {
    setBusyId(t.id);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/manager/tables/${t.id}`, {
        method: 'DELETE',
      });
      const json = (await res.json()) as { error?: string; deletedId?: string };
      if (!res.ok) {
        setError(json.error || 'Could not remove table.');
      } else {
        forgetToken(t.id);
        setConfirmAction(null);
        setTables((prev) => prev.filter((item) => item.id !== t.id));
        setMessage(`Removed table ${t.label}.`);
      }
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
            Only the SHA-256 hash of each QR token is stored in the database. Rotate to issue a new printable QR.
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
          const token = freshTokens[t.id];
          const url = token ? `${appOrigin}/t/${token}` : null;
          return (
            <div key={t.id} className="rounded-xl border border-stone-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-stone-900">{t.label}</h2>
                <span className="rounded bg-stone-100 px-2 py-0.5 text-xs text-stone-700">
                  {!t.is_active ? 'Disabled' : t.accepts_scans ? 'Open' : 'Closed'}
                </span>
              </div>

              <div className="mt-3 flex justify-center">
                {url ? (
                  <QrCode value={url} size={156} label={`QR code for table ${t.label}`} />
                ) : (
                  <div className="flex h-[156px] w-[156px] items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50 p-3 text-center text-xs text-stone-600">
                    Token stored hashed. Rotate QR to print a new code.
                  </div>
                )}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyId === t.id}
                  onClick={() =>
                    setConfirmAction((prev) =>
                      prev?.id === t.id && prev.type === 'rotate'
                        ? null
                        : { id: t.id, type: 'rotate' }
                    )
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
                      { accepts_scans: !t.accepts_scans },
                      `${t.label} ${t.accepts_scans ? 'closed to new scans' : 'opened for scanning'}.`
                    )
                  }
                  className="min-h-10 rounded-lg border border-stone-300 px-2 text-xs font-medium text-stone-900 hover:bg-stone-50 disabled:opacity-50"
                >
                  {t.accepts_scans ? 'Close table QR' : 'Open table'}
                </button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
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
                  className="min-h-9 rounded-lg border border-stone-200 px-2 text-xs text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                >
                  {t.is_active ? 'Disable table' : 'Enable table'}
                </button>
                <button
                  type="button"
                  disabled={busyId === t.id}
                  onClick={() =>
                    setConfirmAction((prev) =>
                      prev?.id === t.id && prev.type === 'remove'
                        ? null
                        : { id: t.id, type: 'remove' }
                    )
                  }
                  className="min-h-9 rounded-lg border border-red-200 bg-white px-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  Remove table
                </button>
              </div>

              {confirmAction?.id === t.id && confirmAction.type === 'rotate' ? (
                <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-left">
                  <p className="text-xs font-medium text-amber-950">
                    Are you sure you want to change the QR for table {t.label}?
                  </p>
                  <p className="mt-1 text-xs text-amber-900">
                    The previous printed QR will stop working immediately.
                  </p>
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      disabled={busyId === t.id}
                      onClick={() =>
                        updateTable(
                          t.id,
                          { rotate: true },
                          `Rotated QR for ${t.label}. Old link revoked.`
                        )
                      }
                      className="min-h-9 flex-1 rounded-lg bg-[var(--accent)] px-2.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      {busyId === t.id ? 'Rotating...' : 'Yes, rotate QR'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="min-h-9 rounded-lg border border-stone-300 bg-white px-3 text-xs font-medium text-stone-700 hover:bg-stone-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}

              {confirmAction?.id === t.id && confirmAction.type === 'remove' ? (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-left">
                  <p className="text-xs font-medium text-red-950">
                    Remove table {t.label}?
                  </p>
                  <p className="mt-1 text-xs text-red-800">
                    This deletes the table listing and revokes its QR code. Tables with past orders
                    must be disabled instead.
                  </p>
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      disabled={busyId === t.id}
                      onClick={() => removeTable(t)}
                      className="min-h-9 flex-1 rounded-lg bg-red-700 px-2.5 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50"
                    >
                      {busyId === t.id ? 'Removing...' : 'Yes, remove'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="min-h-9 rounded-lg border border-stone-300 bg-white px-3 text-xs font-medium text-stone-700 hover:bg-stone-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
              {url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 block text-center text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  Test table link
                </a>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
