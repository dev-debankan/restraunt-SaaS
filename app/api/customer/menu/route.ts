import { NextResponse } from 'next/server';
import { requireActiveCustomerSession, touchCustomerSession } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { getMenuFromCache } from '@/lib/server/redis';
import { refreshMenuCacheFromDb } from '@/lib/server/menu-sync';

export async function GET(req: Request) {
  const limited = await enforceRateLimit(req, 'customer_menu', 60, 60);
  if (limited) return limited;

  const auth = await requireActiveCustomerSession();
  if ('response' in auth) return auth.response;
  void touchCustomerSession(auth.session.sessionId);

  // Read Redis cache first; if flushed or Redis is down, rebuild from the database and continue.
  let cached = await getMenuFromCache(auth.session.restaurantId);
  if (!cached) {
    const warmed = await refreshMenuCacheFromDb(auth.session.restaurantId);
    if (warmed) cached = await getMenuFromCache(auth.session.restaurantId);
  }
  if (!cached) {
    return NextResponse.json(
      { error: 'Menu is currently unavailable. Please ask staff to sync the menu.' },
      { status: 503 }
    );
  }

  return NextResponse.json({
    ...cached,
    gstRate: auth.session.restaurantGstRate,
    items: cached.items.filter((i) => i.isAvailable),
  });
}
