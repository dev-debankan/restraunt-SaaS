import { createAdminSupabase } from '../supabase/admin';
import { getClientIp } from './rate-limit';

export async function logAudit(params: {
  restaurantId?: string | null;
  actorUserId?: string | null;
  actorRole: 'super_admin' | 'manager' | 'kitchen' | 'customer' | 'system';
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  req?: Request;
}): Promise<void> {
  try {
    const admin = createAdminSupabase();
    await (admin as any).from('audit_logs').insert({
      restaurant_id: params.restaurantId ?? null,
      actor_user_id: params.actorUserId ?? null,
      actor_role: params.actorRole,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId ?? null,
      metadata: params.metadata ?? {},
      ip_address: params.req ? getClientIp(params.req) : null,
    });
  } catch {
    // Audit write failures should not crash critical read/response paths.
  }
}
