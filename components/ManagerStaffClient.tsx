'use client';

import { useState } from 'react';
import { formatDateTime } from '@/lib/format';

interface StaffRow {
  user_id: string;
  email: string;
  full_name: string;
  role: 'manager' | 'kitchen';
  is_active: boolean;
  created_at: string;
}

export function ManagerStaffClient({
  initialStaff,
  currentUserId,
}: {
  initialStaff: StaffRow[];
  currentUserId: string;
}) {
  const [staffList, setStaffList] = useState<StaffRow[]>(initialStaff);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'kitchen' | 'manager'>('kitchen');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch('/api/manager/staff', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as { staff: StaffRow[] };
      setStaffList(json.staff);
    }
  }

  async function createStaff(e: React.FormEvent) {
    e.preventDefault();
    setBusy('new');
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/manager/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: fullName, email, password, role }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error || 'Could not create staff account.');
      else {
        setFullName('');
        setEmail('');
        setPassword('');
        setMessage('Staff account created.');
      }
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function toggleActive(row: StaffRow) {
    setBusy(row.user_id);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/manager/staff/${row.user_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !row.is_active }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error || 'Could not update staff status.');
      else setMessage(`${row.full_name} ${row.is_active ? 'disabled' : 'enabled'}.`);
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Staff accounts</h1>
        <p className="mt-1 text-sm text-stone-600">
          Add kitchen and manager accounts for your restaurant only.
        </p>
      </div>

      <form onSubmit={createStaff} className="grid gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <input
          type="text"
          placeholder="Full name"
          required
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm"
        />
        <input
          type="email"
          placeholder="Email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm"
        />
        <input
          type="password"
          placeholder="Password (min 10 chars)"
          minLength={10}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="min-h-12 rounded-lg border border-stone-300 px-3 text-sm"
        />
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as 'kitchen' | 'manager')}
          className="min-h-12 rounded-lg border border-stone-300 bg-white px-3 text-sm"
        >
          <option value="kitchen">Kitchen</option>
          <option value="manager">Manager</option>
        </select>
        <button
          type="submit"
          disabled={busy === 'new'}
          className="min-h-12 rounded-lg bg-[var(--accent)] px-4 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          Add staff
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

      <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white p-4">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 text-xs text-stone-500">
            <tr>
              <th className="py-2 pr-4 font-medium">Name</th>
              <th className="py-2 pr-4 font-medium">Email</th>
              <th className="py-2 pr-4 font-medium">Role</th>
              <th className="py-2 pr-4 font-medium">Status</th>
              <th className="py-2 pr-4 font-medium">Created</th>
              <th className="py-2 font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {staffList.map((s) => (
              <tr key={s.user_id}>
                <td className="py-2.5 pr-4 font-medium text-stone-900">{s.full_name}</td>
                <td className="py-2.5 pr-4 text-stone-700">{s.email}</td>
                <td className="py-2.5 pr-4 text-xs text-stone-700">{s.role}</td>
                <td className="py-2.5 pr-4 text-xs text-stone-700">
                  {s.is_active ? 'Active' : 'Disabled'}
                </td>
                <td className="py-2.5 pr-4 text-xs text-stone-500">
                  {formatDateTime(s.created_at)}
                </td>
                <td className="py-2.5">
                  <button
                    type="button"
                    disabled={busy === s.user_id || s.user_id === currentUserId}
                    onClick={() => toggleActive(s)}
                    className="min-h-10 rounded-lg border border-stone-300 px-3 text-xs font-medium text-stone-900 hover:bg-stone-50 disabled:opacity-50"
                  >
                    {s.user_id === currentUserId ? 'You' : s.is_active ? 'Disable' : 'Enable'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
