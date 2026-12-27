import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { getMenuFromCache, isRedisConfigured } from '@/lib/server/redis';
import { refreshMenuCacheFromDb, syncRestaurantMenu } from '@/lib/server/menu-sync';

export async function GET(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_menu_get', 40, 60, auth.staff.user_id);
  if (limited) return limited;

  const restaurantId = auth.staff.restaurant_id!;
  const admin = createAdminSupabase();

  const [restaurantRes, itemsRes, logsRes, cachedMenu] = await Promise.all([
    (admin as any)
      .from('restaurants')
      .select('sheet_url, sheet_range, last_menu_sync_at, last_menu_sync_status, menu_version')
      .eq('id', restaurantId)
      .single(),
    (admin as any)
      .from('menu_items')
      .select('id, category, name, description, price_paise, is_veg, image_url, is_available, sort_order')
      .eq('restaurant_id', restaurantId)
      .order('category', { ascending: true })
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true }),
    (admin as any)
      .from('menu_sync_logs')
      .select('id, status, total_rows, synced_rows, bad_rows, error_message, created_at')
      .eq('restaurant_id', restaurantId)
      .order('created_at', { ascending: false })
      .limit(10),
    getMenuFromCache(restaurantId),
  ]);

  return NextResponse.json({
    restaurant: restaurantRes.data ?? null,
    items: itemsRes.data ?? [],
    logs: logsRes.data ?? [],
    cache: {
      configured: isRedisConfigured(),
      warm: cachedMenu !== null,
      version: cachedMenu?.version ?? null,
      itemCount: cachedMenu?.items.length ?? 0,
      syncedAt: cachedMenu?.syncedAt ?? null,
    },
  });
}

export async function POST(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_menu_sync', 6, 60, auth.staff.user_id);
  if (limited) return limited;

  const restaurantId = auth.staff.restaurant_id!;
  const body = (await req.json().catch(() => ({}))) as { action?: string };

  if (body.action === 'warm_cache') {
    const ok = await refreshMenuCacheFromDb(restaurantId);
    if (!ok) {
      return NextResponse.json(
        { error: 'No menu items in database to cache yet. Sync from your Google Sheet first.' },
        { status: 400 }
      );
    }
    return NextResponse.json({ ok: true, message: 'Menu cache refreshed from last good menu.' });
  }

  try {
    const result = await syncRestaurantMenu({
      restaurantId,
      triggeredBy: auth.staff.user_id,
      actorRole: 'manager',
      req,
    });
    return NextResponse.json(result, { status: result.status === 'failed' ? 422 : 200 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Menu sync failed.' },
      { status: 500 }
    );
  }
}
