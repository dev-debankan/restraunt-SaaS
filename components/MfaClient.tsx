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
  const [totpQrCode, setTotpQrCode] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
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
          // Remove stale unverified factors so refreshing /mfa always yields a fresh QR code.
          const stale =
            factors?.all?.filter(
              (f) => f.factor_type === 'totp' && f.status !== 'verified'
            ) ?? [];
          for (const f of stale) {
            await supabase.auth.mfa.unenroll({ factorId: f.id });
          }

          const { data: enrolled, error: enErr } = await supabase.auth.mfa.enroll({
            factorType: 'totp',
            friendlyName: 'Super Admin Authenticator',
          });
          if (enErr || !enrolled) {
            setError('Could not start two-factor setup.');
          } else {
          const rawQr = enrolled.totp.qr_code || '';
          const qrDataUrl = rawQr
            ? rawQr.startsWith('data:')
              ? rawQr
              : `data:image/svg+xml;utf8,${encodeURIComponent(rawQr)}`
            : null;
          setFactorId(enrolled.id);
          setTotpUri(enrolled.totp.uri);
          setTotpQrCode(qrDataUrl);
          setTotpSecret(enrolled.totp.secret || null);
          }
        }
      } catch {
        setError('Two-factor authentication could not initialize.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function copySecret() {
    if (!totpSecret) return;
    try {
      await navigator.clipboard.writeText(totpSecret);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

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
      {totpQrCode || totpUri ? (
        <div className="flex flex-col items-center rounded-xl border border-stone-200 bg-stone-50 p-4 text-center">
          <p className="mb-3 text-xs text-stone-700">
            Open Google Authenticator, 1Password, or Authy and scan this QR code inside the app.
          </p>
          {totpQrCode ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={totpQrCode}
              alt="Two-factor authenticator QR code"
              width={200}
              height={200}
              className="block h-[200px] w-[200px] rounded-md border border-stone-200 bg-white p-2"
            />
          ) : totpUri ? (
            <QrCode value={totpUri} size={200} label="Two-factor authenticator QR code" />
          ) : null}

          {totpSecret ? (
            <div className="mt-3 w-full rounded-lg border border-stone-200 bg-white px-3 py-2.5 text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-stone-500">
                  Or enter setup key manually
                </span>
                <button
                  type="button"
                  onClick={copySecret}
                  className="text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  {copied ? 'Copied' : 'Copy key'}
                </button>
              </div>
              <p className="mt-1 break-all font-mono text-xs tracking-wider text-stone-900 select-all">
                {totpSecret}
              </p>
            </div>
          ) : null}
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
