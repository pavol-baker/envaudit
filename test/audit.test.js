import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audit } from '../src/analyze.js';
import { planSync, applySync } from '../src/sync.js';
import { fixture } from './helpers.js';

const names = (arr) => arr.map((x) => (typeof x === 'string' ? x : x.name));

test('finds undocumented, unused and locally missing variables', (t) => {
  const f = fixture({
    '.env.example': 'API_KEY=\nDATABASE_URL=\nLEGACY_TOKEN=\n# SENTRY_DSN=\n',
    '.env': 'API_KEY=abc\n',
    'src/app.ts': 'const k = process.env.API_KEY;\nconst db = process.env.DATABASE_URL;\nconst s = process.env.STRIPE_SECRET;\nconst n = process.env.NODE_ENV;',
    'worker/job.py': 'import os\nr = os.environ["REDIS_URL"]\nsentry = os.getenv("SENTRY_DSN")',
    'node_modules/lib/index.js': 'process.env.SHOULD_NOT_BE_SCANNED',
  });
  t.after(f.cleanup);
  const r = audit(f.root);
  const [s] = r.scopes;

  assert.deepEqual(names(s.undocumented), ['REDIS_URL', 'STRIPE_SECRET']);
  assert.deepEqual(s.undocumented[1].refs, [{ file: 'src/app.ts', line: 3, column: 23 }]);
  assert.deepEqual(names(s.unused), ['LEGACY_TOKEN']);
  assert.deepEqual(s.missingLocal, ['DATABASE_URL', 'LEGACY_TOKEN']); // SENTRY_DSN is optional
  assert.equal(r.ok, false);
  assert.equal(r.counts.undocumented, 2);
});

test('a clean project passes', (t) => {
  const f = fixture({
    '.env.example': 'API_KEY=\n',
    'index.js': 'console.log(process.env.API_KEY)',
  });
  t.after(f.cleanup);
  const r = audit(f.root);
  assert.equal(r.ok, true);
  assert.equal(r.filesScanned, 1);
});

test('vars mentioned in configs/scripts are not reported as unused', (t) => {
  const f = fixture({
    '.env.example': 'API_KEY=\nDEPLOY_HOOK=\nAWS_REGION=\n',
    'index.js': 'process.env.API_KEY',
    'Dockerfile': 'ARG DEPLOY_HOOK\nRUN curl $DEPLOY_HOOK',
    'README.md': 'Set AWS_REGION to your region', // prose does not count
  });
  t.after(f.cleanup);
  const [s] = audit(f.root).scopes;
  assert.deepEqual(names(s.unused), ['AWS_REGION']);
});

test('strict mode fails on unused', (t) => {
  const f = fixture({ '.env.example': 'API_KEY=\nOLD=\n', 'index.js': 'process.env.API_KEY' });
  t.after(f.cleanup);
  assert.equal(audit(f.root).ok, true);
  assert.equal(audit(f.root, { strict: true }).ok, false);
});

test('config file: ignoreVars globs, ignoreUnused, ignore paths', (t) => {
  const f = fixture({
    'envaudit.config.json': JSON.stringify({ ignoreVars: ['AWS_*'], ignoreUnused: ['DATABASE_URL'], ignore: ['scripts/**'] }),
    '.env.example': 'DATABASE_URL=\n',
    'index.js': 'process.env.AWS_ACCESS_KEY_ID; process.env.AWS_REGION',
    'scripts/seed.js': 'process.env.SEED_ONLY',
  });
  t.after(f.cleanup);
  const r = audit(f.root);
  assert.equal(r.configSource, 'envaudit.config.json');
  assert.equal(r.ok, true);
  assert.equal(r.counts.unused, 0);
});

test('config in package.json', (t) => {
  const f = fixture({
    'package.json': JSON.stringify({ name: 'x', envaudit: { ignoreVars: ['PORT'] } }),
    'index.js': 'process.env.PORT',
  });
  t.after(f.cleanup);
  const r = audit(f.root);
  assert.equal(r.configSource, 'package.json#envaudit');
  assert.equal(r.ok, true);
});

test('builtins are skipped unless disabled', (t) => {
  const f = fixture({ '.env.example': '', 'index.js': 'process.env.NODE_ENV; process.env.CI; import.meta.env.MODE' });
  t.after(f.cleanup);
  assert.equal(audit(f.root).ok, true);
  assert.deepEqual(names(audit(f.root, { builtins: false }).scopes[0].undocumented), ['CI', 'MODE', 'NODE_ENV']);
});

test('monorepo: nearest example file wins, root example is inherited', (t) => {
  const f = fixture({
    '.env.example': 'SHARED_SECRET=\n',
    'apps/web/.env.example': 'NEXT_PUBLIC_URL=\n',
    'apps/web/src/page.tsx': 'process.env.NEXT_PUBLIC_URL; process.env.SHARED_SECRET; process.env.WEB_ONLY',
    'apps/api/.env.example': 'API_PORT=\nUNUSED_IN_API=\n',
    'apps/api/main.go': 'os.Getenv("API_PORT"); os.Getenv("NEXT_PUBLIC_URL")',
    'tools/x.js': 'process.env.SHARED_SECRET',
  });
  t.after(f.cleanup);
  const r = audit(f.root);
  const byDir = Object.fromEntries(r.scopes.map((s) => [s.dir, s]));
  assert.deepEqual(Object.keys(byDir).sort(), ['', 'apps/api', 'apps/web']);
  assert.deepEqual(names(byDir['apps/web'].undocumented), ['WEB_ONLY']);
  // NEXT_PUBLIC_URL is documented for web, not for api
  assert.deepEqual(names(byDir['apps/api'].undocumented), ['NEXT_PUBLIC_URL']);
  assert.deepEqual(names(byDir['apps/api'].unused), ['UNUSED_IN_API']);
  // the root var is used in a nested app, so it's not unused
  assert.deepEqual(byDir[''].unused, []);
});

test('monorepo without a root example reports uncovered refs without failing', (t) => {
  const f = fixture({
    'apps/web/.env.example': 'A=\n',
    'apps/web/x.js': 'process.env.A',
    'scripts/deploy.js': 'process.env.DEPLOY_TOKEN',
  });
  t.after(f.cleanup);
  const r = audit(f.root);
  assert.deepEqual(names(r.uncovered), ['DEPLOY_TOKEN']);
  assert.equal(r.ok, true);
});

test('detects real secrets and duplicates in example files', (t) => {
  const f = fixture({
    '.env.example': `STRIPE_KEY=sk_live_${'x1'.repeat(14)}\nA=\nA=again\n`,
    'index.js': 'process.env.STRIPE_KEY; process.env.A',
  });
  t.after(f.cleanup);
  const r = audit(f.root);
  const [s] = r.scopes;
  assert.deepEqual(s.secrets.map((x) => [x.name, x.kind]), [['STRIPE_KEY', 'Stripe live key']]);
  assert.deepEqual(names(s.duplicates), ['A']);
  assert.equal(r.ok, false);
});

test('--example forces a single example file', (t) => {
  const f = fixture({
    'config/env.template': 'API_KEY=\n',
    'apps/a/.env.example': 'OTHER=\n',
    'apps/a/x.js': 'process.env.API_KEY',
  });
  t.after(f.cleanup);
  const r = audit(f.root, { example: 'config/env.template' });
  assert.equal(r.scopes.length, 1);
  assert.equal(r.ok, true);
});

test('sync appends undocumented vars with their location', (t) => {
  const f = fixture({
    '.env.example': '# Existing\nAPI_KEY=',
    'src/a.ts': 'process.env.API_KEY\nprocess.env.NEW_ONE\nprocess.env.NEW_ONE',
  });
  t.after(f.cleanup);
  const changes = planSync(audit(f.root));
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].added, ['NEW_ONE']);
  applySync(f.root, changes);
  assert.equal(f.read('.env.example'), '# Existing\nAPI_KEY=\n\n# used in src/a.ts:2 (+1 more)\nNEW_ONE=\n');
  assert.equal(audit(f.root).ok, true);
  assert.equal(planSync(audit(f.root)).length, 0, 'second sync is a no-op');
});

test('sync creates .env.example when missing', (t) => {
  const f = fixture({ 'main.py': 'import os\nos.getenv("SECRET_KEY")' });
  t.after(f.cleanup);
  const changes = planSync(audit(f.root));
  assert.equal(changes[0].created, true);
  applySync(f.root, changes);
  assert.match(f.read('.env.example'), /^# Environment variables used by this project\./);
  assert.match(f.read('.env.example'), /SECRET_KEY=\n$/);
});

test('sync --prune removes unused keys, including multi-line values, and keeps CRLF', (t) => {
  const f = fixture({
    '.env.example': 'KEEP=1\r\nOLD="multi\r\nline"\r\n# OPTIONAL=\r\nALSO_KEEP=\r\n',
    'x.js': 'process.env.KEEP; process.env.ALSO_KEEP',
  });
  t.after(f.cleanup);
  const changes = planSync(audit(f.root), { prune: true });
  assert.deepEqual(changes[0].removed, ['OLD']);
  applySync(f.root, changes);
  assert.equal(f.read('.env.example'), 'KEEP=1\r\n# OPTIONAL=\r\nALSO_KEEP=\r\n');
});
