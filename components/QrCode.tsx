'use client';

import { useMemo } from 'react';
import { generateQrSvgPath } from '@/lib/qr-svg';

export function QrCode({
  value,
  size = 192,
  label,
}: {
  value: string;
  size?: number;
  label?: string;
}) {
  const qr = useMemo(() => {
    try {
      return generateQrSvgPath(value, 4);
    } catch {
      return null;
    }
  }, [value]);

  if (!qr) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-lg border border-stone-300 bg-stone-50 p-3 text-center text-xs text-stone-600"
      >
        QR value too long to render
      </div>
    );
  }

  return (
    <svg
      role="img"
      aria-label={label || 'QR code'}
      viewBox={qr.viewBox}
      width={size}
      height={size}
      className="block rounded-md border border-stone-200 bg-white"
      shapeRendering="crispEdges"
    >
      <rect width="100%" height="100%" fill="#ffffff" />
      <path d={qr.d} fill="#1c1917" />
    </svg>
  );
}
