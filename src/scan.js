import { execFileSync } from 'node:child_process';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { makeMatcher } from './glob.js';

export const DEFAULT_IGNORE_DIRS = [
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'target', 'vendor',
  '.next', '.nuxt', '.svelte-kit', '.output', '.turbo', '.cache', '.parcel-cache',
  'coverage', '.venv', 'venv', '__pycache__', '.tox', '.mypy_cache', '.pytest_cache',
  '.gradle', '.idea', '.vscode', 'bin/Debug', 'bin/Release', 'obj', '_build',
  'Pods', '.dart_tool', '.terraform',
];

const MAX_FILE_BYTES = 1024 * 1024; // skip minified bundles and other huge files

/**
 * List files under `root`. Uses `git ls-files` when available so .gitignore
 * is respected exactly; falls back to a directory walk with sane defaults.
 * @returns {string[]} paths relative to root, with forward slashes
 */
export function listFiles(root, { ignore = [] } = {}) {
  const isIgnored = makeMatcher([...DEFAULT_IGNORE_DIRS, ...ignore]);
  let files = gitFiles(root);
  if (!files) files = walk(root, isIgnored);
  return files.filter((f) => !isIgnored(f)).sort();
}

function gitFiles(root) {
  try {
    const out = execFileSync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--deduplicate'],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 },
    );
    return out.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

function walk(root, isIgnored) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (isIgnored(rel)) continue;
      if (e.isDirectory()) stack.push(rel);
      else if (e.isFile()) out.push(rel);
    }
  }
  return out;
}

/** Read a text file, or return null for binary / huge / unreadable files. */
export function readText(absPath) {
  try {
    const st = statSync(absPath);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
    const buf = readFileSync(absPath);
    if (buf.subarray(0, 8000).includes(0)) return null; // binary
    return buf.toString('utf8');
  } catch {
    return null;
  }
}

export function toPosix(p) {
  return p.split(sep).join('/');
}

export function rel(from, to) {
  return toPosix(relative(from, to));
}

function git(root, args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

/**
 * Git status of a file: 'tracked' (committed - bad for .env!), 'ignored',
 * 'untracked' (not ignored, one `git add .` away from a leak) or null if
 * root is not inside a git repository.
 */
export function gitStatusOf(root, relPath) {
  if (git(root, ['rev-parse', '--is-inside-work-tree']) === null) return null;
  const tracked = git(root, ['ls-files', '--', relPath]);
  if (tracked && tracked.trim()) return 'tracked';
  const ignored = git(root, ['check-ignore', '-q', '--', relPath]);
  return ignored !== null ? 'ignored' : 'untracked';
}
