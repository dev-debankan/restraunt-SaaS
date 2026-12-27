import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { logAudit } from '@/lib/server/audit';
import { broadcastSessionUpdate } from '@/lib/server/realtime';
import { isValidUuid } from '@/lib/validate';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['kitchen', 'manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'session_reject', 30, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid session id.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  const { data: session, error } = await (admin as any)
    .from('table_sessions')
    .select('id, restaurant_id, status')
    .eq('id', id)
    .single();

  if (error || !session || session.restaurant_id !== auth.staff.restaurant_id) {
    return NextResponse.json({ error: 'Table session not found.' }, { status: 404 });
  }
  if (session.status !== 'pending_acceptance') {
    return NextResponse.json({ error: 'Only pending table requests can be rejected.' }, { status: 409 });
  }

  const nowIso = new Date().toISOString();
  const { data: rejected, error: rejErr } = await (admin as any)
    .from('table_sessions')
    .update({
      status: 'rejected',
      closed_reason: 'rejected',
      closed_by: auth.staff.user_id,
      closed_at: nowIso,
    })
    .eq('id', session.id)
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .eq('status', 'pending_acceptance')
    .select('id')
    .single();

  if (rejErr || !rejected) {
    return NextResponse.json({ error: 'Only pending table requests can be rejected.' }, { status: 409 });
  }

  await (admin as any)
    .from('orders')
    .update({
      status: 'Cancelled',
      cancel_reason: 'Table request declined by staff',
      cancelled_by: auth.staff.user_id,
      cancelled_at: nowIso,
    })
    .eq('session_id', session.id)
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .eq('status', 'Received');

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: auth.staff.role,
    action: 'table_session_rejected',
    entityType: 'table_session',
    entityId: session.id,
    req,
  });

  await broadcastSessionUpdate(session.id, 'session_update', { status: 'rejected' });
  return NextResponse.json({ ok: true });
}
