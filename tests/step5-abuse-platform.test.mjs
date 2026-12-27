import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const BASE_URL = 'http://localhost:3005';

test('Static T8: next.config.ts sets HSTS, CSP (frame-ancestors none), nosniff, strict referrer, no wildcard CORS', () => {
  const cfg = fs.readFileSync(path.join(ROOT, 'next.config.ts'), 'utf8');
  assert.match(cfg, /Strict-Transport-Security/i);
  assert.match(cfg, /Content-Security-Policy/i);
  assert.match(cfg, /frame-ancestors\s+'none'/i);
  assert.match(cfg, /X-Content-Type-Options/i);
  assert.match(cfg, /Referrer-Policy/i);
  assert.doesNotMatch(cfg, /Access-Control-Allow-Origin['"]\s*,\s*value:\s*['"]\*/i);
});

test('Static T8: CSRF guard rejects cross-origin state changes', () => {
  const csrfPath = path.join(ROOT, 'lib/server/csrf.ts');
  assert.ok(fs.existsSync(csrfPath), 'lib/server/csrf.ts must exist');
  const proxySrc = fs.readFileSync(path.join(ROOT, 'proxy.ts'), 'utf8');
  assert.match(proxySrc, /checkCsrf|enforceCsrf|sec-fetch-site/i, 'proxy.ts must enforce CSRF on mutating requests');
});

test('Static T8: login endpoint enforces 5/15m lockout per account and IP + audit logs', () => {
  const loginRoute = path.join(ROOT, 'app/api/auth/login/route.ts');
  assert.ok(fs.existsSync(loginRoute), 'POST /api/auth/login must exist');
  const src = fs.readFileSync(loginRoute, 'utf8');
  assert.match(src, /staff_login_failed/);
  assert.match(src, /staff_login/);
  assert.match(src, /15\s*\*\s*60|900/, 'lockout window must be 15 minutes');
  assert.match(src, /MAX_FAILURES\s*=\s*5|>= 5/);
});

test('Static T8: role session expiry (12h/8h/2h), super_admin 2FA, breached-password check', () => {
  const authSrc = fs.readFileSync(path.join(ROOT, 'lib/server/auth.ts'), 'utf8');
  assert.match(authSrc, /kitchen.*12|12\s*\*\s*60\s*\*\s*60/);
  assert.match(authSrc, /manager.*8|8\s*\*\s*60\s*\*\s*60/);
  assert.match(authSrc, /super_admin.*2|2\s*\*\s*60\s*\*\s*60/);
  assert.match(authSrc, /aal2/, 'super_admin must require aal2 MFA');
  assert.ok(fs.existsSync(path.join(ROOT, 'app/mfa/page.tsx')), '/mfa page must exist');
  assert.ok(fs.existsSync(path.join(ROOT, 'lib/server/password-check.ts')), 'breached-password helper must exist');
});

test('Static T8: zero raw HTML/XSS sinks in app, components, lib', () => {
  const dirs = ['app', 'components', 'lib'];
  const bad = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(e.name)) {
        const s = fs.readFileSync(full, 'utf8');
        if (/dangerouslySetInnerHTML|innerHTML\s*=|document\.write\(|eval\(|new Function/.test(s)) {
          bad.push(full);
        }
      }
    }
  };
  dirs.forEach((d) => walk(path.join(ROOT, d)));
  assert.deepEqual(bad, []);
});

test('Live T8: security headers, CSRF cross-origin block, login lockout (5/15m)', async (t) => {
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

  const home = await fetch(`${BASE_URL}/`);
  assert.ok(home.headers.get('strict-transport-security'), 'HSTS header missing');
  assert.match(home.headers.get('content-security-policy') || '', /frame-ancestors 'none'/i);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');

  const csrf = await fetch(`${BASE_URL}/api/auth/logout`, {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
  });
  assert.equal(csrf.status, 403, 'cross-origin POST must be blocked by CSRF check');

  // Trigger 5 failed logins then confirm 6th returns 429 lockout
  const testEmail = `lockout-${Date.now()}@example.com`;
  const testIp = `10.88.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`;
  let locked = false;
  for (let i = 0; i < 6; i++) {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: BASE_URL,
        'x-forwarded-for': testIp,
      },
      body: JSON.stringify({ email: testEmail, password: 'WrongPassword123!' }),
    });
    if (res.status === 429) {
      locked = true;
      break;
    }
  }
  assert.equal(locked, true, 'expected 429 lockout after 5 failed logins in 15m');
});
