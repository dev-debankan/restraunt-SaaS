import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { generateOpaqueToken, sha256Hex } from '@/lib/server/crypto';
import { isValidUuid } from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_tables_patch', 30, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid table id.' }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = new Set(['label', 'is_active', 'accepts_scans', 'rotate']);
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  const patch: Record<string, unknown> = {};
  if (body.label !== undefined) {
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    if (!label || label.length > 40) {
      return NextResponse.json({ error: 'Label must be 1 to 40 characters.' }, { status: 400 });
    }
    patch.label = label;
  }
  if (typeof body.is_active === 'boolean') {
    patch.is_active = body.is_active;
  }
  if (typeof body.accepts_scans === 'boolean') {
    patch.accepts_scans = body.accepts_scans;
  }

  let newRawToken: string | null = null;
  if (body.rotate === true) {
    newRawToken = generateOpaqueToken(32);
    patch.qr_token_hash = sha256Hex(newRawToken);
    patch.qr_token_rotated_at = new Date().toISOString();
    patch.accepts_scans = true;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  let { data: table, error } = await (admin as any)
    .from('tables')
    .update(patch)
    .eq('id', id)
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .is('deleted_at', null)
    .select('id, label, qr_token_rotated_at, is_active, accepts_scans')
    .single();

  if (error?.code === '42703') {
    ({ data: table, error } = await (admin as any)
      .from('tables')
      .update(patch)
      .eq('id', id)
      .eq('restaurant_id', auth.staff.restaurant_id!)
      .select('id, label, qr_token_rotated_at, is_active, accepts_scans')
      .single());
  }

  if (error || !table) {
    return NextResponse.json({ error: 'Table not found or update failed.' }, { status: 404 });
  }

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: 'manager',
    action: body.rotate === true ? 'table_qr_rotated' : 'table_updated',
    entityType: 'table',
    entityId: table.id,
    metadata: { rotated: body.rotate === true, is_active: table.is_active, accepts_scans: table.accepts_scans },
    req,
  });

  return NextResponse.json({
    table: newRawToken ? { ...table, qr_token: newRawToken } : table,
  });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_tables_delete', 20, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid table id.' }, { status: 400 });
  }

  const admin = createAdminSupabase();
  const { data: table, error: fetchErr } = await (admin as any)
    .from('tables')
    .select('id, label')
    .eq('id', id)
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .single();

  if (fetchErr || !table) {
    return NextResponse.json({ error: 'Table not found.' }, { status: 404 });
  }

  // Prevent removing tables referenced by historical orders or payments (ON DELETE RESTRICT).
  const [ordersRes, paymentsRes] = await Promise.all([
    (admin as any)
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', auth.staff.restaurant_id!)
      .eq('table_id', id),
    (admin as any)
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', auth.staff.restaurant_id!)
      .eq('table_id', id),
  ]);

  if ((ordersRes.count ?? 0) > 0 || (paymentsRes.count ?? 0) > 0) {
    // Soft-delete tables with past orders/payments so sales history and FKs stay intact.
    const nowIso = new Date().toISOString();
    const { error: archiveErr } = await (admin as any)
      .from('tables')
      .update({ is_active: false, accepts_scans: false, deleted_at: nowIso })
      .eq('id', id)
      .eq('restaurant_id', auth.staff.restaurant_id!);

    if (archiveErr?.code === '42703') {
      return NextResponse.json(
        {
          error:
            'Run migration 0008_table_soft_delete.sql in Supabase SQL Editor to remove tables with past orders.',
        },
        { status: 503 }
      );
    }
    if (archiveErr) {
      return NextResponse.json({ error: 'Could not remove table.' }, { status: 500 });
    }

    await (admin as any)
      .from('table_sessions')
      .update({ status: 'closed', closed_by: auth.staff.user_id, closed_at: nowIso })
      .eq('restaurant_id', auth.staff.restaurant_id!)
      .eq('table_id', id)
      .in('status', ['pending_acceptance', 'active']);

    await logAudit({
      restaurantId: auth.staff.restaurant_id,
      actorUserId: auth.staff.user_id,
      actorRole: 'manager',
      action: 'table_archived',
      entityType: 'table',
      entityId: id,
      metadata: { label: table.label, archivedWithHistory: true },
      req,
    });

    return NextResponse.json({ deletedId: id, archived: true });
  }

  const { error: delErr } = await (admin as any)
    .from('tables')
    .delete()
    .eq('id', id)
    .eq('restaurant_id', auth.staff.restaurant_id!);

  if (delErr) {
    return NextResponse.json(
      {
        error:
          delErr.code === '23503'
            ? 'This table has past orders or payments and cannot be removed. Disable it instead.'
            : 'Could not remove table.',
      },
      { status: delErr.code === '23503' ? 409 : 500 }
    );
  }

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: 'manager',
    action: 'table_deleted',
    entityType: 'table',
    entityId: id,
    metadata: { label: table.label },
    req,
  });

  return NextResponse.json({ deletedId: id });
}
