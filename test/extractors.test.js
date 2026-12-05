import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extract, languageFor } from '../src/extractors.js';

const names = (code, file) => extract(code, file).map((r) => r.name);

test('javascript / typescript', () => {
  const code = `
    const a = process.env.API_KEY;
    const b = process.env['DB_URL'];
    const c = process.env["REDIS_URL"] ?? 'x';
    const d = import.meta.env.VITE_PUBLIC_URL;
    const e = Bun.env.BUN_THING;
    const f = Deno.env.get("DENO_THING");
    const g = process.env?.OPTIONAL_CHAIN;
    const h = process.env[\`TEMPLATE_KEY\`];
  `;
  assert.deepEqual(names(code, 'src/a.ts'), [
    'API_KEY', 'DB_URL', 'REDIS_URL', 'VITE_PUBLIC_URL', 'BUN_THING', 'DENO_THING', 'OPTIONAL_CHAIN', 'TEMPLATE_KEY',
  ]);
});

test('javascript destructuring with aliases, defaults and rest', () => {
  const code = `const {
    STRIPE_KEY,
    PORT = 3000,
    DATABASE_URL: dbUrl,
    ...rest
  } = process.env;`;
  assert.deepEqual(names(code, 'x.js'), ['STRIPE_KEY', 'PORT', 'DATABASE_URL']);
});

test('sveltekit $env/static imports', () => {
  const code = `import { PRIVATE_TOKEN, OTHER as alias } from '$env/static/private';`;
  assert.deepEqual(names(code, 'src/routes/+page.server.ts'), ['PRIVATE_TOKEN', 'OTHER']);
});

test('assignments are not reads', () => {
  const code = `process.env.SET_ME = 'x';\nif (process.env.CMP == 'y') {}\nconst fn = () => process.env.ARROW_OK;`;
  assert.deepEqual(names(code, 'x.js'), ['CMP', 'ARROW_OK']);
});

test('python', () => {
  const code = `
import os
from os import environ, getenv
a = os.environ["A"]
b = os.environ.get('B', 'default')
c = os.getenv("C")
d = environ['D']
e = getenv("E")
os.environ["WRITTEN"] = "1"
`;
  assert.deepEqual(names(code, 'app.py'), ['A', 'B', 'C', 'D', 'E']);
});

test('go, rust, ruby, php, java, c#, elixir, swift, dart, prisma', () => {
  assert.deepEqual(names('x := os.Getenv("GO_A"); y, ok := os.LookupEnv("GO_B")', 'main.go'), ['GO_A', 'GO_B']);
  assert.deepEqual(names('let a = env::var("RS_A"); let b = std::env::var_os("RS_B"); env!("RS_C"); option_env!("RS_D");', 'main.rs'), ['RS_A', 'RS_B', 'RS_C', 'RS_D']);
  assert.deepEqual(names(`ENV["RB_A"]; ENV.fetch('RB_B'); ENV.fetch("RB_C", nil)`, 'config/app.rb'), ['RB_A', 'RB_B', 'RB_C']);
  assert.deepEqual(names(`getenv('PHP_A'); $_ENV['PHP_B']; env('PHP_C', 'x');`, 'config/app.php'), ['PHP_A', 'PHP_B', 'PHP_C']);
  assert.deepEqual(names('String s = System.getenv("JAVA_A");', 'Main.java'), ['JAVA_A']);
  assert.deepEqual(names('val s = System.getenv("KT_A")', 'Main.kt'), ['KT_A']);
  assert.deepEqual(names('Environment.GetEnvironmentVariable("CS_A")', 'Program.cs'), ['CS_A']);
  assert.deepEqual(names('System.get_env("EX_A"); System.fetch_env!("EX_B")', 'config/runtime.exs'), ['EX_A', 'EX_B']);
  assert.deepEqual(names('ProcessInfo.processInfo.environment["SW_A"]', 'App.swift'), ['SW_A']);
  assert.deepEqual(names(`Platform.environment['DART_A']; String.fromEnvironment('DART_B')`, 'main.dart'), ['DART_A', 'DART_B']);
  assert.deepEqual(names('url = env("DATABASE_URL")', 'prisma/schema.prisma'), ['DATABASE_URL']);
});

test('docker compose interpolation', () => {
  const code = `
services:
  db:
    image: postgres:\${PG_VERSION:-16}
    environment:
      POSTGRES_PASSWORD: \${DB_PASSWORD:?required}
      ESCAPED: $\${NOT_A_VAR}
      BARE: $BARE_VAR
`;
  assert.deepEqual(names(code, 'docker-compose.yml'), ['PG_VERSION', 'DB_PASSWORD', 'BARE_VAR']);
  assert.deepEqual(names(code, 'compose.prod.yaml'), ['PG_VERSION', 'DB_PASSWORD', 'BARE_VAR']);
  assert.equal(languageFor('k8s/deployment.yml'), null);
});

test('spring placeholders only pick UPPER_CASE names', () => {
  const code = 'spring.datasource.url=${DB_URL}\nserver.port=${server.port:8080}\nkey=${API_KEY:default}';
  assert.deepEqual(names(code, 'src/main/resources/application.properties'), ['DB_URL', 'API_KEY']);
});

test('inline ignore comments', () => {
  const code = `
const a = process.env.KEEP;
const b = process.env.SKIP_SAME_LINE; // envaudit-ignore
// envaudit-ignore-next-line
const c = process.env.SKIP_NEXT;
const d = process.env.KEEP_TOO;
`;
  assert.deepEqual(names(code, 'x.js'), ['KEEP', 'KEEP_TOO']);
});

test('reports exact line and column', () => {
  const [r] = extract('\n\n  const x = process.env.HELLO;', 'x.js');
  assert.equal(r.line, 3);
  assert.equal(r.column, 25);
});

test('unknown file types are skipped', () => {
  assert.deepEqual(names('process.env.NOPE', 'README.md'), []);
  assert.deepEqual(names('process.env.NOPE', 'data.json'), []);
});

test('commented-out code is ignored, strings with // or # are not comments', () => {
  const js = `
// const a = process.env.LINE_COMMENT;
/* process.env.BLOCK_COMMENT
   process.env.STILL_BLOCK */
const url = "http://example.com"; const k = process.env.REAL_ONE;
const t = \`// \${process.env.IN_TEMPLATE}\`;
`;
  assert.deepEqual(names(js, 'a.js'), ['REAL_ONE', 'IN_TEMPLATE']);
  const py = `
# os.getenv("COMMENTED")
color = "#fff"; key = os.getenv("REAL_PY")
"""
os.getenv("IN_DOCSTRING_IS_STILL_A_STRING")
"""
`;
  assert.deepEqual(names(py, 'a.py'), ['REAL_PY', 'IN_DOCSTRING_IS_STILL_A_STRING']);
  const compose = 'image: app:${TAG}#notacomment\n# image: ${COMMENTED_OUT}\n';
  assert.deepEqual(names(compose, 'docker-compose.yml'), ['TAG']);
});
