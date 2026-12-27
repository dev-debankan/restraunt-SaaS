import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function checkRlsSql(sql, label = 'migrations') {
  const errors = [];
  // Strip SQL single-line and block comments so commented examples don't false-match.
  const cleaned = sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\r\n]*/g, '');

  const tableMatches = [
    ...cleaned.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?("?[a-zA-Z_][a-zA-Z0-9_]*"?)\s*\(/gi),
  ];
  const tables = [...new Set(tableMatches.map((m) => m[1].replaceAll('"', '').toLowerCase()))];

  if (tables.length === 0) {
    errors.push(`[${label}] No tables found in migrations.`);
    return errors;
  }

  for (const table of tables) {
    const rlsRe = new RegExp(
      `alter\\s+table\\s+(?:only\\s+)?(?:public\\.)?"?${table}"?\\s+enable\\s+row\\s+level\\s+security\\s*;`,
      'i'
    );
    if (!rlsRe.test(cleaned)) {
      errors.push(`[${label}] Table public.${table} is missing ENABLE ROW LEVEL SECURITY.`);
    }

    const policyRe = new RegExp(
      `create\\s+policy\\s+"?[^"\\s]+"?\\s+on\\s+(?:public\\.)?"?${table}"?\\b`,
      'i'
    );
    if (!policyRe.test(cleaned)) {
      errors.push(`[${label}] Table public.${table} has NO RLS policy (add explicit policy or default-deny policy).`);
    }
  }

  // Flag dangerous policy patterns
  const policyBlocks = cleaned.match(/create\s+policy\s+[\s\S]*?;/gi) || [];
  for (const block of policyBlocks) {
    const header = block.split(/\r?\n/)[0].trim();
    if (/using\s*\(\s*true\s*\)/i.test(block) || /with\s+check\s*\(\s*true\s*\)/i.test(block)) {
      errors.push(`[${label}] Overly permissive policy (true): ${header}`);
    }
    if (/auth\.role\s*\(/i.test(block)) {
      errors.push(`[${label}] Deprecated auth.role() used in policy: ${header}`);
    }
    if (/user_metadata/i.test(block)) {
      errors.push(`[${label}] Unsafe user_metadata claim used in policy: ${header}`);
    }
    // Check policies granting anon anything other than explicit deny (using (false))
    if (/\bto\s+(?:[a-z_]+,\s*)*anon\b/i.test(block)) {
      const hasFalseUsing = /using\s*\(\s*false\s*\)/i.test(block);
      const hasFalseCheck = !/with\s+check/i.test(block) || /with\s+check\s*\(\s*false\s*\)/i.test(block);
      if (!hasFalseUsing || !hasFalseCheck) {
        errors.push(`[${label}] Policy allows anon access without explicit deny: ${header}`);
      }
    }
  }

  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const migrationsDir = path.join(process.cwd(), 'supabase', 'migrations');
  if (!fs.existsSync(migrationsDir)) {
    console.error('Missing supabase/migrations directory.');
    process.exit(1);
  }
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const combined = files
    .map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8'))
    .join('\n\n');

  const errors = checkRlsSql(combined, files.join(', '));
  if (errors.length > 0) {
    console.error('RLS build check FAILED:');
    for (const err of errors) console.error(' -', err);
    process.exit(1);
  }
  console.log(`RLS build check passed (${files.length} migration file(s)).`);
}
