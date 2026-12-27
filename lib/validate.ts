const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UPI_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const SHEET_URL_RE = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,120})/;
const SHEET_RANGE_RE = /^[A-Za-z0-9 _'-]{1,60}![A-Z]{1,3}[0-9]*:[A-Z]{1,3}[0-9]*$/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function isValidSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 2 && value.length <= 80 && SLUG_RE.test(value);
}

export function isValidEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 160 && EMAIL_RE.test(value.trim());
}

export function isValidUpiId(value: unknown): value is string {
  return typeof value === 'string' && UPI_RE.test(value.trim());
}

export function isValidToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_RE.test(value);
}

export function extractGoogleSheetId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  const match = SHEET_URL_RE.exec(trimmed);
  if (match?.[1]) return match[1];
  return null;
}

export function isValidSheetUrl(value: unknown): value is string {
  return typeof value === 'string' && extractGoogleSheetId(value) !== null;
}

export function sanitizeSheetRange(value: unknown): string {
  if (typeof value !== 'string') return 'Sheet1!A:H';
  const trimmed = value.trim();
  return SHEET_RANGE_RE.test(trimmed) ? trimmed : 'Sheet1!A:H';
}

const PRIVATE_HOST_RE =
  /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|\[::1\]|::1)/i;

export function isSafeImageUrl(value: string, allowDataImage = false): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return false;
  if (allowDataImage && trimmed.length <= 280_000 && SAFE_DATA_IMAGE_RE.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (PRIVATE_HOST_RE.test(parsed.hostname)) return false;
    if (/\.svg$/i.test(parsed.pathname)) return false;
    if (/\s/.test(trimmed)) return false;
    return parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

export function parseGstRate(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(n) || n < 0 || n > 28) return null;
  return Math.round(n * 100) / 100;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName: string;
  amountPaise: number;
  note: string;
}): string {
  const q = new URLSearchParams({
    pa: params.upiId,
    pn: params.payeeName.slice(0, 60),
    am: (params.amountPaise / 100).toFixed(2),
    cu: 'INR',
    tn: params.note.slice(0, 60),
  });
  return `upi://pay?${q.toString()}`;
}
