'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

export function LoginForm({ nextPath }: { nextPath?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const supabase = createClient();
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInErr) {
        setError('Invalid email or password.');
        setLoading(false);
        return;
      }

      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      const data = (await res.json()) as {
        role?: string;
        mustChangePassword?: boolean;
        error?: string;
      };
      if (!res.ok || !data.role) {
        await supabase.auth.signOut();
        setError(data.error || 'No active staff profile found for this account.');
        setLoading(false);
        return;
      }

      if (data.mustChangePassword) {
        router.replace('/change-password');
        router.refresh();
        return;
      }

      const safeNext =
        nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : null;

      if (data.role === 'super_admin') {
        router.replace(safeNext && safeNext.startsWith('/admin') ? safeNext : '/admin');
      } else if (data.role === 'manager') {
        router.replace(
          safeNext && (safeNext.startsWith('/manager') || safeNext.startsWith('/kitchen'))
            ? safeNext
            : '/manager'
        );
      } else {
        router.replace('/kitchen');
      }
      router.refresh();
    } catch {
      setError('Could not sign in. Please try again.');
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-4">
      <div>
        <label htmlFor="email" className="block text-sm font-medium text-stone-800">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1.5 block min-h-12 w-full rounded-lg border border-stone-300 bg-white px-3.5 text-base text-stone-900 focus:border-[var(--accent)] focus:outline-none"
        />
      </div>

      <div>
        <label htmlFor="password" className="block text-sm font-medium text-stone-800">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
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
        {loading ? 'Signing in...' : 'Sign in'}
      </button>
    </form>
  );
}
