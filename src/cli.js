import { readFileSync } from 'node:fs';
import { audit } from './analyze.js';
import { formatGithub, formatJson, formatPretty, makeColors, shouldUseColor } from './report.js';
import { applySync, planSync } from './sync.js';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const HELP = `
envaudit ${VERSION} - catch environment variable drift before it breaks prod

Usage
  envaudit [check] [dir]     Audit code against .env.example (default command)
  envaudit sync [dir]        Add undocumented variables to .env.example
  envaudit list [dir]        List every env var the code reads, and where

Options
  -e, --example <file>       Use this example file (disables monorepo detection)
      --env <file>           Local env file to compare against (default: .env)
      --strict               Also fail on unused / duplicate variables
      --ignore-var <names>   Never report these vars (comma-separated, globs ok: AWS_*)
      --no-builtins          Also report OS/CI/framework vars like NODE_ENV, CI, HOME
  -f, --format <fmt>         pretty | json | github  (auto: github on GitHub Actions)
      --json                 Shortcut for --format json
  -v, --verbose              Show every location, not just the first two
      --no-color             Disable colors (NO_COLOR is respected too)

Sync options
      --prune                Also remove unused variables from the example file
      --dry-run              Show what would change without writing

Exit codes
  0  everything is in sync
  1  problems found (undocumented vars, leaked secrets, committed .env...)
  2  usage or runtime error

Config: envaudit.config.json, .envauditrc.json, or "envaudit" in package.json
Docs:   https://github.com/your-username/envaudit
`;

export function parseArgs(argv) {
  const opts = { command: 'check', dir: '.', ignoreVars: [], color: undefined };
  const positional = [];
  const take = (i, flag) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) throw new UsageError(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let inline;
    if (a.startsWith('--') && a.includes('=')) [a, inline] = [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)];
    const val = (flag) => {
      if (inline !== undefined) return inline;
      const v = take(i, flag);
      i++;
      return v;
    };
    switch (a) {
      case '-h': case '--help': opts.help = true; break;
      case '-V': case '--version': opts.version = true; break;
      case '-e': case '--example': opts.example = val(a); break;
      case '--env': opts.env = val(a); break;
      case '--strict': opts.strict = true; break;
      case '--ignore-var': opts.ignoreVars.push(...val(a).split(',').map((s) => s.trim()).filter(Boolean)); break;
      case '--no-builtins': opts.builtins = false; break;
      case '-f': case '--format': opts.format = val(a); break;
      case '--json': opts.format = 'json'; break;
      case '-v': case '--verbose': opts.verbose = true; break;
      case '--color': opts.color = true; break;
      case '--no-color': opts.color = false; break;
      case '--prune': opts.prune = true; break;
      case '--dry-run': opts.dryRun = true; break;
      default:
        if (a.startsWith('-')) throw new UsageError(`Unknown option: ${a}`);
        positional.push(a);
    }
  }
  if (positional.length && ['check', 'sync', 'list', 'help'].includes(positional[0])) opts.command = positional.shift();
  if (positional.length > 1) throw new UsageError(`Unexpected argument: ${positional[1]}`);
  if (positional.length) opts.dir = positional[0];
  if (opts.command === 'help') opts.help = true;
  if (opts.format && !['pretty', 'json', 'github'].includes(opts.format)) throw new UsageError(`Unknown format: ${opts.format}`);
  return opts;
}

class UsageError extends Error {}

/**
 * @param {string[]} argv
 * @param {{ stdout?: NodeJS.WriteStream, stderr?: NodeJS.WriteStream }} io
 * @returns {number} exit code
 */
export function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    stderr.write(`envaudit: ${e.message}\nRun "envaudit --help" for usage.\n`);
    return 2;
  }
  if (opts.help) return stdout.write(HELP.trimStart()), 0;
  if (opts.version) return stdout.write(`${VERSION}\n`), 0;

  const color = shouldUseColor(stdout, opts.color);
  const c = makeColors(color);
  const format = opts.format ?? (process.env.GITHUB_ACTIONS === 'true' ? 'github' : 'pretty');

  let result;
  try {
    result = audit(opts.dir, {
      example: opts.example,
      env: opts.env,
      strict: opts.strict,
      builtins: opts.builtins,
      ignoreVars: opts.ignoreVars,
    });
  } catch (e) {
    stderr.write(`envaudit: ${e.message}\n`);
    return 2;
  }

  if (opts.command === 'list') return list(result, { stdout, format, c });
  if (opts.command === 'sync') return sync(result, { stdout, c, prune: opts.prune, dryRun: opts.dryRun });

  if (format === 'json') stdout.write(formatJson(result));
  else {
    if (format === 'github') stdout.write(formatGithub(result));
    stdout.write(formatPretty(result, { color, verbose: opts.verbose }));
  }
  return result.ok ? 0 : 1;
}

function list(result, { stdout, format, c }) {
  const rows = [];
  for (const s of result.scopes) {
    const inheritedDocs = result.scopes.filter((t) => t.dir === '' || s.dir.startsWith(t.dir + '/'));
    for (const [name, refs] of s.refs) {
      const documented = s.documented.has(name) || inheritedDocs.some((t) => t.documented.has(name));
      rows.push({ name, scope: s.dir, documented, refs });
    }
  }
  for (const u of result.uncovered) rows.push({ name: u.name, scope: null, documented: false, refs: u.refs });
  rows.sort((a, b) => a.name.localeCompare(b.name) || String(a.scope).localeCompare(String(b.scope)));

  if (format === 'json') {
    stdout.write(JSON.stringify(rows, null, 2) + '\n');
    return 0;
  }
  if (!rows.length) {
    stdout.write('No environment variable references found.\n');
    return 0;
  }
  const multi = result.scopes.length > 1;
  const w = Math.min(Math.max(...rows.map((r) => r.name.length)) + 2, 40);
  for (const r of rows) {
    const mark = r.documented ? c.green('✔') : c.red('✖');
    const scope = multi ? c.gray(`[${r.scope ?? 'uncovered'}] `) : '';
    const where = r.refs.slice(0, 3).map((l) => `${l.file}:${l.line}`).join(', ');
    const more = r.refs.length > 3 ? c.gray(` +${r.refs.length - 3}`) : '';
    stdout.write(`${mark} ${r.name.padEnd(w)}${scope}${c.gray(where)}${more}\n`);
  }
  const undoc = rows.filter((r) => !r.documented).length;
  stdout.write(`\n${rows.length} variables, ${undoc ? c.red(`${undoc} undocumented`) : c.green('all documented')}\n`);
  return 0;
}

function sync(result, { stdout, c, prune, dryRun }) {
  const changes = planSync(result, { prune });
  if (!changes.length) {
    stdout.write(c.green('✔ Example files are already in sync.\n'));
    return 0;
  }
  for (const ch of changes) {
    stdout.write(`${c.bold(ch.file)}${ch.created ? c.gray(' (new file)') : ''}\n`);
    for (const n of ch.added) stdout.write(`  ${c.green('+')} ${n}\n`);
    for (const n of ch.removed) stdout.write(`  ${c.red('-')} ${n}\n`);
  }
  if (dryRun) {
    stdout.write(c.gray('\nDry run: nothing was written.\n'));
    return 0;
  }
  applySync(result.root, changes);
  const added = changes.reduce((n, ch) => n + ch.added.length, 0);
  const removed = changes.reduce((n, ch) => n + ch.removed.length, 0);
  stdout.write(c.green(`\n✔ Updated ${changes.length} file${changes.length === 1 ? '' : 's'}: ${added} added, ${removed} removed.\n`));
  if (added) stdout.write(c.gray('  Fill in placeholder values or add a short comment describing each new variable.\n'));
  return 0;
}
