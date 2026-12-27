import { createAdminSupabase } from '../supabase/admin';
import type { BadMenuRow, CachedMenu, MenuSyncStatus } from '../types';
import { setMenuInCache } from './redis';
import { fetchSheetRows, validateMenuSheetRows, type ParsedMenuRow } from './sheets';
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

async function publishValidatedMenu(params: {
  restaurantId: string;
  restaurantName: string;
  gstRate: number;
  currentVersion: number;
  valid: ParsedMenuRow[];
  badRows: BadMenuRow[];
  totalDataRows: number;
  triggeredBy: string | null;
  actorRole: 'super_admin' | 'manager' | 'system';
  req?: Request;
}): Promise<SyncMenuResult> {
  const admin = createAdminSupabase();
  const nextVersion = Number(params.currentVersion ?? 0) + 1;
  const nowIso = new Date().toISOString();

  const payload = params.valid.map((item) => ({
    restaurant_id: params.restaurantId,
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
      restaurant_id: params.restaurantId,
      triggered_by: params.triggeredBy,
      status: 'failed',
      total_rows: params.totalDataRows,
      synced_rows: 0,
      bad_rows: params.badRows,
      error_message: msg,
    });
    return {
      status: 'failed',
      totalRows: params.totalDataRows,
      syncedRows: 0,
      badRows: params.badRows,
      errorMessage: msg,
      menuVersion: params.currentVersion,
      cacheUpdated: false,
    };
  }

  await (admin as any)
    .from('menu_items')
    .delete()
    .eq('restaurant_id', params.restaurantId)
    .neq('menu_version', nextVersion);

  const cached: CachedMenu = {
    restaurantId: params.restaurantId,
    restaurantName: params.restaurantName,
    gstRate: params.gstRate,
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

  const cacheUpdated = await setMenuInCache(params.restaurantId, cached);
  const status: MenuSyncStatus = params.badRows.length > 0 ? 'partial' : 'ok';

  await (admin as any)
    .from('restaurants')
    .update({
      menu_version: nextVersion,
      last_menu_sync_at: nowIso,
      last_menu_sync_status: status,
      pending_menu_approval: null,
    })
    .eq('id', params.restaurantId);

  await (admin as any).from('menu_sync_logs').insert({
    restaurant_id: params.restaurantId,
    triggered_by: params.triggeredBy,
    status,
    total_rows: params.totalDataRows,
    synced_rows: params.valid.length,
    bad_rows: params.badRows,
    error_message: cacheUpdated ? null : 'Menu saved to database, but Redis cache write failed.',
  });

  await logAudit({
    restaurantId: params.restaurantId,
    actorUserId: params.triggeredBy,
    actorRole: params.actorRole,
    action: 'menu_synced',
    entityType: 'menu',
    entityId: params.restaurantId,
    metadata: { version: nextVersion, syncedRows: params.valid.length, badRowCount: params.badRows.length, cacheUpdated },
    req: params.req,
  });

  return {
    status,
    totalRows: params.totalDataRows,
    syncedRows: params.valid.length,
    badRows: params.badRows,
    errorMessage: cacheUpdated ? null : 'Saved to database, but Redis cache update failed.',
    menuVersion: nextVersion,
    cacheUpdated,
  };
}

export async function syncRestaurantMenu(params: {
  restaurantId: string;
  triggeredBy: string | null;
  actorRole: 'super_admin' | 'manager' | 'system';
  req?: Request;
}): Promise<SyncMenuResult> {
  const admin = createAdminSupabase();
  const [{ data: restaurant, error: restErr }, { count: existingCount }] = await Promise.all([
    (admin as any)
      .from('restaurants')
      .select('id, name, sheet_url, sheet_range, gst_rate, menu_version')
      .eq('id', params.restaurantId)
      .single(),
    (admin as any)
      .from('menu_items')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', params.restaurantId),
  ]);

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

  // Half-menu safety hold: if the new menu has fewer than half the items of the old one,
  // hold it in pending_menu_approval until the manager explicitly approves.
  const prevCount = existingCount ?? 0;
  if (prevCount > 0 && valid.length < prevCount / 2) {
    const msg = `Held for approval: sheet has ${valid.length} valid items, less than half of current ${prevCount}. Last good menu kept live.`;
    await (admin as any)
      .from('restaurants')
      .update({
        last_menu_sync_status: 'held',
        last_menu_sync_at: new Date().toISOString(),
        pending_menu_approval: {
          valid,
          badRows,
          totalDataRows,
          previousCount: prevCount,
          capturedAt: new Date().toISOString(),
        },
      })
      .eq('id', restaurant.id);
    await (admin as any).from('menu_sync_logs').insert({
      restaurant_id: restaurant.id,
      triggered_by: params.triggeredBy,
      status: 'held',
      total_rows: totalDataRows,
      synced_rows: 0,
      bad_rows: badRows,
      error_message: msg,
    });
    await logAudit({
      restaurantId: restaurant.id,
      actorUserId: params.triggeredBy,
      actorRole: params.actorRole,
      action: 'menu_sync_held',
      entityType: 'menu',
      entityId: restaurant.id,
      metadata: { previousCount: prevCount, newCount: valid.length },
      req: params.req,
    });
    return {
      status: 'held',
      totalRows: totalDataRows,
      syncedRows: 0,
      badRows,
      errorMessage: msg,
      menuVersion: restaurant.menu_version,
      cacheUpdated: false,
    };
  }

  return publishValidatedMenu({
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    gstRate: Number(restaurant.gst_rate),
    currentVersion: Number(restaurant.menu_version ?? 0),
    valid,
    badRows,
    totalDataRows,
    triggeredBy: params.triggeredBy,
    actorRole: params.actorRole,
    req: params.req,
  });
}

export async function approveHeldMenu(params: {
  restaurantId: string;
  triggeredBy: string;
  actorRole: 'super_admin' | 'manager';
  req?: Request;
}): Promise<SyncMenuResult> {
  const admin = createAdminSupabase();
  const { data: restaurant } = await (admin as any)
    .from('restaurants')
    .select('id, name, gst_rate, menu_version, pending_menu_approval')
    .eq('id', params.restaurantId)
    .single();

  const held = restaurant?.pending_menu_approval as {
    valid?: ParsedMenuRow[];
    badRows?: BadMenuRow[];
    totalDataRows?: number;
  } | null;

  if (!restaurant || !held || !Array.isArray(held.valid) || held.valid.length === 0) {
    throw new Error('No held menu waiting for approval.');
  }

  return publishValidatedMenu({
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    gstRate: Number(restaurant.gst_rate),
    currentVersion: Number(restaurant.menu_version ?? 0),
    valid: held.valid,
    badRows: held.badRows ?? [],
    totalDataRows: held.totalDataRows ?? held.valid.length,
    triggeredBy: params.triggeredBy,
    actorRole: params.actorRole,
    req: params.req,
  });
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
