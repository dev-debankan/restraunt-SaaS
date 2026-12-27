import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { generateOpaqueToken, sha256Hex } from '@/lib/server/crypto';
import { logAudit } from '@/lib/server/audit';

export async function GET(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_tables_get', 40, 60, auth.staff.user_id);
  if (limited) return limited;

  const admin = createAdminSupabase();
  let { data, error } = await (admin as any)
    .from('tables')
    .select('id, label, qr_token_rotated_at, is_active, accepts_scans, created_at')
    .eq('restaurant_id', auth.staff.restaurant_id!)
    .is('deleted_at', null)
    .order('label', { ascending: true });

  // Safe fallback if migration 0008_table_soft_delete.sql is not yet applied.
  if (error?.code === '42703') {
    ({ data, error } = await (admin as any)
      .from('tables')
      .select('id, label, qr_token_rotated_at, is_active, accepts_scans, created_at')
      .eq('restaurant_id', auth.staff.restaurant_id!)
      .order('label', { ascending: true }));
  }

  if (error) {
    return NextResponse.json({ error: 'Could not load tables.' }, { status: 500 });
  }
  return NextResponse.json({ tables: data ?? [] });
}

export async function POST(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_tables_post', 20, 60, auth.staff.user_id);
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = new Set(['label']);
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  if (!label || label.length > 40) {
    return NextResponse.json({ error: 'Table label is required (1 to 40 characters).' }, { status: 400 });
  }

  const qrToken = generateOpaqueToken(32);
  const qrTokenHash = sha256Hex(qrToken);
  const admin = createAdminSupabase();
  const { data: table, error } = await (admin as any)
    .from('tables')
    .insert({
      restaurant_id: auth.staff.restaurant_id!,
      label,
      qr_token_hash: qrTokenHash,
      is_active: true,
      accepts_scans: true,
    })
    .select('id, label, qr_token_rotated_at, is_active, accepts_scans, created_at')
    .single();

  if (error || !table) {
    return NextResponse.json(
      { error: error?.code === '23505' ? 'A table with that label already exists.' : 'Could not create table.' },
      { status: error?.code === '23505' ? 409 : 500 }
    );
  }

  await logAudit({
    restaurantId: auth.staff.restaurant_id,
    actorUserId: auth.staff.user_id,
    actorRole: 'manager',
    action: 'table_created',
    entityType: 'table',
    entityId: table.id,
    metadata: { label },
    req,
  });

  // Raw token is returned ONCE on creation; database stores only its SHA-256 hash.
  return NextResponse.json({ table: { ...table, qr_token: qrToken } }, { status: 201 });
}
