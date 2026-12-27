'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { QrCode } from './QrCode';

export function MfaClient() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const supabase = createClient();
        const { data: factors } = await supabase.auth.mfa.listFactors();
        const verified = factors?.totp?.find((f) => f.status === 'verified');
        if (verified) {
          setFactorId(verified.id);
        } else {
          const { data: enrolled, error: enErr } = await supabase.auth.mfa.enroll({
            factorType: 'totp',
            friendlyName: 'Super Admin Authenticator',
          });
          if (enErr || !enrolled) {
            setError('Could not start two-factor setup.');
          } else {
            setFactorId(enrolled.id);
            setTotpUri(enrolled.totp.uri);
          }
        }
      } catch {
        setError('Two-factor authentication could not initialize.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!factorId) return;
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: vErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId,
        code: code.trim(),
      });
      if (vErr) {
        setError('Invalid 6-digit code. Try again.');
        setBusy(false);
        return;
      }
      router.replace('/admin');
      router.refresh();
    } catch {
      setError('Could not verify code.');
      setBusy(false);
    }
  }

  if (loading) return <p className="mt-6 text-sm text-stone-500">Preparing two-factor login...</p>;

  return (
    <form onSubmit={verify} className="mt-6 space-y-4">
      {totpUri ? (
        <div className="flex flex-col items-center rounded-xl border border-stone-200 bg-stone-50 p-4 text-center">
          <p className="mb-3 text-xs text-stone-700">
            Scan this QR code in your authenticator app (Google Authenticator / 1Password / Authy).
          </p>
          <QrCode value={totpUri} size={180} label="Two-factor authenticator QR code" />
        </div>
      ) : (
        <p className="text-sm text-stone-600">
          Enter the 6-digit code from your authenticator app to unlock the super admin console.
        </p>
      )}

      <div>
        <label htmlFor="mfa-code" className="block text-sm font-medium text-stone-800">
          6-digit verification code
        </label>
        <input
          id="mfa-code"
          type="text"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          className="mt-1.5 min-h-12 w-full rounded-lg border border-stone-300 px-3.5 text-center font-mono text-lg tracking-widest"
        />
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-sm text-stone-900">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={busy || !factorId || code.length !== 6}
        className="flex min-h-12 w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 text-base font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
      >
        {busy ? 'Verifying...' : 'Verify and continue'}
      </button>
    </form>
  );
}
