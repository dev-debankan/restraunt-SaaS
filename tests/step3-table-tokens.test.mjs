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
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  const out = {};
  for (const line of lines) {
    if (!line || line.trimStart().startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

function authCookieHeader(supabaseUrl, session) {
  const ref = new URL(supabaseUrl).hostname.split('.')[0];
  const payload = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url');
  return `sb-${ref}-auth-token=base64-${payload}`;
}

function extractCookie(setCookieHeader, name) {
  if (!setCookieHeader) return null;
  const m = setCookieHeader.match(new RegExp(`${name}=([^;]+)`));
  return m ? m[1] : null;
}

test('Static T3: migration hashes tables.qr_token and drops plaintext column, adds last_active_at', () => {
  const migrationsDir = path.join(ROOT, 'supabase', 'migrations');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const sql = files.map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8')).join('\n');

  assert.match(sql, /qr_token_hash/i, 'tables must store qr_token_hash');
  assert.match(sql, /drop\s+column\s+(?:if\s+exists\s+)?qr_token\b/i, 'plaintext qr_token column must be dropped');
  assert.match(sql, /last_active_at/i, 'table_sessions must track last_active_at for 4h idle expiry');
  assert.match(sql, /s_status\s*<>\s*'active'|s_status\s*!=\s*'active'|s_status\s+not\s+in\s*\(\s*'active'\s*\)/i, 'DB trigger must require active session for orders/payments');
});

test('Static T3: /t/[token] never logs raw token or tokenPrefix and uses 30/min limit', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app/t/[token]/route.ts'), 'utf8');
  assert.doesNotMatch(src, /tokenPrefix/, 'must not log token prefix in audit logs');
  assert.match(src, /enforceRateLimit\(\s*req,\s*'qr_scan',\s*30,\s*60\s*\)/, 'token lookup limit must be 30/min per IP');
  assert.match(src, /sha256Hex\(\s*token\s*\)/, 'must hash incoming token before lookup');
  assert.match(src, /closed_table/, 'closed table old QR must route to closed_table message');
});

test('Static T3: order page renders "Ask staff to open this table" for closed table QR', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app/order/page.tsx'), 'utf8');
  assert.match(src, /Ask staff to open this table/i);
});

test('Live T3: hashed token, no pre-accept ordering, 4h idle expiry, closed QR message, rate limit', async (t) => {
  const env = loadEnvLocal();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
    t.skip('Missing .env.local Supabase credentials');
    return;
  }

  let serverUp = false;
  try {
    const ping = await fetch(`${BASE_URL}/`);
    serverUp = ping.ok;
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
  const password = `Step3-${tag}!`;
  let restId = null;
  let userId = null;

  try {
    const { data: rest, error: rErr } = await admin
      .from('restaurants')
      .insert({ name: `T3 Test ${tag}`, slug: `t3-${tag}`, plan: 'monthly', is_active: true, gst_rate: 5 })
      .select()
      .single();
    assert.ifError(rErr);
    restId = rest.id;

    const email = `t3-mgr-${tag}@example.com`;
    const { data: u, error: uErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { role: 'manager', restaurant_id: restId },
    });
    assert.ifError(uErr);
    userId = u.user.id;

    await admin.from('staff_profiles').insert({
      user_id: userId,
      restaurant_id: restId,
      email,
      full_name: 'T3 Manager',
      role: 'manager',
      is_active: true,
      must_change_password: false,
    });

    const { data: menuItem } = await admin
      .from('menu_items')
      .insert({ restaurant_id: restId, category: 'Mains', name: 'Test Dish', price_paise: 15000, is_available: true })
      .select()
      .single();

    const client = createClient(url, pubKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: signed } = await client.auth.signInWithPassword({ email, password });
    const mgrCookie = authCookieHeader(url, signed.session);

    // 1) Create table via API -> returns >=128-bit token once, DB stores hash only
    const createRes = await fetch(`${BASE_URL}/api/manager/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: mgrCookie, 'x-forwarded-for': `10.1.0.1` },
      body: JSON.stringify({ label: 'T1' }),
    });
    assert.equal(createRes.status, 201);
    const { table } = await createRes.json();
    assert.ok(table.qr_token && table.qr_token.length >= 22, 'token must be >=128 bits');

    const { data: dbRow } = await admin.from('tables').select('*').eq('id', table.id).single();
    assert.equal(dbRow.qr_token, undefined, 'DB must NOT store plaintext qr_token');
    assert.equal(
      dbRow.qr_token_hash,
      crypto.createHash('sha256').update(table.qr_token).digest('hex'),
      'DB must store SHA-256 hash of qr_token'
    );

    // 2) Guessed table numbers rejected
    for (const guess of ['1', 'T1', 'table-1']) {
      const gRes = await fetch(`${BASE_URL}/t/${guess}`, {
        redirect: 'manual',
        headers: { 'x-forwarded-for': '10.1.0.2' },
      });
      assert.equal(gRes.status, 302);
      assert.match(gRes.headers.get('location') || '', /state=invalid/);
      assert.equal(extractCookie(gRes.headers.get('set-cookie'), 'table_session'), null);
    }

    // 3) Valid QR scan creates pending_acceptance cookie; ordering BEFORE accept MUST be blocked (403)
    const scanRes = await fetch(`${BASE_URL}/t/${table.qr_token}`, {
      redirect: 'manual',
      headers: { 'x-forwarded-for': '10.1.0.3' },
    });
    assert.equal(scanRes.status, 302);
    const custToken = extractCookie(scanRes.headers.get('set-cookie'), 'table_session');
    assert.ok(custToken, 'valid scan must issue table_session cookie');

    const preAcceptOrd = await fetch(`${BASE_URL}/api/customer/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `table_session=${custToken}`, 'x-forwarded-for': '10.1.0.3' },
      body: JSON.stringify({ items: [{ id: menuItem.id, quantity: 1 }] }),
    });
    assert.equal(preAcceptOrd.status, 403, 'customer must NOT place order before staff accept table');

    // 4) Accept table -> ordering succeeds (201)
    const { data: sessRow } = await admin
      .from('table_sessions')
      .select('id')
      .eq('table_id', table.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    const accRes = await fetch(`${BASE_URL}/api/staff/sessions/${sessRow.id}/accept`, {
      method: 'POST',
      headers: { Cookie: mgrCookie, 'x-forwarded-for': '10.1.0.1' },
    });
    assert.equal(accRes.status, 200);

    // 5) 4-hour idle expiry closes session and rejects further requests (410)
    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    await admin
      .from('table_sessions')
      .update({ last_active_at: fiveHoursAgo, updated_at: fiveHoursAgo })
      .eq('id', sessRow.id);

    const idleRes = await fetch(`${BASE_URL}/api/customer/status`, {
      headers: { Cookie: `table_session=${custToken}`, 'x-forwarded-for': '10.1.0.3' },
    });
    assert.equal(idleRes.status, 410, 'session idle >4h must return 410');

    // 6) Old QR link for a closed table shows "Ask staff to open this table" (no cookie issued)
    const closedScan = await fetch(`${BASE_URL}/t/${table.qr_token}`, {
      redirect: 'manual',
      headers: { 'x-forwarded-for': '10.1.0.4' },
    });
    assert.equal(closedScan.status, 302);
    assert.match(closedScan.headers.get('location') || '', /state=closed_table/);
    assert.equal(extractCookie(closedScan.headers.get('set-cookie'), 'table_session'), null);

    const closedPage = await fetch(`${BASE_URL}/order?state=closed_table`);
    const html = await closedPage.text();
    assert.match(html, /Ask staff to open this table/i);

    // 7) Rate limit: 30 token lookups/min per IP -> 31st returns 429
    let hit429 = false;
    for (let i = 0; i < 35; i++) {
      const rlRes = await fetch(`${BASE_URL}/t/invalid-short-${i}`, {
        redirect: 'manual',
        headers: { 'x-forwarded-for': '10.99.99.99' },
      });
      if (rlRes.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, 'expected 429 after 30 token lookups per minute per IP');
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
    if (userId) await admin.auth.admin.deleteUser(userId);
  }
});
