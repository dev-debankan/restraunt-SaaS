import type { CachedMenu } from '../types';

export const MENU_CACHE_TTL_SECONDS = 3600; // 1 hour expiry on every menu cache key

// Share dev fallback across Next.js route bundles and HMR when Redis is not configured.
const g = globalThis as typeof globalThis & {
  __menuCacheFallback?: Map<string, { value: string; expiresAt: number }>;
  __rateCacheFallback?: Map<string, { count: number; resetAt: number }>;
};
const devMenuFallback = (g.__menuCacheFallback ??= new Map<string, { value: string; expiresAt: number }>());
const devRateFallback = (g.__rateCacheFallback ??= new Map<string, { count: number; resetAt: number }>());

// Every key starts with restaurant_id (or "global:" for non-tenant IP buckets).
function menuKey(restaurantId: string): string {
  return `${restaurantId}:menu:v1`;
}

function rateKey(bucket: string): string {
  return bucket.includes(':') ? bucket : `global:rl:v1:${bucket}`;
}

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
  const key = menuKey(restaurantId);
  try {
    if (!isRedisConfigured()) {
      const entry = devMenuFallback.get(key);
      if (!entry || entry.expiresAt <= Date.now()) {
        devMenuFallback.delete(key);
        return null;
      }
      return JSON.parse(entry.value) as CachedMenu;
    }
    const raw = await redisCommand<string | null>(['GET', key]);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedMenu;
    // Extra safety: ensure cached payload belongs to requested restaurant_id.
    if (parsed.restaurantId !== restaurantId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function setMenuInCache(restaurantId: string, menu: CachedMenu): Promise<boolean> {
  const key = menuKey(restaurantId);
  const serialized = JSON.stringify({ ...menu, restaurantId });
  try {
    if (!isRedisConfigured()) {
      devMenuFallback.set(key, {
        value: serialized,
        expiresAt: Date.now() + MENU_CACHE_TTL_SECONDS * 1000,
      });
      return true;
    }
    await redisCommand<string>(['SET', key, serialized, 'EX', MENU_CACHE_TTL_SECONDS]);
    return true;
  } catch {
    return false;
  }
}

export async function deleteMenuCache(restaurantId: string): Promise<boolean> {
  const key = menuKey(restaurantId);
  try {
    if (!isRedisConfigured()) {
      devMenuFallback.delete(key);
      return true;
    }
    await redisCommand<number>(['DEL', key]);
    return true;
  } catch {
    return false;
  }
}

export async function getRateLimitCount(bucket: string): Promise<number> {
  const key = rateKey(bucket);
  if (!isRedisConfigured()) {
    const existing = devRateFallback.get(key);
    if (!existing || existing.resetAt <= Date.now()) return 0;
    return existing.count;
  }
  try {
    const val = await redisCommand<string | number | null>(['GET', key]);
    return val ? Number(val) : 0;
  } catch {
    return 0;
  }
}

export async function checkRateLimit(
  bucket: string,
  limit: number,
  windowSeconds: number
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const key = rateKey(bucket);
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
    // Redis blip fallback: keep core auth checks strict without halting operations.
    return { allowed: true, remaining: 1, retryAfterSeconds: 0 };
  }
}
