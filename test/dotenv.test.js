import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDotenv, findDuplicates } from '../src/dotenv.js';
import { globToRegExp } from '../src/glob.js';
import { detectSecret } from '../src/secrets.js';

test('parses assignments, export, comments and quotes', () => {
  const { keys } = parseDotenv(
    [
      '# comment',
      'A=1',
      'export B="two words"',
      "C='single'",
      'D=value # trailing comment',
      'E=',
      '  F = spaced  ',
      '# OPTIONAL_KEY=',
      '#G=commented',
      'H="multi',
      'line"',
      'I=after',
    ].join('\r\n'),
  );
  assert.equal(keys.get('A').value, '1');
  assert.equal(keys.get('B').value, 'two words');
  assert.equal(keys.get('C').value, 'single');
  assert.equal(keys.get('D').value, 'value');
  assert.equal(keys.get('E').value, '');
  assert.equal(keys.get('F').value, 'spaced');
  assert.equal(keys.get('OPTIONAL_KEY').optional, true);
  assert.equal(keys.get('G').optional, true);
  assert.equal(keys.get('H').value, 'multi\nline');
  assert.equal(keys.get('H').line, 10);
  assert.equal(keys.get('I').line, 12);
  assert.equal(keys.get('A').optional, false);
});

test('a real assignment wins over a commented-out one', () => {
  const { keys } = parseDotenv('# KEY=old\nKEY=new');
  assert.equal(keys.get('KEY').optional, false);
  assert.equal(keys.get('KEY').value, 'new');
});

test('finds duplicates', () => {
  const { entries } = parseDotenv('A=1\nB=2\nA=3\n# B=4');
  assert.deepEqual(findDuplicates(entries), [{ name: 'A', line: 3, firstLine: 1 }]);
});

test('glob matching', () => {
  const m = (g, p) => globToRegExp(g).test(p);
  assert.ok(m('dist', 'dist/a.js'));
  assert.ok(m('dist', 'packages/x/dist/a.js'));
  assert.ok(!m('dist', 'distance/a.js'));
  assert.ok(m('src/**/*.test.ts', 'src/a/b/c.test.ts'));
  assert.ok(m('src/**/*.test.ts', 'src/c.test.ts'));
  assert.ok(!m('src/*.ts', 'src/a/b.ts'));
  assert.ok(m('*.{js,ts}', 'deep/x.ts'));
  assert.ok(m('/scripts', 'scripts/x.sh'));
  assert.ok(!m('/scripts', 'app/scripts/x.sh'));
});

test('secret detection is precise', () => {
  assert.equal(detectSecret('AKIA' + 'Z5QW7RT2LMNB4K3P'), 'AWS access key');
  assert.equal(detectSecret('AKIAIOSFODNN7EXAMPLE'), null);
  assert.equal(detectSecret('sk_live_' + 'a'.repeat(24)), 'Stripe live key');
  assert.equal(detectSecret('ghp_' + 'A'.repeat(36)), 'GitHub token');
  assert.equal(detectSecret('postgres://admin:s3cr3tP4ss@prod-db.internal:5432/app'), 'Connection string with password');
  // placeholders must not trigger
  assert.equal(detectSecret('sk_test_' + 'a'.repeat(24)), null);
  assert.equal(detectSecret('postgres://postgres:postgres@localhost:5432/app'), null);
  assert.equal(detectSecret('postgres://user:password@localhost:5432/app'), null);
  assert.equal(detectSecret('your-api-key-here'), null);
  assert.equal(detectSecret(''), null);
});
