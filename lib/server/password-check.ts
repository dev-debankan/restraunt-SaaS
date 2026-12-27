import crypto from 'node:crypto';

/**
 * Checks password against HaveIBeenPwned k-anonymity range API (only first 5 SHA-1 hex chars sent).
 * Fails open on network timeout so local/offline development is never blocked.
 */
export async function isBreachedPassword(password: string): Promise<boolean> {
  const sha1 = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { 'Add-Padding': 'true' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const text = await res.text();
    for (const line of text.split(/\r?\n/)) {
      const [hashSuffix, countStr] = line.split(':');
      if (hashSuffix?.trim().toUpperCase() === suffix && Number(countStr?.trim()) > 0) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}
