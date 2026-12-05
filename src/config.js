import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Variables set by the OS, shells, CI providers and frameworks. Nobody puts
// these in .env.example, so we never report them as undocumented.
export const BUILTIN_VARS = [
  // OS / shell
  'PATH', 'HOME', 'USER', 'USERNAME', 'LOGNAME', 'PWD', 'OLDPWD', 'SHELL', 'TERM', 'LANG',
  'LC_ALL', 'TZ', 'TMPDIR', 'TEMP', 'TMP', 'HOSTNAME', 'EDITOR', 'VISUAL', 'PAGER',
  'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'PROGRAMFILES', 'SYSTEMROOT', 'COMSPEC', 'WINDIR',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR',
  'NO_COLOR', 'FORCE_COLOR', 'COLORTERM', 'TERM_PROGRAM', 'COLUMNS', 'LINES',
  // runtimes
  'NODE_ENV', 'NODE_OPTIONS', 'NODE_DEBUG', 'npm_lifecycle_event', 'npm_package_version',
  'npm_config_user_agent', 'PYTHONPATH', 'VIRTUAL_ENV', 'GOPATH', 'GOROOT', 'CARGO_MANIFEST_DIR',
  'CARGO_PKG_VERSION', 'CARGO_PKG_NAME', 'CARGO_PKG_AUTHORS', 'CARGO_PKG_DESCRIPTION', 'OUT_DIR',
  'JAVA_HOME', 'RUBYOPT', 'RAILS_ENV', 'RACK_ENV', 'MIX_ENV',
  // CI
  'CI', 'GITHUB_ACTIONS', 'GITHUB_SHA', 'GITHUB_REF', 'GITHUB_REPOSITORY', 'GITHUB_WORKSPACE',
  'GITHUB_RUN_ID', 'GITHUB_EVENT_NAME', 'GITLAB_CI', 'CIRCLECI', 'BUILDKITE',
  'VERCEL', 'VERCEL_ENV', 'VERCEL_URL', 'NETLIFY', 'RENDER', 'RAILWAY_ENVIRONMENT', 'FLY_APP_NAME',
  // Vite / Astro built-ins on import.meta.env
  'MODE', 'DEV', 'PROD', 'SSR', 'BASE_URL',
];

export const CONFIG_FILES = ['envaudit.config.json', '.envauditrc.json', '.envauditrc'];

/**
 * @typedef {Object} Config
 * @property {string[]} ignoreVars    variable names or globs (e.g. `AWS_*`) to never report
 * @property {string[]} ignoreUnused  example vars that are used by libraries, not your code
 * @property {string[]} ignore        path globs to skip while scanning
 * @property {string|null} example    force a single example file (disables monorepo mode)
 * @property {string} env             local env file name to compare against (default `.env`)
 * @property {boolean} strict         fail on unused variables too
 * @property {boolean} builtins       skip well-known OS/CI/framework variables (default true)
 */

/** @returns {Config} */
export function defaultConfig() {
  return {
    ignoreVars: [],
    ignoreUnused: [],
    ignore: [],
    example: null,
    env: '.env',
    strict: false,
    builtins: true,
  };
}

export function loadConfig(root) {
  const cfg = defaultConfig();
  let fileCfg = null;
  let source = null;
  for (const name of CONFIG_FILES) {
    const p = join(root, name);
    if (existsSync(p)) {
      fileCfg = parseJson(readFileSync(p, 'utf8'), p);
      source = name;
      break;
    }
  }
  if (!fileCfg) {
    const pkgPath = join(root, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
        if (pkg.envaudit) {
          fileCfg = pkg.envaudit;
          source = 'package.json#envaudit';
        }
      } catch {
        /* a broken package.json is not our problem */
      }
    }
  }
  if (fileCfg) Object.assign(cfg, pick(fileCfg));
  return { config: cfg, source };
}

function pick(obj) {
  const out = {};
  for (const k of ['ignoreVars', 'ignoreUnused', 'ignore']) if (Array.isArray(obj[k])) out[k] = obj[k].map(String);
  if (typeof obj.example === 'string') out.example = obj.example;
  if (typeof obj.env === 'string') out.env = obj.env;
  if (typeof obj.strict === 'boolean') out.strict = obj.strict;
  if (typeof obj.builtins === 'boolean') out.builtins = obj.builtins;
  return out;
}

function parseJson(text, path) {
  try {
    // tolerate // comments in config files
    return JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''));
  } catch (e) {
    throw new Error(`Could not parse ${path}: ${e.message}`);
  }
}

/** Build a predicate from names/globs like `AWS_*`. */
export function nameMatcher(patterns) {
  const exact = new Set();
  const res = [];
  for (const p of patterns) {
    if (/[*?]/.test(p)) res.push(new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`));
    else exact.add(p);
  }
  return (name) => exact.has(name) || res.some((r) => r.test(name));
}
