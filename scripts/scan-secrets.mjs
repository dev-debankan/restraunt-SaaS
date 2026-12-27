import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'out']);
const SECRET_PATTERNS = [
  { name: 'Supabase secret key', re: /sb_secret_[A-Za-z0-9_-]{16,}/ },
  { name: 'JWT token', re: /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/ },
  { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{35}/ },
  { name: 'Private key block', re: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/ },
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (!/^\.env(?:\.local|\..+)?$/.test(entry.name) || entry.name === '.env.example') {
      if (/\.(ts|tsx|js|jsx|mjs|cjs|json|sql|md|example)$/.test(entry.name)) {
        out.push(full);
      }
    }
  }
  return out;
}

function loadRealSecrets(rootDir) {
  const envFile = path.join(rootDir, '.env.local');
  if (!fs.existsSync(envFile)) return [];
  const names = [
    'SUPABASE_SERVICE_ROLE_KEY',
    'SESSION_HMAC_SECRET',
    'UPSTASH_REDIS_REST_TOKEN',
    'GOOGLE_SHEETS_API_KEY',
    'GOOGLE_PRIVATE_KEY',
  ];
  const secrets = [];
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim();
    if (names.includes(k) && v.length >= 16) secrets.push({ name: k, value: v });
  }
  return secrets;
}

const rootDir = process.cwd();
const files = walk(rootDir);
const realSecrets = loadRealSecrets(rootDir);
const findings = [];

for (const file of files) {
  const rel = path.relative(rootDir, file).replace(/\\/g, '/');
  if (rel === 'scripts/scan-secrets.mjs') continue;
  const content = fs.readFileSync(file, 'utf8');
  for (const p of SECRET_PATTERNS) {
    if (p.re.test(content)) findings.push(`[${rel}] matched ${p.name}`);
  }
  for (const s of realSecrets) {
    if (content.includes(s.value)) findings.push(`[${rel}] contains live value of ${s.name}`);
  }
}

if (findings.length > 0) {
  console.error('Secret scan FAILED:');
  for (const f of findings) console.error(' -', f);
  process.exit(1);
}
console.log(`Secret scan passed (${files.length} files scanned).`);
