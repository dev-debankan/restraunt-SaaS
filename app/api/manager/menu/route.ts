import { after, NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { getMenuFromCache, isRedisConfigured } from '@/lib/server/redis';
import {
  approveHeldMenu,
  refreshMenuCacheFromDb,
  syncRestaurantMenu,
} from '@/lib/server/menu-sync';

const ALLOWED_ACTIONS = new Set(['sync', 'warm_cache', 'approve_held', 'discard_held']);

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
      .select('sheet_url, sheet_range, last_menu_sync_at, last_menu_sync_status, menu_version, pending_menu_approval')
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

  const restaurantId = auth.staff.restaurant_id!;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = new Set(['action']);
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }
  const action = typeof body.action === 'string' ? body.action : 'sync';
  if (!ALLOWED_ACTIONS.has(action)) {
    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
  }

  if (action === 'warm_cache') {
    const ok = await refreshMenuCacheFromDb(restaurantId);
    if (!ok) {
      return NextResponse.json(
        { error: 'No menu items in database to cache yet. Sync from your Google Sheet first.' },
        { status: 400 }
      );
    }
    return NextResponse.json({ ok: true, message: 'Menu cache refreshed from last good menu.' });
  }

  if (action === 'approve_held') {
    try {
      const result = await approveHeldMenu({
        restaurantId,
        triggeredBy: auth.staff.user_id,
        actorRole: 'manager',
        req,
      });
      return NextResponse.json(result);
    } catch {
      return NextResponse.json({ error: 'No held menu waiting for approval.' }, { status: 400 });
    }
  }

  if (action === 'discard_held') {
    const admin = createAdminSupabase();
    await (admin as any)
      .from('restaurants')
      .update({ pending_menu_approval: null })
      .eq('id', restaurantId);
    return NextResponse.json({ ok: true, message: 'Held menu discarded. Last good menu remains live.' });
  }

  // Spec: sheet sync once per minute per restaurant, running in the background.
  const limited = await enforceRateLimit(req, 'menu_sync', 1, 60, restaurantId);
  if (limited) return limited;

  after(() =>
    syncRestaurantMenu({
      restaurantId,
      triggeredBy: auth.staff.user_id,
      actorRole: 'manager',
      req,
    }).catch(() => {
      // Errors are recorded in menu_sync_logs by syncRestaurantMenu.
    })
  );

  return NextResponse.json(
    { queued: true, message: 'Menu sync started in the background. Refresh in a few seconds.' },
    { status: 202 }
  );
}
