import crypto from 'node:crypto';
import type { BadMenuRow } from '../types';
import {
  extractGoogleSheetId,
  isSafeImageUrl,
  sanitizeSheetRange,
  sanitizeSpreadsheetCell,
} from '../validate';

export interface ParsedMenuRow {
  category: string;
  name: string;
  description: string;
  pricePaise: number;
  isVeg: boolean;
  imageUrl: string | null;
  isAvailable: boolean;
  sortOrder: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

async function getGoogleAccessToken(scope: string): Promise<string | null> {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const rawKey = process.env.GOOGLE_PRIVATE_KEY;
  if (!email || !rawKey) return null;

  const privateKey = rawKey.replace(/\\n/g, '\n');
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: email,
      scope,
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  );
  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = signer.sign(privateKey, 'base64url');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Google OAuth token failed (${res.status})`);
  }
  const data = (await res.json()) as { access_token?: string };
  return data.access_token ?? null;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export async function fetchSheetRows(sheetUrl: string, range: string): Promise<string[][]> {
  const sheetId = extractGoogleSheetId(sheetUrl);
  if (!sheetId) {
    throw new Error('Invalid Google Sheet URL. Use a https://docs.google.com/spreadsheets/d/... link.');
  }
  const safeRange = sanitizeSheetRange(range);
  const encodedRange = encodeURIComponent(safeRange);

  // 1) Service account JWT (read-only scope)
  const accessToken = await getGoogleAccessToken(
    'https://www.googleapis.com/auth/spreadsheets.readonly'
  );
  if (accessToken) {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodedRange}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!res.ok) {
      throw new Error(`Google Sheets API error (${res.status}). Check read access.`);
    }
    const json = (await res.json()) as { values?: string[][] };
    return json.values ?? [];
  }

  // 2) Read-only Google Sheets API key
  const apiKey = process.env.GOOGLE_SHEETS_API_KEY;
  if (apiKey) {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodedRange}?key=${encodeURIComponent(apiKey)}`,
      { cache: 'no-store', signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) {
      throw new Error(`Google Sheets API error (${res.status}). Verify sheet sharing and API key.`);
    }
    const json = (await res.json()) as { values?: string[][] };
    return json.values ?? [];
  }

  // 3) Public view-only sheet CSV export fallback
  const tabName = safeRange.split('!')[0]?.replace(/^'|'$/g, '') || 'Sheet1';
  const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}`;
  const res = await fetch(csvUrl, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`Could not fetch sheet (${res.status}). Share the sheet as view-only or configure Google Sheets API.`);
  }
  const csvText = await res.text();
  if (csvText.trimStart().startsWith('<!DOCTYPE html')) {
    throw new Error('Sheet is not publicly viewable. Configure Google Sheets API credentials or set link to view-only.');
  }
  return parseCsv(csvText);
}

function parseBool(raw: string, defaultValue: boolean): boolean | null {
  const v = raw.trim().toLowerCase();
  if (!v) return defaultValue;
  if (['true', 'yes', 'y', '1', 'veg'].includes(v)) return true;
  if (['false', 'no', 'n', '0', 'non-veg', 'nonveg'].includes(v)) return false;
  return null;
}

export function validateMenuSheetRows(rows: string[][]): {
  valid: ParsedMenuRow[];
  badRows: BadMenuRow[];
  totalDataRows: number;
} {
  if (rows.length < 2) {
    return {
      valid: [],
      badRows: [{ row: 1, reason: 'Sheet must have a header row and at least one menu item row.' }],
      totalDataRows: 0,
    };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const idx = {
    category: headers.findIndex((h) => ['category', 'section', 'group'].includes(h)),
    name: headers.findIndex((h) => ['name', 'item', 'item_name', 'dish'].includes(h)),
    description: headers.findIndex((h) => ['description', 'desc', 'details'].includes(h)),
    price: headers.findIndex((h) => ['price', 'rate', 'amount', 'price_inr'].includes(h)),
    veg: headers.findIndex((h) => ['veg', 'is_veg', 'vegetarian', 'diet'].includes(h)),
    imageUrl: headers.findIndex((h) => ['image_url', 'image', 'photo', 'photo_url'].includes(h)),
    available: headers.findIndex((h) => ['available', 'is_available', 'in_stock'].includes(h)),
    sortOrder: headers.findIndex((h) => ['sort_order', 'sort', 'order'].includes(h)),
  };

  if (idx.category === -1 || idx.name === -1 || idx.price === -1) {
    return {
      valid: [],
      badRows: [
        {
          row: 1,
          reason: 'Header row must include category, name, and price columns.',
        },
      ],
      totalDataRows: Math.max(0, rows.length - 1),
    };
  }

  const valid: ParsedMenuRow[] = [];
  const badRows: BadMenuRow[] = [];
  const seen = new Set<string>();
  let totalDataRows = 0;

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const sheetRowNum = i + 1;
    const allEmpty = r.every((cell) => String(cell ?? '').trim() === '');
    if (allEmpty) continue;
    totalDataRows++;

    const category = String(r[idx.category] ?? '').trim();
    const name = String(r[idx.name] ?? '').trim();
    const description = idx.description >= 0 ? String(r[idx.description] ?? '').trim() : '';
    const rawPrice = String(r[idx.price] ?? '').trim().replace(/[₹,\s]/g, '');
    const rawVeg = idx.veg >= 0 ? String(r[idx.veg] ?? '').trim() : '';
    const rawImg = idx.imageUrl >= 0 ? String(r[idx.imageUrl] ?? '').trim() : '';
    const rawAvail = idx.available >= 0 ? String(r[idx.available] ?? '').trim() : '';
    const rawSort = idx.sortOrder >= 0 ? String(r[idx.sortOrder] ?? '').trim() : '';

    if (!category || category.length > 60) {
      badRows.push({ row: sheetRowNum, reason: 'Category is required (max 60 characters).', raw: name || category });
      continue;
    }
    if (!name || name.length > 120) {
      badRows.push({ row: sheetRowNum, reason: 'Item name is required (max 120 characters).', raw: category });
      continue;
    }
    if (description.length > 400) {
      badRows.push({ row: sheetRowNum, reason: 'Description exceeds 400 characters.', raw: name });
      continue;
    }

    const priceNum = Number(rawPrice);
    if (!rawPrice || !Number.isFinite(priceNum) || priceNum <= 0 || priceNum > 100000) {
      badRows.push({ row: sheetRowNum, reason: 'Price must be a positive number up to 100000.', raw: `${name}: ${rawPrice}` });
      continue;
    }

    const isVeg = parseBool(rawVeg, true);
    if (isVeg === null) {
      badRows.push({ row: sheetRowNum, reason: 'Veg column must be yes/no, true/false, veg/non-veg, or 1/0.', raw: name });
      continue;
    }

    const isAvailable = parseBool(rawAvail, true);
    if (isAvailable === null) {
      badRows.push({ row: sheetRowNum, reason: 'Available column must be yes/no, true/false, or 1/0.', raw: name });
      continue;
    }

    let imageUrl: string | null = null;
    if (rawImg) {
      if (!isSafeImageUrl(rawImg, false)) {
        badRows.push({ row: sheetRowNum, reason: 'Image URL must be a valid https:// URL.', raw: name });
        continue;
      }
      imageUrl = rawImg;
    }

    const sortOrder = rawSort ? Number.parseInt(rawSort, 10) : totalDataRows;
    if (!Number.isFinite(sortOrder)) {
      badRows.push({ row: sheetRowNum, reason: 'Sort order must be an integer.', raw: name });
      continue;
    }

    const key = `${category.toLowerCase()}::${name.toLowerCase()}`;
    if (seen.has(key)) {
      badRows.push({ row: sheetRowNum, reason: 'Duplicate item name in the same category.', raw: `${category} / ${name}` });
      continue;
    }
    seen.add(key);

    valid.push({
      category,
      name,
      description,
      pricePaise: Math.round(priceNum * 100),
      isVeg,
      imageUrl,
      isAvailable,
      sortOrder,
    });
  }

  return { valid, badRows, totalDataRows };
}

export async function exportRowsToGoogleSheet(params: {
  title: string;
  sheets: Array<{ name: string; rows: unknown[][] }>;
}): Promise<{ spreadsheetUrl: string; spreadsheetId: string }> {
  const accessToken = await getGoogleAccessToken(
    'https://www.googleapis.com/auth/spreadsheets'
  );
  if (!accessToken) {
    throw new Error(
      'Google service account credentials (GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_PRIVATE_KEY) are required to create a Google Sheet.'
    );
  }

  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title: params.title.slice(0, 100) },
      sheets: params.sheets.map((s) => ({ properties: { title: s.name.slice(0, 40) } })),
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!createRes.ok) {
    throw new Error(`Failed to create spreadsheet (${createRes.status})`);
  }
  const created = (await createRes.json()) as {
    spreadsheetId: string;
    spreadsheetUrl: string;
  };

  const data = params.sheets.map((s) => ({
    range: `'${s.name.slice(0, 40)}'!A1`,
    values: s.rows.map((row) => row.map((cell) => sanitizeSpreadsheetCell(cell))),
  }));

  const updateRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${created.spreadsheetId}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data,
      }),
      signal: AbortSignal.timeout(12000),
    }
  );
  if (!updateRes.ok) {
    throw new Error(`Created sheet but failed writing rows (${updateRes.status})`);
  }

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetUrl: created.spreadsheetUrl,
  };
}

export function buildCsvDocument(rows: unknown[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const safe = sanitizeSpreadsheetCell(cell);
          return `"${safe.replace(/"/g, '""')}"`;
        })
        .join(',')
    )
    .join('\r\n');
}
