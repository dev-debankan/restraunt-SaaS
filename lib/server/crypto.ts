import crypto from 'node:crypto';

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

const DEV_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export function deriveSessionChannel(sessionId: string): string {
  const secret = process.env.SESSION_HMAC_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Missing SESSION_HMAC_SECRET in production');
    }
  }
  const activeSecret = secret || DEV_FALLBACK_SECRET;
  const digest = crypto
    .createHmac('sha256', activeSecret)
    .update(`session-channel:${sessionId}`, 'utf8')
    .digest('base64url')
    .slice(0, 32);
  return `order-status:${digest}`;
}
