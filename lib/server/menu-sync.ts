import { createAdminSupabase } from '../supabase/admin';
import type { BadMenuRow, CachedMenu, MenuSyncStatus } from '../types';
import { setMenuInCache } from './redis';
import { fetchSheetRows, validateMenuSheetRows } from './sheets';
import { logAudit } from './audit';

export interface SyncMenuResult {
  status: MenuSyncStatus;
  totalRows: number;
  syncedRows: number;
  badRows: BadMenuRow[];
  errorMessage: string | null;
  menuVersion: number;
  cacheUpdated: boolean;
}

export async function syncRestaurantMenu(params: {
  restaurantId: string;
  triggeredBy: string | null;
  actorRole: 'super_admin' | 'manager' | 'system';
  req?: Request;
}): Promise<SyncMenuResult> {
  const admin = createAdminSupabase();
  const { data: restaurant, error: restErr } = await (admin as any)
    .from('restaurants')
    .select('id, name, sheet_url, sheet_range, gst_rate, menu_version')
    .eq('id', params.restaurantId)
    .single();

  if (restErr || !restaurant) {
    throw new Error('Restaurant not found.');
  }

  if (!restaurant.sheet_url) {
    const msg = 'No Google Sheet URL configured for this restaurant.';
    await (admin as any).from('menu_sync_logs').insert({
      restaurant_id: restaurant.id,
      triggered_by: params.triggeredBy,
      status: 'failed',
      total_rows: 0,
      synced_rows: 0,
      bad_rows: [],
      error_message: msg,
    });
    return {
      status: 'failed',
      totalRows: 0,
      syncedRows: 0,
      badRows: [],
      errorMessage: msg,
      menuVersion: restaurant.menu_version,
      cacheUpdated: false,
    };
  }

  let rows: string[][];
  try {
    rows = await fetchSheetRows(restaurant.sheet_url, restaurant.sheet_range || 'Sheet1!A:H');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to fetch Google Sheet.';
    await (admin as any).from('menu_sync_logs').insert({
      restaurant_id: restaurant.id,
      triggered_by: params.triggeredBy,
      status: 'failed',
      total_rows: 0,
      synced_rows: 0,
      bad_rows: [],
      error_message: msg,
    });
    await (admin as any)
      .from('restaurants')
      .update({ last_menu_sync_status: 'failed', last_menu_sync_at: new Date().toISOString() })
      .eq('id', restaurant.id);
    await logAudit({
      restaurantId: restaurant.id,
      actorUserId: params.triggeredBy,
      actorRole: params.actorRole,
      action: 'menu_sync_failed',
      entityType: 'menu',
      entityId: restaurant.id,
      metadata: { reason: msg },
      req: params.req,
    });
    return {
      status: 'failed',
      totalRows: 0,
      syncedRows: 0,
      badRows: [],
      errorMessage: `${msg} Last good menu was kept.`,
      menuVersion: restaurant.menu_version,
      cacheUpdated: false,
    };
  }

  const { valid, badRows, totalDataRows } = validateMenuSheetRows(rows);
  if (valid.length === 0) {
    const msg = 'No valid menu rows found in sheet. Last good menu was kept.';
    await (admin as any).from('menu_sync_logs').insert({
      restaurant_id: restaurant.id,
      triggered_by: params.triggeredBy,
      status: 'failed',
      total_rows: totalDataRows,
      synced_rows: 0,
      bad_rows: badRows,
      error_message: msg,
    });
    await (admin as any)
      .from('restaurants')
      .update({ last_menu_sync_status: 'failed', last_menu_sync_at: new Date().toISOString() })
      .eq('id', restaurant.id);
    return {
      status: 'failed',
      totalRows: totalDataRows,
      syncedRows: 0,
      badRows,
      errorMessage: msg,
      menuVersion: restaurant.menu_version,
      cacheUpdated: false,
    };
  }

  const nextVersion = Number(restaurant.menu_version ?? 0) + 1;
  const nowIso = new Date().toISOString();

  // Upsert valid items first, then remove items no longer in the new version.
  const payload = valid.map((item) => ({
    restaurant_id: restaurant.id,
    category: item.category,
    name: item.name,
    description: item.description,
    price_paise: item.pricePaise,
    is_veg: item.isVeg,
    image_url: item.imageUrl,
    is_available: item.isAvailable,
    sort_order: item.sortOrder,
    menu_version: nextVersion,
  }));

  const { data: upserted, error: upsertErr } = await (admin as any)
    .from('menu_items')
    .upsert(payload, { onConflict: 'restaurant_id,category,name' })
    .select('id, category, name, description, price_paise, is_veg, image_url, is_available, sort_order');

  if (upsertErr || !upserted) {
    const msg = 'Database write failed while saving menu. Last good menu was kept.';
    await (admin as any).from('menu_sync_logs').insert({
      restaurant_id: restaurant.id,
      triggered_by: params.triggeredBy,
      status: 'failed',
      total_rows: totalDataRows,
      synced_rows: 0,
      bad_rows: badRows,
      error_message: msg,
    });
    return {
      status: 'failed',
      totalRows: totalDataRows,
      syncedRows: 0,
      badRows,
      errorMessage: msg,
      menuVersion: restaurant.menu_version,
      cacheUpdated: false,
    };
  }

  // Delete stale items from older versions for this restaurant
  await (admin as any)
    .from('menu_items')
    .delete()
    .eq('restaurant_id', restaurant.id)
    .neq('menu_version', nextVersion);

  const cached: CachedMenu = {
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    gstRate: Number(restaurant.gst_rate),
    version: nextVersion,
    syncedAt: nowIso,
    items: (upserted as any[])
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .map((item) => ({
        id: item.id,
        category: item.category,
        name: item.name,
        description: item.description,
        pricePaise: item.price_paise,
        isVeg: item.is_veg,
        imageUrl: item.image_url,
        isAvailable: item.is_available,
        sortOrder: item.sort_order,
      })),
  };

  const cacheUpdated = await setMenuInCache(restaurant.id, cached);
  const status: MenuSyncStatus = badRows.length > 0 ? 'partial' : 'ok';

  await (admin as any)
    .from('restaurants')
    .update({
      menu_version: nextVersion,
      last_menu_sync_at: nowIso,
      last_menu_sync_status: status,
    })
    .eq('id', restaurant.id);

  await (admin as any).from('menu_sync_logs').insert({
    restaurant_id: restaurant.id,
    triggered_by: params.triggeredBy,
    status,
    total_rows: totalDataRows,
    synced_rows: valid.length,
    bad_rows: badRows,
    error_message: cacheUpdated ? null : 'Menu saved to database, but Redis cache write failed.',
  });

  await logAudit({
    restaurantId: restaurant.id,
    actorUserId: params.triggeredBy,
    actorRole: params.actorRole,
    action: 'menu_synced',
    entityType: 'menu',
    entityId: restaurant.id,
    metadata: { version: nextVersion, syncedRows: valid.length, badRowCount: badRows.length, cacheUpdated },
    req: params.req,
  });

  return {
    status,
    totalRows: totalDataRows,
    syncedRows: valid.length,
    badRows,
    errorMessage: cacheUpdated ? null : 'Saved to database, but Redis cache update failed.',
    menuVersion: nextVersion,
    cacheUpdated,
  };
}

export async function refreshMenuCacheFromDb(restaurantId: string): Promise<boolean> {
  const admin = createAdminSupabase();
  const { data: restaurant } = await (admin as any)
    .from('restaurants')
    .select('id, name, gst_rate, menu_version, last_menu_sync_at')
    .eq('id', restaurantId)
    .single();
  if (!restaurant) return false;

  const { data: items } = await (admin as any)
    .from('menu_items')
    .select('id, category, name, description, price_paise, is_veg, image_url, is_available, sort_order')
    .eq('restaurant_id', restaurantId)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (!items || items.length === 0) return false;

  return setMenuInCache(restaurantId, {
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    gstRate: Number(restaurant.gst_rate),
    version: Number(restaurant.menu_version || 1),
    syncedAt: restaurant.last_menu_sync_at || new Date().toISOString(),
    items: (items as any[]).map((item) => ({
      id: item.id,
      category: item.category,
      name: item.name,
      description: item.description,
      pricePaise: item.price_paise,
      isVeg: item.is_veg,
      imageUrl: item.image_url,
      isAvailable: item.is_available,
      sortOrder: item.sort_order,
    })),
  });
}
