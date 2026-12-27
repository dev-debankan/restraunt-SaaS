import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const ROOT = process.cwd();
const BASE_URL = 'http://localhost:3005';

function loadEnvLocal() {
  const envPath = path.join(ROOT, '.env.local');
  if (!fs.existsSync(envPath)) return {};
  const out = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (!line || line.trimStart().startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function makeAuthCookie(url, session) {
  const ref = new URL(url).hostname.split('.')[0];
  return `sb-${ref}-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
}

test('Attack pass T1-T10 against live app and database', async (t) => {
  const env = loadEnvLocal();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
    t.skip('Missing .env.local credentials');
    return;
  }

  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const pubKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const admin = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const tag = crypto.randomBytes(4).toString('hex');
  const pw = `Atk-${tag}!99`;
  const restIds = [];
  const userIds = [];

  try {
    // Setup 2 restaurants, managerA, super_admin (no MFA aal1), tables, active & closed sessions
    const { data: rA } = await admin.from('restaurants').insert({
      name: `AtkA ${tag}`, slug: `atka-${tag}`, plan: 'monthly', is_active: true, gst_rate: 5, max_order_total_paise: 50000,
    }).select().single();
    const { data: rB } = await admin.from('restaurants').insert({
      name: `AtkB ${tag}`, slug: `atkb-${tag}`, plan: 'monthly', is_active: true, gst_rate: 5, max_order_total_paise: 50000,
    }).select().single();
    restIds.push(rA.id, rB.id);

    const mkUser = async (role, rid) => {
      const email = `atk-${role}-${tag}-${Math.random().toString(36).slice(2, 5)}@example.com`;
      const { data: u } = await admin.auth.admin.createUser({
        email, password: pw, email_confirm: true, app_metadata: { role, restaurant_id: rid },
      });
      userIds.push(u.user.id);
      await admin.from('staff_profiles').insert({
        user_id: u.user.id, restaurant_id: rid, email, full_name: role, role, is_active: true, must_change_password: false,
      });
      const c = createClient(url, pubKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: s } = await c.auth.signInWithPassword({ email, password: pw });
      return { id: u.user.id, cookie: makeAuthCookie(url, s.session) };
    };

    const mgrA = await mkUser('manager', rA.id);
    const superNoMfa = await mkUser('super_admin', null);

    const qrA = crypto.randomBytes(32).toString('base64url');
    const qrClosed = crypto.randomBytes(32).toString('base64url');
    const { data: tA } = await admin.from('tables').insert({
      restaurant_id: rA.id, label: 'T1', qr_token_hash: crypto.createHash('sha256').update(qrA).digest('hex'), is_active: true, accepts_scans: true,
    }).select().single();
    const { data: tClosed } = await admin.from('tables').insert({
      restaurant_id: rA.id, label: 'T2', qr_token_hash: crypto.createHash('sha256').update(qrClosed).digest('hex'), is_active: true, accepts_scans: false,
    }).select().single();
    const { data: tB } = await admin.from('tables').insert({
      restaurant_id: rB.id, label: 'B1', qr_token_hash: crypto.createHash('sha256').update(crypto.randomBytes(32).toString('base64url')).digest('hex'), is_active: true, accepts_scans: true,
    }).select().single();

    const { data: itemA } = await admin.from('menu_items').insert({
      restaurant_id: rA.id, category: 'Mains', name: 'AtkDish', price_paise: 10000, is_available: true,
    }).select().single();

    const custRaw = crypto.randomBytes(32).toString('base64url');
    const { data: sA } = await admin.from('table_sessions').insert({
      restaurant_id: rA.id, table_id: tA.id, session_token_hash: crypto.createHash('sha256').update(custRaw).digest('hex'), qr_token_version: tA.qr_token_rotated_at, status: 'active',
    }).select().single();
    const custCookie = `table_session=${custRaw}`;

    // T1: guess table numbers in link
    const guess = await fetch(`${BASE_URL}/t/1`, { redirect: 'manual', headers: { 'x-forwarded-for': '10.77.0.1' } });
    assert.match(guess.headers.get('location') || '', /state=invalid/);

    // T2: manager A tries to edit restaurant B's table -> 404
    const crossMgr = await fetch(`${BASE_URL}/api/manager/tables/${tB.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: BASE_URL, Cookie: mgrA.cookie },
      body: JSON.stringify({ label: 'Pwned' }),
    });
    assert.equal(crossMgr.status, 404);

    // T2: customer calls staff route -> 401
    const custStaff = await fetch(`${BASE_URL}/api/staff/board`, { headers: { Cookie: custCookie } });
    assert.equal(custStaff.status, 401);

    // T3: closed table's old QR link shows closed_table ("Ask staff to open this table")
    const closedQr = await fetch(`${BASE_URL}/t/${qrClosed}`, { redirect: 'manual', headers: { 'x-forwarded-for': '10.77.0.2' } });
    assert.match(closedQr.headers.get('location') || '', /state=closed_table/);
    assert.ok(tClosed.id);

    // T4: forged negative price & qty 9999 -> 400
    const negPrice = await fetch(`${BASE_URL}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE_URL, Cookie: custCookie, 'Idempotency-Key': `neg-${tag}` },
      body: JSON.stringify({ items: [{ id: itemA.id, quantity: 1 }], price_paise: -500 }),
    });
    assert.equal(negPrice.status, 400);

    const qty9999 = await fetch(`${BASE_URL}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE_URL, Cookie: custCookie, 'Idempotency-Key': `qty-${tag}` },
      body: JSON.stringify({ items: [{ id: itemA.id, quantity: 9999 }] }),
    });
    assert.equal(qty9999.status, 400);

    // T5: customer tries to mark payment confirmed -> 400
    const custConfirm = await fetch(`${BASE_URL}/api/customer/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE_URL, Cookie: custCookie },
      body: JSON.stringify({ method: 'qr', status: 'confirmed' }),
    });
    assert.equal(custConfirm.status, 400);

    // T8: super_admin WITHOUT 2FA (aal1) calling /api/admin/restaurants -> 403!
    const noMfa = await fetch(`${BASE_URL}/api/admin/restaurants`, {
      headers: { Cookie: superNoMfa.cookie },
    });
    assert.equal(noMfa.status, 403, 'super_admin without aal2 2FA must be blocked from /api/admin/restaurants');

    // T8: CSRF cross-origin POST -> 403
    const csrfRes = await fetch(`${BASE_URL}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example', Cookie: custCookie },
      body: JSON.stringify({ items: [{ id: itemA.id, quantity: 1 }] }),
    });
    assert.equal(csrfRes.status, 403);

    // T9: duplicate order sent twice simultaneously -> same single order
    const idem = `atkdup-${tag}`;
    const [d1, d2] = await Promise.all([
      fetch(`${BASE_URL}/api/customer/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: BASE_URL, Cookie: custCookie, 'Idempotency-Key': idem },
        body: JSON.stringify({ items: [{ id: itemA.id, quantity: 1 }] }),
      }),
      fetch(`${BASE_URL}/api/customer/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: BASE_URL, Cookie: custCookie, 'Idempotency-Key': idem },
        body: JSON.stringify({ items: [{ id: itemA.id, quantity: 1 }] }),
      }),
    ]);
    assert.ok([200, 201].includes(d1.status) && [200, 201].includes(d2.status));
    assert.equal((await d1.json()).order.id, (await d2.json()).order.id);

    // T10: audit_logs cannot be deleted or updated (append-only trigger)
    const { data: logRow } = await admin.from('audit_logs').select('id').eq('restaurant_id', rA.id).limit(1).maybeSingle();
    if (logRow) {
      const delLog = await admin.from('audit_logs').delete().eq('id', logRow.id);
      assert.ok(delLog.error, 'audit_logs delete must fail');
      const updLog = await admin.from('audit_logs').update({ action: 'tampered' }).eq('id', logRow.id);
      assert.ok(updLog.error, 'audit_logs update must fail');
    }

    assert.ok(sA.id);
  } finally {
    for (const rid of restIds) {
      await admin.from('order_items').delete().eq('restaurant_id', rid);
      await admin.from('payments').delete().eq('restaurant_id', rid);
      await admin.from('orders').delete().eq('restaurant_id', rid);
      await admin.from('table_sessions').delete().eq('restaurant_id', rid);
      await admin.from('tables').delete().eq('restaurant_id', rid);
      await admin.from('menu_items').delete().eq('restaurant_id', rid);
      await admin.from('restaurants').delete().eq('id', rid);
    }
    for (const uid of userIds) await admin.auth.admin.deleteUser(uid);
  }
});
