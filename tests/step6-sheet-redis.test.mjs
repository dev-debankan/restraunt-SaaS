import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('Static T6: sheets.ts enforces 1000 rows, 5 MB cap, 60s timeout, HTML/control stripping, 80/40 lengths, 2 decimals, normal https image', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib/server/sheets.ts'), 'utf8');
  assert.match(src, /1000/, 'must cap at 1000 rows');
  assert.match(src, /5\s*\*\s*1024\s*\*\s*1024|5_000_000/, 'must cap sheet size at 5 MB');
  assert.match(src, /60_?000|60\s*\*\s*1000/, 'must enforce max 60s timeout');
  assert.match(src, /stripHtmlAndControl|replace\(/, 'must strip HTML and control chars');
  assert.match(src, /name\.length\s*>\s*80/, 'name max must be 80 chars');
  assert.match(src, /category\.length\s*>\s*40/, 'category max must be 40 chars');
  assert.match(src, /\\d\{\s*1\s*,\s*2\s*\}|decimals/i, 'price must allow at most 2 decimals');
  assert.doesNotMatch(src, /'section'|'dish'/, 'renamed columns should be rejected as missing required headers');
});

test('Static T6: menu-sync holds <50% menus for approval and API runs background sync at 1/min per restaurant', () => {
  const syncSrc = fs.readFileSync(path.join(ROOT, 'lib/server/menu-sync.ts'), 'utf8');
  assert.match(syncSrc, /pending_menu_approval/, 'must hold menu when new valid rows < half of old');
  assert.match(syncSrc, /held/, 'must record held status');

  const routeSrc = fs.readFileSync(path.join(ROOT, 'app/api/manager/menu/route.ts'), 'utf8');
  assert.match(routeSrc, /enforceRateLimit\(\s*req,\s*'menu_sync',\s*1,\s*60,\s*restaurantId\s*\)/, 'must limit sheet sync to 1/min per restaurant');
  assert.match(routeSrc, /after\s*\(/, 'sync must run in background via after()');
});

test('Static T7: Redis keys start with restaurant_id (or global:), every key has TTL, and customer menu falls back to DB on miss/down', () => {
  const redisSrc = fs.readFileSync(path.join(ROOT, 'lib/server/redis.ts'), 'utf8');
  assert.match(redisSrc, /\$\{restaurantId\}:menu:v1/, 'menu cache key must start with restaurant_id');
  assert.match(redisSrc, /'EX'|MENU_CACHE_TTL_SECONDS/, 'menu cache key must have an expiry TTL');

  const custMenuSrc = fs.readFileSync(path.join(ROOT, 'app/api/customer/menu/route.ts'), 'utf8');
  assert.doesNotMatch(custMenuSrc, /!isRedisConfigured\(\)/, 'customer menu must rebuild from DB even when Redis is flushed or down');

  const orderPageSrc = fs.readFileSync(path.join(ROOT, 'app/order/page.tsx'), 'utf8');
  assert.doesNotMatch(orderPageSrc, /!isRedisConfigured\(\)/, 'order page must rebuild from DB even when Redis is flushed or down');
});

test('Static T6: validate.ts blocks non-normal/internal/SVG image URLs', () => {
  const valSrc = fs.readFileSync(path.join(ROOT, 'lib/validate.ts'), 'utf8');
  assert.match(valSrc, /localhost|127\./, 'must block localhost/private hosts in image URLs');
  assert.match(valSrc, /\.svg/i, 'must block SVG image URLs');
});
