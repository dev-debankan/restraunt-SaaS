import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const FORBIDDEN_PATTERNS = [
  { name: 'admin client import', re: /['"](?:@\/|\.\.?\/)+lib\/supabase\/admin['"]|['"]\.\/admin['"]/ },
  { name: 'server-only module import', re: /['"](?:@\/|\.\.?\/)+lib\/server\// },
  { name: 'SUPABASE_SERVICE_ROLE_KEY', re: /\bSUPABASE_SERVICE_ROLE_KEY\b/ },
  { name: 'UPSTASH_REDIS_REST_TOKEN', re: /\bUPSTASH_REDIS_REST_TOKEN\b/ },
  { name: 'GOOGLE_PRIVATE_KEY', re: /\bGOOGLE_PRIVATE_KEY\b/ },
  { name: 'GOOGLE_SHEETS_API_KEY', re: /\bGOOGLE_SHEETS_API_KEY\b/ },
  { name: 'SESSION_HMAC_SECRET', re: /\bSESSION_HMAC_SECRET\b/ },
];

const PUBLIC_SECRET_RE = /NEXT_PUBLIC_[A-Z0-9_]*(?:SECRET|SERVICE_ROLE|PRIVATE_KEY|TOKEN)/;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue;
      walk(full, out);
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function isUseClientFile(content) {
  const head = content.trimStart();
  return head.startsWith("'use client'") || head.startsWith('"use client"');
}

function resolveLocalImport(fromFile, spec, rootDir) {
  let base;
  if (spec.startsWith('@/')) {
    base = path.join(rootDir, spec.slice(2));
  } else if (spec.startsWith('./') || spec.startsWith('../')) {
    base = path.resolve(path.dirname(fromFile), spec);
  } else {
    return null;
  }
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

export function checkClientBundleSafety(rootDir = process.cwd()) {
  const errors = [];
  const sourceDirs = ['app', 'components', 'lib'].map((d) => path.join(rootDir, d));
  const files = sourceDirs.flatMap((d) => walk(d));

  for (const file of files) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    if (PUBLIC_SECRET_RE.test(content)) {
      errors.push(`[${rel}] Uses a NEXT_PUBLIC_* variable with a secret-like name.`);
    }
  }

  // Check every 'use client' file and lib/supabase/client.ts plus transitive local imports.
  const entries = files.filter((file) => {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    if (rel === 'lib/supabase/client.ts') return true;
    return isUseClientFile(fs.readFileSync(file, 'utf8'));
  });

  const adminPath = path.resolve(rootDir, 'lib/supabase/admin.ts');
  const serverDir = path.resolve(rootDir, 'lib/server');

  for (const entry of entries) {
    const visited = new Set();
    const queue = [entry];
    while (queue.length > 0) {
      const current = queue.shift();
      if (visited.has(current)) continue;
      visited.add(current);
      const rel = path.relative(rootDir, current).replace(/\\/g, '/');
      const content = fs.readFileSync(current, 'utf8');

      for (const pat of FORBIDDEN_PATTERNS) {
        if (pat.re.test(content)) {
          errors.push(`[${path.relative(rootDir, entry).replace(/\\/g, '/')}] reaches forbidden ${pat.name} via ${rel}.`);
        }
      }

      const importRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
      for (const m of content.matchAll(importRe)) {
        const spec = m[1] || m[2];
        // Skip type-only imports
        if (m[0].startsWith('import type ') || m[0].startsWith('export type ')) continue;
        const resolved = resolveLocalImport(current, spec, rootDir);
        if (!resolved) continue;
        if (resolved === adminPath || resolved.startsWith(serverDir + path.sep)) {
          errors.push(`[${rel}] imports server-only file ${path.relative(rootDir, resolved).replace(/\\/g, '/')}.`);
          continue;
        }
        queue.push(resolved);
      }
    }
  }

  // If a production build exists, ensure no real secret key value leaked into .next/static.
  const staticDir = path.join(rootDir, '.next', 'static');
  let envServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!envServiceKey) {
    const envFile = path.join(rootDir, '.env.local');
    if (fs.existsSync(envFile)) {
      const m = fs.readFileSync(envFile, 'utf8').match(/^SUPABASE_SERVICE_ROLE_KEY=(.+)$/m);
      envServiceKey = m?.[1]?.trim() || '';
    }
  }
  const secretKeyTokenRe = /sb_secret_[A-Za-z0-9_-]{16,}/;
  if (fs.existsSync(staticDir)) {
    for (const file of walk(staticDir)) {
      const text = fs.readFileSync(file, 'utf8');
      if (secretKeyTokenRe.test(text) || (envServiceKey.length >= 16 && text.includes(envServiceKey))) {
        errors.push(`[.next/static] Secret key detected in browser bundle: ${path.relative(rootDir, file).replace(/\\/g, '/')}`);
      }
    }
  }

  // Verify every API route handler (except /api/auth/*) enforces requireStaff or requireActiveCustomerSession.
  const apiDir = path.join(rootDir, 'app', 'api');
  for (const file of walk(apiDir)) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/');
    if (!rel.endsWith('/route.ts')) continue;
    if (rel.startsWith('app/api/auth/')) continue;
    const content = fs.readFileSync(file, 'utf8');
    if (!/\brequireStaff\s*\(|\brequireActiveCustomerSession\s*\(/.test(content)) {
      errors.push(`[${rel}] Missing server-side requireStaff() or requireActiveCustomerSession() guard.`);
    }
  }

  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const errors = checkClientBundleSafety(process.cwd());
  if (errors.length > 0) {
    console.error('Service-key / route-guard check FAILED:');
    for (const err of errors) console.error(' -', err);
    process.exit(1);
  }
  console.log('Service-key and route-guard check passed.');
}
