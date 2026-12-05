import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main, parseArgs } from '../src/cli.js';
import { fixture, sink } from './helpers.js';

function run(args) {
  const stdout = sink();
  const stderr = sink();
  const code = main(args, { stdout, stderr });
  return { code, out: stdout.text, err: stderr.text };
}

test('parseArgs', () => {
  const o = parseArgs(['sync', 'apps/web', '--prune', '--ignore-var', 'A,B', '--ignore-var=C', '-e', 'x.env']);
  assert.equal(o.command, 'sync');
  assert.equal(o.dir, 'apps/web');
  assert.equal(o.prune, true);
  assert.deepEqual(o.ignoreVars, ['A', 'B', 'C']);
  assert.equal(o.example, 'x.env');
  assert.throws(() => parseArgs(['--nope']), /Unknown option/);
  assert.throws(() => parseArgs(['--example']), /needs a value/);
});

test('exit code 1 and readable output when vars are undocumented', (t) => {
  const f = fixture({ '.env.example': 'A=\n', 'x.js': 'process.env.A; process.env.B' });
  t.after(f.cleanup);
  const { code, out } = run([f.root, '--format', 'pretty']);
  assert.equal(code, 1);
  assert.match(out, /Undocumented \(1\)/);
  assert.match(out, /B\s+x\.js:1:28/);
  assert.doesNotMatch(out, /\x1b\[/, 'no colors when not a TTY');
});

test('exit code 0 when in sync', (t) => {
  const f = fixture({ '.env.example': 'A=\n', 'x.js': 'process.env.A' });
  t.after(f.cleanup);
  const { code, out } = run([f.root, '-f', 'pretty']);
  assert.equal(code, 0);
  assert.match(out, /All environment variables are documented/);
});

test('json output', (t) => {
  const f = fixture({ '.env.example': 'A=\n', 'x.js': 'process.env.A; process.env.B' });
  t.after(f.cleanup);
  const { code, out } = run([f.root, '--json']);
  assert.equal(code, 1);
  const j = JSON.parse(out);
  assert.equal(j.ok, false);
  assert.equal(j.scopes[0].undocumented[0].name, 'B');
  assert.deepEqual(j.scopes[0].referenced.A, [{ file: 'x.js', line: 1, column: 13 }]);
});

test('github annotations', (t) => {
  const f = fixture({ '.env.example': 'A=\nOLD=\n', 'src/x.js': 'process.env.A; process.env.B' });
  t.after(f.cleanup);
  const { out } = run([f.root, '--format', 'github']);
  assert.match(out, /^::error file=src\/x\.js,line=1,col=28,title=Undocumented env var::B is used here/m);
  assert.match(out, /^::warning file=\.env\.example,line=2,title=Unused env var::OLD/m);
});

test('sync and list commands', (t) => {
  const f = fixture({ '.env.example': 'A=\n', 'x.js': 'process.env.A; process.env.B' });
  t.after(f.cleanup);
  let r = run(['sync', f.root, '--dry-run']);
  assert.match(r.out, /\+ B/);
  assert.match(r.out, /Dry run/);
  assert.equal(f.read('.env.example'), 'A=\n');

  r = run(['sync', f.root]);
  assert.equal(r.code, 0);
  assert.match(f.read('.env.example'), /B=\n$/);

  r = run(['list', f.root, '--json']);
  assert.deepEqual(JSON.parse(r.out).map((x) => [x.name, x.documented]), [['A', true], ['B', true]]);

  r = run([f.root, '-f', 'pretty']);
  assert.equal(r.code, 0);
});

test('help and version', () => {
  assert.match(run(['--help']).out, /Usage/);
  assert.match(run(['--version']).out, /^\d+\.\d+\.\d+\n$/);
  assert.equal(run(['--bogus']).code, 2);
});
