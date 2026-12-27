'use client';

import { useState } from 'react';

interface SettingsData {
  gst_rate: number;
  max_order_total_rupees: number;
  upi_id: string | null;
  payment_qr_url: string | null;
  sheet_url: string | null;
  sheet_range: string;
}

export function ManagerSettingsClient({ initial }: { initial: SettingsData }) {
  const [gstRate, setGstRate] = useState(String(initial.gst_rate));
  const [maxOrderRupees, setMaxOrderRupees] = useState(String(initial.max_order_total_rupees || 25000));
  const [upiId, setUpiId] = useState(initial.upi_id ?? '');
  const [qrUrl, setQrUrl] = useState(initial.payment_qr_url ?? '');
  const [sheetUrl, setSheetUrl] = useState(initial.sheet_url ?? '');
  const [sheetRange, setSheetRange] = useState(initial.sheet_range || 'Sheet1!A:H');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleQrFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Upload a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 200 * 1024) {
      setError('Payment QR image must be under 200 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setQrUrl(reader.result);
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/manager/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gst_rate: Number(gstRate),
          max_order_total_paise: Math.round(Number(maxOrderRupees) * 100),
          upi_id: upiId,
          payment_qr_url: qrUrl,
          sheet_url: sheetUrl,
          sheet_range: sheetRange,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error || 'Could not save settings.');
      else setMessage('Settings saved.');
    } catch {
      setError('Network error.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Restaurant settings</h1>
        <p className="mt-1 text-sm text-stone-600">
          Configure your GST rate, payment QR image, UPI ID, and menu Google Sheet.
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-5 rounded-xl border border-stone-200 bg-white p-5">
        <div>
          <label htmlFor="gst-rate" className="block text-sm font-medium text-stone-800">
            GST rate (%)
          </label>
          <input
            id="gst-rate"
            type="number"
            min="0"
            max="28"
            step="0.01"
            required
            value={gstRate}
            onChange={(e) => setGstRate(e.target.value)}
            className="mt-1.5 min-h-12 w-full rounded-lg border border-stone-300 px-3.5 text-sm"
          />
        </div>

        <div>
          <label htmlFor="max-order" className="block text-sm font-medium text-stone-800">
            Maximum order total (₹)
          </label>
          <input
            id="max-order"
            type="number"
            min="100"
            max="1000000"
            step="1"
            required
            value={maxOrderRupees}
            onChange={(e) => setMaxOrderRupees(e.target.value)}
            className="mt-1.5 min-h-12 w-full rounded-lg border border-stone-300 px-3.5 text-sm"
          />
        </div>

        <div>
          <label htmlFor="upi-id" className="block text-sm font-medium text-stone-800">
            UPI ID
          </label>
          <input
            id="upi-id"
            type="text"
            placeholder="restaurant@okaxis"
            value={upiId}
            onChange={(e) => setUpiId(e.target.value)}
            className="mt-1.5 min-h-12 w-full rounded-lg border border-stone-300 px-3.5 text-sm"
          />
        </div>

        <div>
          <label htmlFor="qr-url" className="block text-sm font-medium text-stone-800">
            Payment QR image URL (https) or upload PNG/JPEG/WebP under 200 KB
          </label>
          <input
            id="qr-url"
            type="text"
            placeholder="https://..."
            value={qrUrl}
            onChange={(e) => setQrUrl(e.target.value)}
            className="mt-1.5 min-h-12 w-full rounded-lg border border-stone-300 px-3.5 text-sm"
          />
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleQrFile}
            className="mt-2 block text-xs text-stone-600"
          />
          {qrUrl ? (
            <div className="mt-3 flex items-center gap-4">
              <img
                src={qrUrl}
                alt="Payment QR preview"
                className="h-28 w-28 rounded-lg border border-stone-200 object-contain"
              />
              <button
                type="button"
                onClick={() => setQrUrl('')}
                className="min-h-10 rounded-lg border border-stone-300 px-3 text-xs text-stone-700"
              >
                Remove image
              </button>
            </div>
          ) : null}
        </div>

        <div>
          <label htmlFor="sheet-url" className="block text-sm font-medium text-stone-800">
            Google Sheet URL (view-only)
          </label>
          <input
            id="sheet-url"
            type="url"
            placeholder="https://docs.google.com/spreadsheets/d/..."
            value={sheetUrl}
            onChange={(e) => setSheetUrl(e.target.value)}
            className="mt-1.5 min-h-12 w-full rounded-lg border border-stone-300 px-3.5 text-sm"
          />
        </div>

        <div>
          <label htmlFor="sheet-range" className="block text-sm font-medium text-stone-800">
            Sheet range
          </label>
          <input
            id="sheet-range"
            type="text"
            placeholder="Sheet1!A:H"
            value={sheetRange}
            onChange={(e) => setSheetRange(e.target.value)}
            className="mt-1.5 min-h-12 w-full rounded-lg border border-stone-300 px-3.5 text-sm"
          />
        </div>

        {message ? (
          <p className="rounded-lg border border-stone-300 bg-[var(--accent-soft)] px-4 py-2.5 text-sm text-stone-900">
            {message}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-lg border border-stone-400 bg-stone-100 px-4 py-2.5 text-sm text-stone-900">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={saving}
          className="min-h-12 rounded-lg bg-[var(--accent)] px-6 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save settings'}
        </button>
      </form>
    </div>
  );
}
