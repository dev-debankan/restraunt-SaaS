'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function ChangePasswordForm() {
  const router = useRouter();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 10) {
      setError('Password must be at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword }),
      });
      const json = (await res.json()) as { redirectTo?: string; error?: string };
      if (!res.ok) {
        setError(json.error || 'Could not change password.');
        setLoading(false);
        return;
      }
      router.replace(json.redirectTo || '/manager');
      router.refresh();
    } catch {
      setError('Network error. Please try again.');
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-4">
      <div>
        <label htmlFor="new-password" className="block text-sm font-medium text-stone-800">
          New password
        </label>
        <input
          id="new-password"
          type="password"
          minLength={10}
          required
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          className="mt-1.5 block min-h-12 w-full rounded-lg border border-stone-300 bg-white px-3.5 text-base text-stone-900 focus:border-[var(--accent)] focus:outline-none"
        />
      </div>

      <div>
        <label htmlFor="confirm-password" className="block text-sm font-medium text-stone-800">
          Confirm new password
        </label>
        <input
          id="confirm-password"
          type="password"
          minLength={10}
          required
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          className="mt-1.5 block min-h-12 w-full rounded-lg border border-stone-300 bg-white px-3.5 text-base text-stone-900 focus:border-[var(--accent)] focus:outline-none"
        />
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-sm text-stone-900">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={loading}
        className="flex min-h-12 w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 text-base font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
      >
        {loading ? 'Updating...' : 'Save new password'}
      </button>
    </form>
  );
}
