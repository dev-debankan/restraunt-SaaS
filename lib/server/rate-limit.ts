import { NextResponse } from 'next/server';
import { checkRateLimit } from './redis';

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp.slice(0, 64);
  return 'unknown';
}

export async function enforceRateLimit(
  req: Request,
  scope: string,
  limit: number,
  windowSeconds: number,
  extraKey?: string
): Promise<NextResponse | null> {
  const ip = getClientIp(req);
  const bucket = extraKey ? `${scope}:${extraKey}:${ip}` : `${scope}:${ip}`;
  const result = await checkRateLimit(bucket, limit, windowSeconds);
  if (!result.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment and try again.' },
      {
        status: 429,
        headers: { 'Retry-After': String(result.retryAfterSeconds) },
      }
    );
  }
  return null;
}
