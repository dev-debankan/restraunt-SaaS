import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { generateOpaqueToken, sha256Hex } from '@/lib/server/crypto';
import { getCustomerSession, setTableSessionCookie } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { logAudit } from '@/lib/server/audit';
import { isValidToken } from '@/lib/validate';

export async function GET(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  const limited = await enforceRateLimit(req, 'qr_scan', 30, 60);
  if (limited) return limited;

  const { token } = await context.params;
  const origin = new URL(req.url).origin;

  if (!isValidToken(token)) {
    return NextResponse.redirect(`${origin}/order?state=invalid`, 302);
  }

  const tokenHash = sha256Hex(token);
  const admin = createAdminSupabase();
  const { data: table, error } = await (admin as any)
    .from('tables')
    .select(
      'id, restaurant_id, label, is_active, accepts_scans, qr_token_rotated_at, restaurants!inner(id, is_active)'
    )
    .eq('qr_token_hash', tokenHash)
    .single();

  if (error || !table || !table.is_active) {
    await logAudit({
      actorRole: 'customer',
      action: 'qr_scan_invalid',
      entityType: 'table',
      req,
    });
    return NextResponse.redirect(`${origin}/order?state=invalid`, 302);
  }

  if (!table.restaurants?.is_active) {
    return NextResponse.redirect(`${origin}/order?state=paused`, 302);
  }

  if (!table.accepts_scans) {
    return NextResponse.redirect(`${origin}/order?state=closed_table`, 302);
  }

  // Reuse only if this exact browser already holds a valid active/pending session cookie for this table.
  const existing = await getCustomerSession();
  if (existing.session && existing.session.tableId === table.id) {
    return NextResponse.redirect(`${origin}/order`, 302);
  }

  const rawSessionToken = generateOpaqueToken(32);
  const sessionHash = sha256Hex(rawSessionToken);
  const nowIso = new Date().toISOString();

  const { data: session, error: insertErr } = await (admin as any)
    .from('table_sessions')
    .insert({
      restaurant_id: table.restaurant_id,
      table_id: table.id,
      session_token_hash: sessionHash,
      qr_token_version: table.qr_token_rotated_at,
      status: 'pending_acceptance',
      last_active_at: nowIso,
    })
    .select('id')
    .single();

  if (insertErr || !session) {
    return NextResponse.redirect(`${origin}/order?state=error`, 302);
  }

  await logAudit({
    restaurantId: table.restaurant_id,
    actorRole: 'customer',
    action: 'table_session_opened',
    entityType: 'table_session',
    entityId: session.id,
    metadata: { tableId: table.id },
    req,
  });

  const res = NextResponse.redirect(`${origin}/order`, 302);
  setTableSessionCookie(res, rawSessionToken);
  return res;
}
