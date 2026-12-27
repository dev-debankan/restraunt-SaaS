import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();

test('Static T10: migration adds orders.deleted_at soft-delete and prevents hard deletes', () => {
  const migrationsDir = path.join(ROOT, 'supabase', 'migrations');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const sql = files.map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8')).join('\n');
  assert.match(sql, /deleted_at/i, 'orders must have deleted_at column');
  assert.match(sql, /prevent_order_hard_delete|before\s+delete\s+on\s+public\.orders/i, 'must block hard delete on orders');
  assert.match(sql, /audit_logs_immutable|audit_logs\s+is\s+append-only/i, 'audit_logs must remain immutable');
});

test('Static T10: repo secret scan passes with zero leaked secrets', () => {
  const script = path.join(ROOT, 'scripts/scan-secrets.mjs');
  assert.ok(fs.existsSync(script), 'scripts/scan-secrets.mjs must exist');
  const out = execFileSync(process.execPath, [script], { encoding: 'utf8', stdio: 'pipe' });
  assert.match(out, /passed/i);
});

test('Static T10: raw internal error messages are not returned to staff/admin API clients', () => {
  const staffPost = fs.readFileSync(path.join(ROOT, 'app/api/manager/staff/route.ts'), 'utf8');
  assert.doesNotMatch(staffPost, /authErr\?\.message/, 'must return generic error message instead of raw authErr.message');

  const adminPost = fs.readFileSync(path.join(ROOT, 'app/api/admin/restaurants/route.ts'), 'utf8');
  assert.doesNotMatch(adminPost, /userErr\?\.message/, 'must return generic error message instead of raw userErr.message');

  const exportPost = fs.readFileSync(path.join(ROOT, 'app/api/admin/restaurants/[id]/export/route.ts'), 'utf8');
  assert.doesNotMatch(exportPost, /return\s+NextResponse\.json\(\s*\{\s*error:\s*msg\s*\}/, 'export route must return generic error');
});

test('Static T10: backup and restore test runbook exists', () => {
  const doc = path.join(ROOT, 'BACKUP.md');
  assert.ok(fs.existsSync(doc), 'BACKUP.md must exist');
  const text = fs.readFileSync(doc, 'utf8');
  assert.match(text, /restore/i);
  assert.match(text, /daily/i);
});
