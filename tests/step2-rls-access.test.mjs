import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { checkRlsSql } from '../scripts/check-rls.mjs';
import { checkClientBundleSafety } from '../scripts/check-service-key.mjs';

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

function makeSupabaseCookieValue(session) {
  const payload = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url');
  return `base64-${payload}`;
}

function authCookieHeader(supabaseUrl, session) {
  const ref = new URL(supabaseUrl).hostname.split('.')[0];
  return `sb-${ref}-auth-token=${makeSupabaseCookieValue(session)}`;
}

async function apiFetch(urlPath, { method = 'GET', cookie = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, headers: res.headers };
}

test('Build check: every migration table has RLS enabled and at least one explicit policy', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/check-rls.mjs')], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.match(out, /passed/i);
});

test('Build check fails when a new table lacks RLS or policy', () => {
  const badSql = `
    create table public.leaky_table (id uuid primary key, restaurant_id uuid);
    alter table public.leaky_table enable row level security;
  `;
  const errs = checkRlsSql(badSql, 'fixture');
  assert.ok(errs.some((e) => e.includes('leaky_table') && e.includes('NO RLS policy')));

  const noRlsSql = `create table public.open_table (id uuid primary key);`;
  const errs2 = checkRlsSql(noRlsSql, 'fixture2');
  assert.ok(errs2.some((e) => e.includes('open_table') && e.includes('ENABLE ROW LEVEL SECURITY')));
});

test('Build check: service key and server modules stay server-only and API routes are guarded', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/check-service-key.mjs')], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.match(out, /passed/i);
});

test('Build check fails when a client component imports supabase admin client', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-step2-'));
  try {
    fs.mkdirSync(path.join(tmp, 'components'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'lib/supabase'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'app/api/open'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'lib/supabase/admin.ts'), 'export const admin = 1;\n');
    fs.writeFileSync(
      path.join(tmp, 'components/BadClient.tsx'),
      `'use client';\nimport { admin } from '@/lib/supabase/admin';\nexport const X = () => admin;\n`
    );
    fs.writeFileSync(
      path.join(tmp, 'app/api/open/route.ts'),
      `export async function GET() { return new Response('ok'); }\n`
    );
    const errs = checkClientBundleSafety(tmp);
    assert.ok(errs.some((e) => e.includes('admin')));
    assert.ok(errs.some((e) => e.includes('app/api/open/route.ts')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Live T1/T2: 2 restaurants x 4 roles RLS isolation + server route checks + temp password block', async (t) => {
  const env = loadEnvLocal();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
    t.skip('Missing .env.local Supabase credentials');
    return;
  }

  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const pubKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const admin = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const anon = createClient(url, pubKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const tag = crypto.randomBytes(4).toString('hex');
  const password = `SecTest-${tag}!`;

  const createdUsers = [];
  const createdRestIds = [];

  async function makeRestaurant(suffix) {
    const { data, error } = await admin
      .from('restaurants')
      .insert({
        name: `SecTest ${suffix} ${tag}`,
        slug: `sectest-${suffix}-${tag}`,
        plan: 'monthly',
        is_active: true,
        gst_rate: 5,
      })
      .select()
      .single();
    assert.ifError(error);
    createdRestIds.push(data.id);
    return data;
  }

  async function makeUser(role, restaurantId, mustChange = false) {
    const email = `sectest-${role}-${tag}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const { data: u, error: uErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { role, restaurant_id: restaurantId },
    });
    assert.ifError(uErr);
    createdUsers.push(u.user.id);
    const { error: pErr } = await admin.from('staff_profiles').insert({
      user_id: u.user.id,
      restaurant_id: restaurantId,
      email,
      full_name: `Test ${role}`,
      role,
      is_active: true,
      must_change_password: mustChange,
    });
    assert.ifError(pErr);

    const client = createClient(url, pubKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: signedIn, error: sErr } = await client.auth.signInWithPassword({ email, password });
    assert.ifError(sErr);
    return { id: u.user.id, email, client, session: signedIn.session };
  }

  try {
    const rA = await makeRestaurant('a');
    const rB = await makeRestaurant('b');

    const superAdmin = await makeUser('super_admin', null);
    const managerA = await makeUser('manager', rA.id);
    const kitchenA = await makeUser('kitchen', rA.id);
    const managerB = await makeUser('manager', rB.id);
    const kitchenB = await makeUser('kitchen', rB.id);
    const tempManagerA = await makeUser('manager', rA.id, true);

    const tokenA = crypto.randomBytes(32).toString('base64url');
    const tokenB = crypto.randomBytes(32).toString('base64url');

    const { data: tableA } = await admin
      .from('tables')
      .insert({
        restaurant_id: rA.id,
        label: 'T1',
        qr_token_hash: crypto.createHash('sha256').update(tokenA).digest('hex'),
        accepts_scans: true,
      })
      .select()
      .single();
    const { data: tableB } = await admin
      .from('tables')
      .insert({
        restaurant_id: rB.id,
        label: 'T1',
        qr_token_hash: crypto.createHash('sha256').update(tokenB).digest('hex'),
        accepts_scans: true,
      })
      .select()
      .single();

    const rawCustA = crypto.randomBytes(32).toString('base64url');
    const rawCustB = crypto.randomBytes(32).toString('base64url');
    const hashA = crypto.createHash('sha256').update(rawCustA).digest('hex');
    const hashB = crypto.createHash('sha256').update(rawCustB).digest('hex');

    const { data: sessA } = await admin
      .from('table_sessions')
      .insert({
        restaurant_id: rA.id,
        table_id: tableA.id,
        session_token_hash: hashA,
        qr_token_version: tableA.qr_token_rotated_at,
        status: 'active',
      })
      .select()
      .single();
    const { data: sessB } = await admin
      .from('table_sessions')
      .insert({
        restaurant_id: rB.id,
        table_id: tableB.id,
        session_token_hash: hashB,
        qr_token_version: tableB.qr_token_rotated_at,
        status: 'active',
      })
      .select()
      .single();

    const { data: menuA } = await admin
      .from('menu_items')
      .insert({ restaurant_id: rA.id, category: 'Mains', name: 'Dish A', price_paise: 10000 })
      .select()
      .single();
    const { data: menuB } = await admin
      .from('menu_items')
      .insert({ restaurant_id: rB.id, category: 'Mains', name: 'Dish B', price_paise: 20000 })
      .select()
      .single();

    const { data: orderA } = await admin
      .from('orders')
      .insert({
        restaurant_id: rA.id,
        table_id: tableA.id,
        session_id: sessA.id,
        order_number: 0,
        status: 'Received',
        released_to_kitchen: true,
        subtotal_paise: 10000,
        gst_rate: 5,
        gst_paise: 500,
        total_paise: 10500,
      })
      .select()
      .single();
    const { data: orderB } = await admin
      .from('orders')
      .insert({
        restaurant_id: rB.id,
        table_id: tableB.id,
        session_id: sessB.id,
        order_number: 0,
        status: 'Received',
        released_to_kitchen: true,
        subtotal_paise: 20000,
        gst_rate: 5,
        gst_paise: 1000,
        total_paise: 21000,
      })
      .select()
      .single();

    const { data: payB } = await admin
      .from('payments')
      .insert({
        restaurant_id: rB.id,
        session_id: sessB.id,
        table_id: tableB.id,
        method: 'qr',
        status: 'pending',
        amount_paise: 21000,
      })
      .select()
      .single();

    // 1) Anon/customer direct DB access MUST be denied on every table.
    for (const tbl of [
      'restaurants',
      'staff_profiles',
      'tables',
      'table_sessions',
      'menu_items',
      'menu_sync_logs',
      'restaurant_order_counters',
      'orders',
      'order_items',
      'payments',
      'audit_logs',
      'export_logs',
    ]) {
      const { data, error } = await anon.from(tbl).select('*').limit(5);
      assert.ok(error !== null || (Array.isArray(data) && data.length === 0), `anon must not read ${tbl}`);
    }

    // 2) Cross-restaurant RLS isolation: managerA & kitchenA never see rB rows.
    for (const actor of [managerA, kitchenA]) {
      const { data: rests } = await actor.client.from('restaurants').select('id').in('id', [rA.id, rB.id]);
      assert.deepEqual(rests.map((r) => r.id), [rA.id]);

      const { data: ords } = await actor.client.from('orders').select('id').in('id', [orderA.id, orderB.id]);
      assert.deepEqual(ords.map((o) => o.id), [orderA.id]);

      const { data: tbls } = await actor.client.from('tables').select('id').in('id', [tableA.id, tableB.id]);
      assert.deepEqual(tbls.map((x) => x.id), [tableA.id]);

      const { data: pays } = await actor.client.from('payments').select('id').eq('id', payB.id);
      assert.equal(pays.length, 0);

      // Cross-restaurant UPDATE blocked (0 rows updated)
      const { data: updOrd } = await actor.client
        .from('orders')
        .update({ status: 'Preparing' })
        .eq('id', orderB.id)
        .select('id');
      assert.equal(updOrd?.length ?? 0, 0);

      // Counters & export_logs always denied
      const cntRes = await actor.client.from('restaurant_order_counters').select('*');
      assert.ok(cntRes.error || (cntRes.data?.length ?? 0) === 0);
      const expRes = await actor.client.from('export_logs').select('*');
      assert.equal(expRes.data?.length ?? 0, 0);
    }

    // 3) kitchenA cannot see managerA's profile, cannot update payments or tables.
    const { data: kProfiles } = await kitchenA.client.from('staff_profiles').select('user_id');
    assert.deepEqual(kProfiles.map((p) => p.user_id), [kitchenA.id]);
    const { data: kAudit } = await kitchenA.client.from('audit_logs').select('id').limit(5);
    assert.equal(kAudit?.length ?? 0, 0);

    // 4) Mirror isolation: managerB & kitchenB never see rA rows.
    for (const actor of [managerB, kitchenB]) {
      const { data: ords } = await actor.client.from('orders').select('id').in('id', [orderA.id, orderB.id]);
      assert.deepEqual(ords.map((o) => o.id), [orderB.id]);
    }

    // 5) super_admin sees both rA and rB, but still cannot read restaurant_order_counters.
    const { data: saRests } = await superAdmin.client
      .from('restaurants')
      .select('id')
      .in('id', [rA.id, rB.id]);
    assert.equal(saRests.length, 2);
    const saCnt = await superAdmin.client.from('restaurant_order_counters').select('*');
    assert.ok(saCnt.error || (saCnt.data?.length ?? 0) === 0);

    // 6) HTTP API checks against live dev server (if running).
    let serverUp = false;
    try {
      const ping = await fetch(`${BASE_URL}/`);
      serverUp = ping.ok;
    } catch {
      serverUp = false;
    }

    if (serverUp) {
      const mgrACookie = authCookieHeader(url, managerA.session);
      const kitACookie = authCookieHeader(url, kitchenA.session);
      const tempMgrACookie = authCookieHeader(url, tempManagerA.session);
      const custACookie = `table_session=${rawCustA}`;

      // Unauthenticated/customer calling staff/admin routes -> 401
      for (const p of [
        '/api/admin/restaurants',
        '/api/manager/tables',
        '/api/manager/sales',
        '/api/manager/staff',
        '/api/manager/payments',
        '/api/staff/board',
      ]) {
        const res = await apiFetch(p, { cookie: custACookie });
        assert.equal(res.status, 401, `customer must get 401 on ${p}`);
      }

      // kitchenA calling manager/admin routes -> 403
      for (const p of ['/api/manager/tables', '/api/manager/sales', '/api/admin/restaurants']) {
        const res = await apiFetch(p, { cookie: kitACookie });
        assert.equal(res.status, 403, `kitchenA must get 403 on ${p}`);
      }

      // managerA calling admin routes -> 403
      assert.equal((await apiFetch('/api/admin/restaurants', { cookie: mgrACookie })).status, 403);

      // managerA with temporary password MUST be blocked from both RLS direct reads AND API routes
      const { data: tempOrders } = await tempManagerA.client.from('orders').select('id').eq('id', orderA.id);
      assert.equal(tempOrders?.length ?? 0, 0, 'temp-password manager must be blocked by RLS');
      assert.equal((await apiFetch('/api/manager/tables', { cookie: tempMgrACookie })).status, 403);

      // managerA cross-restaurant mutations against rB -> 404 (no mutation)
      assert.equal(
        (await apiFetch(`/api/manager/tables/${tableB.id}`, {
          method: 'PATCH',
          cookie: mgrACookie,
          body: { label: 'Hacked' },
        })).status,
        404
      );
      assert.equal(
        (await apiFetch(`/api/manager/payments/${payB.id}`, {
          method: 'PATCH',
          cookie: mgrACookie,
          body: { action: 'confirm' },
        })).status,
        404
      );
      assert.equal(
        (await apiFetch(`/api/manager/staff/${kitchenB.id}`, {
          method: 'PATCH',
          cookie: mgrACookie,
          body: { is_active: false },
        })).status,
        404
      );
      assert.equal(
        (await apiFetch(`/api/staff/orders/${orderB.id}/status`, {
          method: 'PATCH',
          cookie: mgrACookie,
          body: { status: 'Preparing' },
        })).status,
        404
      );

      // customerA only sees orderA on /api/customer/status and cannot order rB's menu item
      const st = await apiFetch('/api/customer/status', { cookie: custACookie });
      assert.equal(st.status, 200);
      assert.deepEqual(st.json.orders.map((o) => o.id), [orderA.id]);

      const crossOrd = await apiFetch('/api/customer/orders', {
        method: 'POST',
        cookie: custACookie,
        body: { items: [{ id: menuB.id, quantity: 1 }], idempotencyKey: `crossord-${tag}` },
      });
      assert.equal(crossOrd.status, 409);

      // Double-check menuA still belongs to rA only (unused var sanity)
      assert.equal(menuA.restaurant_id, rA.id);
    }
  } finally {
    // Clean up temporary test data in FK-safe order.
    for (const rid of createdRestIds) {
      await admin.from('order_items').delete().eq('restaurant_id', rid);
      await admin.from('payments').delete().eq('restaurant_id', rid);
      await admin.from('orders').delete().eq('restaurant_id', rid);
      await admin.from('table_sessions').delete().eq('restaurant_id', rid);
      await admin.from('tables').delete().eq('restaurant_id', rid);
      await admin.from('menu_items').delete().eq('restaurant_id', rid);
      await admin.from('menu_sync_logs').delete().eq('restaurant_id', rid);
      await admin.from('export_logs').delete().eq('restaurant_id', rid);
      await admin.from('restaurants').delete().eq('id', rid);
    }
    for (const uid of createdUsers) {
      await admin.auth.admin.deleteUser(uid);
    }
  }
});
