import { existsSync, readFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { BUILTIN_VARS, loadConfig, nameMatcher } from './config.js';
import { parseDotenv, findDuplicates } from './dotenv.js';
import { extract, languageFor } from './extractors.js';
import { listFiles, readText, gitStatusOf } from './scan.js';
import { detectSecret } from './secrets.js';

const EXAMPLE_FILE = /^(?:\.env(?:\.[\w-]+)*\.(?:example|sample|template|dist)|(?:example|sample)\.env)$/i;
const EXAMPLE_PRIORITY = ['.env.example', '.env.sample', '.env.template', '.env.dist'];
const ENV_LIKE = /(^|\/)\.env(\.[\w.-]+)?$|\.env$/i;
const PROSE = /\.(md|mdx|markdown|txt|rst|adoc|html?)$/i;
const UPPER_TOKEN = /\b[A-Z_][A-Z0-9_]{2,}\b/g;

/**
 * @typedef {{ file: string, line: number, column: number }} Location
 * @typedef {Object} Scope
 * @property {string} dir               directory relative to root ('' = root)
 * @property {string[]} exampleFiles     example files in this directory
 * @property {string|null} envFile       local env file, if it exists
 * @property {Map<string, Location[]>} refs
 * @property {Map<string, {file: string, line: number, optional: boolean, value: string}>} documented
 * @property {{name: string, refs: Location[]}[]} undocumented
 * @property {{name: string, file: string, line: number}[]} unused
 * @property {string[]} missingLocal
 * @property {{name: string, file: string, line: number, firstLine: number}[]} duplicates
 * @property {{name: string, file: string, line: number, kind: string}[]} secrets
 * @property {'tracked'|'untracked'|'ignored'|null} envGitStatus
 */

/**
 * Run a full audit of a project.
 * @param {string} rootDir
 * @param {Partial<import('./config.js').Config>} [overrides]
 */
export function audit(rootDir, overrides = {}) {
  const root = resolve(rootDir);
  const { config: fileConfig, source: configSource } = loadConfig(root);
  const config = { ...fileConfig, ...stripUndefined(overrides) };
  config.ignoreVars = [...fileConfig.ignoreVars, ...(overrides.ignoreVars ?? [])];

  const skipVar = nameMatcher([...config.ignoreVars, ...(config.builtins ? BUILTIN_VARS : [])]);
  const skipUnused = nameMatcher([...config.ignoreVars, ...config.ignoreUnused]);

  const files = listFiles(root, { ignore: config.ignore });

  // 1. Find example files and build scopes (one per directory holding an example)
  let examplePaths;
  if (config.example) {
    examplePaths = [config.example.replace(/\\/g, '/').replace(/^\.\//, '')];
  } else {
    examplePaths = files.filter((f) => EXAMPLE_FILE.test(posix.basename(f)));
    // example files are sometimes gitignored by an over-broad `.env*` rule
    for (const name of EXAMPLE_PRIORITY) {
      if (!examplePaths.includes(name) && existsSync(join(root, name))) examplePaths.push(name);
    }
  }

  /** @type {Map<string, Scope>} */
  const scopes = new Map();
  const getScope = (dir) => {
    if (!scopes.has(dir)) {
      scopes.set(dir, {
        dir, exampleFiles: [], envFile: null, refs: new Map(), documented: new Map(),
        undocumented: [], unused: [], missingLocal: [], duplicates: [], secrets: [], envGitStatus: null,
      });
    }
    return scopes.get(dir);
  };
  for (const p of examplePaths) {
    const dir = config.example ? '' : dirOf(p);
    getScope(dir).exampleFiles.push(p);
  }
  // no example anywhere: everything belongs to a root scope with nothing documented
  if (scopes.size === 0) getScope('');
  for (const s of scopes.values()) s.exampleFiles.sort(byPriority);

  const scopeDirs = [...scopes.keys()].sort((a, b) => b.length - a.length);
  const scopeFor = (file) => scopeDirs.find((d) => d === '' || file === d || file.startsWith(d + '/'));
  const ancestorsOf = (dir) => scopeDirs.filter((d) => d !== dir && (d === '' || dir.startsWith(d + '/')));

  // 2. Parse example files
  for (const s of scopes.values()) {
    for (const ex of s.exampleFiles) {
      const text = readText(join(root, ex));
      if (text == null) continue;
      const { entries, keys } = parseDotenv(text);
      for (const [name, e] of keys) {
        const prev = s.documented.get(name);
        if (!prev || (prev.optional && !e.optional)) {
          s.documented.set(name, { file: ex, line: e.line, optional: e.optional, value: e.value });
        }
      }
      for (const d of findDuplicates(entries)) s.duplicates.push({ ...d, file: ex });
      for (const e of entries) {
        const kind = detectSecret(e.value);
        if (kind) s.secrets.push({ name: e.name, file: ex, line: e.line, kind });
      }
    }
  }

  // 3. Scan source files
  /** @type {Map<string, Location[]>} refs outside every scope (monorepo without root example) */
  const uncoveredRefs = new Map();
  /** uppercase tokens mentioned anywhere under a scope dir, used to soften "unused" */
  const mentions = new Map([...scopes.keys()].map((d) => [d, new Set()]));
  const examples = new Set(examplePaths);
  let scanned = 0;

  for (const file of files) {
    if (examples.has(file) || ENV_LIKE.test(file)) continue;
    const lang = languageFor(file);
    const prose = PROSE.test(file);
    const scopeDir = scopeFor(file);
    if (!lang && (prose || scopeDir === undefined)) continue;
    const text = readText(join(root, file));
    if (text == null) continue;

    if (lang) {
      scanned++;
      const target = scopeDir !== undefined ? scopes.get(scopeDir).refs : uncoveredRefs;
      for (const r of extract(text, file)) {
        if (skipVar(r.name)) continue;
        if (!target.has(r.name)) target.set(r.name, []);
        target.get(r.name).push({ file, line: r.line, column: r.column });
      }
    }
    if (!prose) {
      const tokens = text.match(UPPER_TOKEN);
      if (tokens) {
        for (const [dir, set] of mentions) {
          if (dir === '' || file.startsWith(dir + '/')) for (const t of tokens) set.add(t);
        }
      }
    }
  }

  // 4. Compare
  for (const s of scopes.values()) {
    const inherited = ancestorsOf(s.dir).map((d) => scopes.get(d).documented);
    const isDocumented = (name) => s.documented.has(name) || inherited.some((m) => m.has(name));

    for (const [name, refs] of s.refs) {
      if (!isDocumented(name)) s.undocumented.push({ name, refs });
    }

    // used anywhere in this scope's subtree (nested scopes included)
    const usedBelow = new Set();
    for (const t of scopes.values()) {
      if (t.dir === s.dir || s.dir === '' || t.dir.startsWith(s.dir + '/')) for (const n of t.refs.keys()) usedBelow.add(n);
    }
    for (const [name, d] of s.documented) {
      if (d.optional || usedBelow.has(name) || skipUnused(name) || (config.builtins && BUILTIN_VARS.includes(name))) continue;
      if (mentions.get(s.dir)?.has(name)) continue; // referenced in a config/script we don't parse
      s.unused.push({ name, file: d.file, line: d.line });
    }

    // local .env
    const envRel = posix.join(s.dir || '.', config.env).replace(/^\.\//, '');
    if (s.exampleFiles.length && existsSync(join(root, envRel))) {
      s.envFile = envRel;
      const local = parseDotenv(readFileSync(join(root, envRel), 'utf8')).keys;
      for (const [name, d] of s.documented) {
        if (!d.optional && (!local.has(name) || local.get(name).optional)) s.missingLocal.push(name);
      }
      s.envGitStatus = gitStatusOf(root, envRel);
    }

    s.undocumented.sort(byName);
    s.unused.sort(byName);
    s.missingLocal.sort();
  }

  const uncovered = [...uncoveredRefs].map(([name, refs]) => ({ name, refs })).sort(byName);
  const list = [...scopes.values()].sort((a, b) => a.dir.localeCompare(b.dir));

  const counts = {
    undocumented: sum(list, (s) => s.undocumented.length),
    unused: sum(list, (s) => s.unused.length),
    missingLocal: sum(list, (s) => s.missingLocal.length),
    duplicates: sum(list, (s) => s.duplicates.length),
    secrets: sum(list, (s) => s.secrets.length),
    committedEnv: list.filter((s) => s.envGitStatus === 'tracked').length,
    exposedEnv: list.filter((s) => s.envGitStatus === 'untracked').length,
    uncovered: uncovered.length,
  };
  const errors = counts.undocumented + counts.secrets + counts.committedEnv;
  const warnings = counts.unused + counts.duplicates + counts.exposedEnv;
  const ok = errors === 0 && (!config.strict || warnings === 0);

  return { root, config, configSource, filesScanned: scanned, scopes: list, uncovered, counts, ok };
}

function dirOf(p) {
  const d = posix.dirname(p);
  return d === '.' ? '' : d;
}

function byPriority(a, b) {
  const pa = EXAMPLE_PRIORITY.indexOf(posix.basename(a));
  const pb = EXAMPLE_PRIORITY.indexOf(posix.basename(b));
  return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb) || a.localeCompare(b);
}

function byName(a, b) {
  return a.name.localeCompare(b.name);
}

function sum(arr, f) {
  return arr.reduce((n, x) => n + f(x), 0);
}

function stripUndefined(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}
