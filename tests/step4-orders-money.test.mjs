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

test('Static T4/T5/T9: migration adds idempotency_key, max_order_total_paise, qty 1-20', () => {
  const migrationsDir = path.join(ROOT, 'supabase', 'migrations');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const sql = files.map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8')).join('\n');

  assert.match(sql, /idempotency_key/i, 'orders must have idempotency_key column');
  assert.match(sql, /orders_session_idempotency_idx/i, 'unique index on (session_id, idempotency_key)');
  assert.match(sql, /max_order_total_paise/i, 'restaurants must have manager max_order_total_paise cap');
  assert.match(sql, /quantity\s*<=\s*20/i, 'order_items quantity DB constraint must cap at 20');
});

test('Static T4/T5/T9: order route enforces DB pricing, 10/min rate limit, qty 1-20, 30 items, 10 open orders, idempotency, strict keys', () => {
  const ordSrc = fs.readFileSync(path.join(ROOT, 'app/api/customer/orders/route.ts'), 'utf8');
  assert.match(ordSrc, /enforceRateLimit\(\s*req,\s*'customer_order',\s*10,\s*60/, 'order rate limit must be 10/min per session');
  assert.match(ordSrc, /\.from\(\s*'menu_items'\s*\)/, 'order pricing must read menu_items from DB');
  assert.match(ordSrc, /MAX_QTY_PER_ITEM\s*=\s*20|q\s*>\s*20/, 'per-item quantity max must be 20');
  assert.match(ordSrc, /MAX_ITEMS_PER_ORDER\s*=\s*30|totalQty\s*>\s*30/, 'order items max must be 30');
  assert.match(ordSrc, /max_order_total_paise/, 'must enforce manager order total cap');
  assert.match(ordSrc, /idempotency/i, 'must enforce idempotency key');
  assert.match(ordSrc, /allowedKeys|unknown\s+field/i, 'must reject unknown body fields');

  const paySrc = fs.readFileSync(path.join(ROOT, 'app/api/manager/payments/[id]/route.ts'), 'utf8');
  assert.match(paySrc, /alreadyConfirmed/, 'confirming payment twice must do nothing cleanly');
  assert.match(paySrc, /allowedKeys|unknown\s+field/i, 'payment update must reject unknown fields');

  const custPaySrc = fs.readFileSync(path.join(ROOT, 'app/api/customer/payments/route.ts'), 'utf8');
  assert.match(custPaySrc, /allowedKeys|unknown\s+field/i, 'customer payment must reject unknown fields');
  assert.match(custPaySrc, /23505/, 'customer payment must handle simultaneous unique conflict cleanly');

  const statusSrc = fs.readFileSync(path.join(ROOT, 'app/api/staff/orders/[id]/status/route.ts'), 'utf8');
  assert.match(statusSrc, /allowedKeys|unknown\s+field/i, 'order status must reject unknown fields');
});

test('Static T4: manager settings supports max_order_total_paise and rejects unknown fields', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app/api/manager/settings/route.ts'), 'utf8');
  assert.match(src, /max_order_total_paise/);
  assert.match(src, /allowedKeys|unknown\s+field/i);
});

test('Live T4/T5/T9: forged prices, qty limits, idempotent double-tap, concurrent status/payment confirm', async (t) => {
  const env = loadEnvLocal();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
    t.skip('Missing .env.local Supabase credentials');
    return;
  }
  let serverUp = false;
  try {
    serverUp = (await fetch(`${BASE_URL}/`)).ok;
  } catch {
    serverUp = false;
  }
  if (!serverUp) {
    t.skip('Dev server not running on http://localhost:3005');
    return;
  }

  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const pubKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const admin = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const tag = crypto.randomBytes(4).toString('hex');
  const password = `Step4-${tag}!`;
  let restId = null;
  let mgrId = null;

  const ref = new URL(url).hostname.split('.')[0];
  const makeCookie = (session) => `sb-${ref}-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;

  try {
    // Check if migration 0004 is applied on live DB first
    const probe = await admin.from('orders').select('idempotency_key').limit(1);
    if (probe.error && /idempotency_key/.test(probe.error.message)) {
      t.skip('Apply 0004_step4_orders_money.sql to live DB to run live T4/T5/T9 test');
      return;
    }

    const { data: rest } = await admin
      .from('restaurants')
      .insert({
        name: `T4 Test ${tag}`,
        slug: `t4-${tag}`,
        plan: 'monthly',
        is_active: true,
        gst_rate: 5,
        max_order_total_paise: 100000,
      })
      .select()
      .single();
    restId = rest.id;

    const email = `t4-mgr-${tag}@example.com`;
    const { data: u } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { role: 'manager', restaurant_id: restId },
    });
    mgrId = u.user.id;
    await admin.from('staff_profiles').insert({
      user_id: mgrId,
      restaurant_id: restId,
      email,
      full_name: 'T4 Manager',
      role: 'manager',
      is_active: true,
      must_change_password: false,
    });

    const client = createClient(url, pubKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: signed } = await client.auth.signInWithPassword({ email, password });
    const mgrCookie = makeCookie(signed.session);

    const rawQr = crypto.randomBytes(32).toString('base64url');
    const { data: tbl } = await admin
      .from('tables')
      .insert({
        restaurant_id: restId,
        label: 'T1',
        qr_token_hash: crypto.createHash('sha256').update(rawQr).digest('hex'),
        is_active: true,
        accepts_scans: true,
      })
      .select()
      .single();

    const rawCust = crypto.randomBytes(32).toString('base64url');
    const { data: sess } = await admin
      .from('table_sessions')
      .insert({
        restaurant_id: restId,
        table_id: tbl.id,
        session_token_hash: crypto.createHash('sha256').update(rawCust).digest('hex'),
        qr_token_version: tbl.qr_token_rotated_at,
        status: 'active',
      })
      .select()
      .single();
    const custCookie = `table_session=${rawCust}`;

    const { data: item } = await admin
      .from('menu_items')
      .insert({ restaurant_id: restId, category: 'Mains', name: 'Curry', price_paise: 10000, is_available: true })
      .select()
      .single();

    // T4: unknown/forged price/total/status fields rejected (400)
    const forged = await fetch(`${BASE_URL}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: custCookie, 'Idempotency-Key': `forged-${tag}` },
      body: JSON.stringify({ items: [{ id: item.id, quantity: 1 }], price_paise: 1, total_paise: 1 }),
    });
    assert.equal(forged.status, 400);

    // T4: qty 9999 rejected (400)
    const hugeQty = await fetch(`${BASE_URL}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: custCookie, 'Idempotency-Key': `qty-${tag}` },
      body: JSON.stringify({ items: [{ id: item.id, quantity: 9999 }] }),
    });
    assert.equal(hugeQty.status, 400);

    // T4: exceeds manager max_order_total_paise (100000 paise = ₹1000) -> 400
    const overCap = await fetch(`${BASE_URL}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: custCookie, 'Idempotency-Key': `cap-${tag}` },
      body: JSON.stringify({ items: [{ id: item.id, quantity: 15 }] }),
    });
    assert.equal(overCap.status, 400);

    // T9: double-tap with same Idempotency-Key sent simultaneously creates EXACTLY 1 order
    const idemKey = `doubletap-${tag}`;
    const [o1, o2] = await Promise.all([
      fetch(`${BASE_URL}/api/customer/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: custCookie, 'Idempotency-Key': idemKey },
        body: JSON.stringify({ items: [{ id: item.id, quantity: 1 }] }),
      }),
      fetch(`${BASE_URL}/api/customer/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: custCookie, 'Idempotency-Key': idemKey },
        body: JSON.stringify({ items: [{ id: item.id, quantity: 1 }] }),
      }),
    ]);
    assert.ok([200, 201].includes(o1.status) && [200, 201].includes(o2.status));
    const j1 = await o1.json();
    const j2 = await o2.json();
    assert.equal(j1.order.id, j2.order.id, 'simultaneous duplicate request must return the same single order');
    assert.equal(j1.order.total_paise, 10500, 'server must calculate 10000 + 5% GST = 10500');

    // T5: customer cannot confirm payment
    const badPay = await fetch(`${BASE_URL}/api/customer/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: custCookie },
      body: JSON.stringify({ method: 'qr', status: 'confirmed', amount_paise: 1 }),
    });
    assert.equal(badPay.status, 400);

    const goodPay = await fetch(`${BASE_URL}/api/customer/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: custCookie },
      body: JSON.stringify({ method: 'qr' }),
    });
    assert.equal(goodPay.status, 201);
    const { payment } = await goodPay.json();
    assert.equal(payment.status, 'pending');

    // T9: two simultaneous status updates (Preparing vs Cancelled) -> only ONE succeeds
    const [s1, s2] = await Promise.all([
      fetch(`${BASE_URL}/api/staff/orders/${j1.order.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: mgrCookie },
        body: JSON.stringify({ status: 'Preparing' }),
      }),
      fetch(`${BASE_URL}/api/staff/orders/${j1.order.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: mgrCookie },
        body: JSON.stringify({ status: 'Cancelled' }),
      }),
    ]);
    assert.deepEqual([s1.status, s2.status].sort((a, b) => a - b), [200, 409]);

    // T9: two simultaneous payment confirmations -> both succeed cleanly, only first confirms
    const [p1, p2] = await Promise.all([
      fetch(`${BASE_URL}/api/manager/payments/${payment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: mgrCookie },
        body: JSON.stringify({ action: 'confirm' }),
      }),
      fetch(`${BASE_URL}/api/manager/payments/${payment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: mgrCookie },
        body: JSON.stringify({ action: 'confirm' }),
      }),
    ]);
    assert.equal(p1.status, 200);
    assert.equal(p2.status, 200);
    const pj = [await p1.json(), await p2.json()];
    assert.equal(pj.filter((x) => x.alreadyConfirmed === true).length, 1);

    // Silence unused warning
    assert.ok(sess.id);
  } finally {
    if (restId) {
      await admin.from('order_items').delete().eq('restaurant_id', restId);
      await admin.from('payments').delete().eq('restaurant_id', restId);
      await admin.from('orders').delete().eq('restaurant_id', restId);
      await admin.from('table_sessions').delete().eq('restaurant_id', restId);
      await admin.from('tables').delete().eq('restaurant_id', restId);
      await admin.from('menu_items').delete().eq('restaurant_id', restId);
      await admin.from('restaurants').delete().eq('id', restId);
    }
    if (mgrId) await admin.auth.admin.deleteUser(mgrId);
  }
});
