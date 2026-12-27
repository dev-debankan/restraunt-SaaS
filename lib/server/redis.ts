import type { CachedMenu } from '../types';

const MENU_KEY_PREFIX = 'menu:v1:';
const RL_KEY_PREFIX = 'rl:v1:';

// Share dev fallback across Next.js route bundles and HMR when Redis is not configured.
const g = globalThis as typeof globalThis & {
  __menuCacheFallback?: Map<string, string>;
  __rateCacheFallback?: Map<string, { count: number; resetAt: number }>;
};
const devMenuFallback = (g.__menuCacheFallback ??= new Map<string, string>());
const devRateFallback = (g.__rateCacheFallback ??= new Map<string, { count: number; resetAt: number }>());

function getRedisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}

export function isRedisConfigured(): boolean {
  return getRedisConfig() !== null;
}

async function redisCommand<T>(command: unknown[]): Promise<T> {
  const cfg = getRedisConfig();
  if (!cfg) {
    throw new Error('Redis not configured');
  }
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
    cache: 'no-store',
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) {
    throw new Error(`Redis HTTP ${res.status}`);
  }
  const body = (await res.json()) as { result: T; error?: string };
  if (body.error) {
    throw new Error(`Redis error: ${body.error}`);
  }
  return body.result;
}

export async function getMenuFromCache(restaurantId: string): Promise<CachedMenu | null> {
  const key = `${MENU_KEY_PREFIX}${restaurantId}`;
  try {
    if (!isRedisConfigured()) {
      const raw = devMenuFallback.get(key);
      return raw ? (JSON.parse(raw) as CachedMenu) : null;
    }
    const raw = await redisCommand<string | null>(['GET', key]);
    if (!raw) return null;
    return JSON.parse(raw) as CachedMenu;
  } catch {
    return null;
  }
}

export async function setMenuInCache(restaurantId: string, menu: CachedMenu): Promise<boolean> {
  const key = `${MENU_KEY_PREFIX}${restaurantId}`;
  const serialized = JSON.stringify(menu);
  try {
    if (!isRedisConfigured()) {
      devMenuFallback.set(key, serialized);
      return true;
    }
    // Persistent key (no TTL) so last good menu stays available until the next valid sync.
    await redisCommand<string>(['SET', key, serialized]);
    return true;
  } catch {
    return false;
  }
}

export async function checkRateLimit(
  bucket: string,
  limit: number,
  windowSeconds: number
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const key = `${RL_KEY_PREFIX}${bucket}`;
  if (!isRedisConfigured()) {
    const now = Date.now();
    const existing = devRateFallback.get(key);
    if (!existing || existing.resetAt <= now) {
      devRateFallback.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSeconds: 0 };
    }
    existing.count += 1;
    const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return {
      allowed: existing.count <= limit,
      remaining: Math.max(0, limit - existing.count),
      retryAfterSeconds: existing.count <= limit ? 0 : retryAfter,
    };
  }

  try {
    const count = await redisCommand<number>(['INCR', key]);
    if (count === 1) {
      await redisCommand<number>(['EXPIRE', key, windowSeconds]);
    }
    if (count > limit) {
      const ttl = await redisCommand<number>(['TTL', key]);
      if (ttl === -1) {
        await redisCommand<number>(['EXPIRE', key, windowSeconds]);
      }
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: ttl > 0 ? ttl : windowSeconds,
      };
    }
    return { allowed: true, remaining: Math.max(0, limit - count), retryAfterSeconds: 0 };
  } catch {
    // Fail open only for brief Redis blips so staff can still operate, keeping strict auth checks intact.
    return { allowed: true, remaining: 1, retryAfterSeconds: 0 };
  }
}
