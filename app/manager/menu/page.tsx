import { createAdminSupabase } from '@/lib/supabase/admin';
import { getMenuFromCache, isRedisConfigured } from '@/lib/server/redis';
import { requireStaffPage } from '@/lib/server/staff-restaurant';
import { ManagerMenuClient } from '@/components/ManagerMenuClient';

export const dynamic = 'force-dynamic';

export default async function ManagerMenuPage() {
  const { staff } = await requireStaffPage(['manager']);
  const restaurantId = staff.restaurant_id!;
  const admin = createAdminSupabase();

  const [restaurantRes, itemsRes, logsRes, cachedMenu] = await Promise.all([
    (admin as any)
      .from('restaurants')
      .select('sheet_url, sheet_range, last_menu_sync_at, last_menu_sync_status, menu_version, pending_menu_approval')
      .eq('id', restaurantId)
      .single(),
    (admin as any)
      .from('menu_items')
      .select('id, category, name, description, price_paise, is_veg, image_url, is_available')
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

  return (
    <ManagerMenuClient
      initial={{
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
      }}
    />
  );
}
