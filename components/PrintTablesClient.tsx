'use client';

import { useEffect, useState } from 'react';
import { QrCode } from './QrCode';

const SESSION_QR_KEY = 'issued_table_qr_tokens';

export function PrintTablesClient({
  restaurantName,
  tables,
  appOrigin,
}: {
  restaurantName: string;
  tables: Array<{ id: string; label: string }>;
  appOrigin: string;
}) {
  const [tokens, setTokens] = useState<Record<string, string>>({});

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(SESSION_QR_KEY);
      if (raw) setTokens(JSON.parse(raw) as Record<string, string>);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
      {tables.map((t) => {
        const token = tokens[t.id];
        return (
          <div
            key={t.id}
            className="print-card flex flex-col items-center rounded-xl border border-stone-300 bg-white p-5 text-center"
          >
            <div className="text-sm font-medium text-stone-600">{restaurantName}</div>
            <div className="mt-1 text-2xl font-semibold text-stone-900">{t.label}</div>
            <div className="my-3">
              {token ? (
                <QrCode
                  value={`${appOrigin}/t/${token}`}
                  size={180}
                  label={`Table ${t.label} QR code`}
                />
              ) : (
                <div className="flex h-[180px] w-[180px] items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50 p-3 text-xs text-stone-600">
                  Rotate QR on Tables page to display for printing
                </div>
              )}
            </div>
            <p className="text-xs text-stone-600">Scan to view menu and order</p>
          </div>
        );
      })}
    </div>
  );
}
