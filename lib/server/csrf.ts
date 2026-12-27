const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function getAllowedOrigins(requestOrigin: string, hostHeader: string | null): Set<string> {
  const allowed = new Set<string>([requestOrigin]);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, '');
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // Ignore malformed env URL.
    }
  }
  if (hostHeader && /^[a-zA-Z0-9.:-]+$/.test(hostHeader)) {
    allowed.add(`https://${hostHeader}`);
    if (hostHeader.startsWith('localhost') || hostHeader.startsWith('127.0.0.1')) {
      allowed.add(`http://${hostHeader}`);
    }
  }
  return allowed;
}

export function checkCsrf(req: Request): { ok: boolean; reason?: string } {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    return { ok: true };
  }

  const secFetchSite = req.headers.get('sec-fetch-site')?.toLowerCase();
  if (secFetchSite === 'cross-site') {
    return { ok: false, reason: 'Cross-site request blocked.' };
  }

  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const requestOrigin = new URL(req.url).origin;
  const allowed = getAllowedOrigins(requestOrigin, host);

  if (origin) {
    if (!allowed.has(origin)) {
      return { ok: false, reason: 'Invalid request origin.' };
    }
    return { ok: true };
  }

  const referer = req.headers.get('referer');
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!allowed.has(refOrigin)) {
        return { ok: false, reason: 'Invalid request referer.' };
      }
    } catch {
      return { ok: false, reason: 'Invalid request referer.' };
    }
  }

  return { ok: true };
}
