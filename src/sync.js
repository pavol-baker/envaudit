import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDotenv } from './dotenv.js';

/**
 * Plan the edits needed to bring example files in sync with the code.
 * Pure: returns a list of file changes, writes nothing.
 * @param {ReturnType<import('./analyze.js').audit>} result
 * @param {{ prune?: boolean }} opts
 * @returns {{ file: string, created: boolean, added: string[], removed: string[], content: string }[]}
 */
export function planSync(result, { prune = false } = {}) {
  const changes = [];
  for (const s of result.scopes) {
    const target = s.exampleFiles[0] ?? (s.dir ? `${s.dir}/.env.example` : '.env.example');
    const abs = join(result.root, target);
    const exists = existsSync(abs);
    let text = exists ? readFileSync(abs, 'utf8') : '';
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const removed = [];

    if (prune && s.unused.length) {
      // only prune from the target file; unused keys in other example files are reported, not touched
      const unused = new Set(s.unused.filter((u) => u.file === target).map((u) => u.name));
      const { entries } = parseDotenv(text);
      const drop = new Set();
      for (const e of entries) {
        if (e.optional || !unused.has(e.name)) continue;
        for (let l = e.line; l <= e.endLine; l++) drop.add(l);
        removed.push(e.name);
      }
      text = text
        .split(/\r?\n/)
        .filter((_, i) => !drop.has(i + 1))
        .join(eol);
    }

    const added = s.undocumented.map((u) => u.name);
    if (added.length) {
      const block = [];
      if (!exists) block.push('# Environment variables used by this project.', '# Copy this file to .env and fill in the values.', '');
      for (const u of s.undocumented) {
        const first = u.refs[0];
        const where = `${first.file}:${first.line}`;
        block.push(`# used in ${where}${u.refs.length > 1 ? ` (+${u.refs.length - 1} more)` : ''}`);
        block.push(`${u.name}=`);
      }
      if (text && !/\r?\n$/.test(text)) text += eol;
      if (text && !/(\r?\n){2}$/.test(text)) text += eol;
      text += block.join(eol) + eol;
    }

    if (added.length || removed.length) {
      changes.push({ file: target, created: !exists, added, removed: [...new Set(removed)], content: text });
    }
  }
  return changes;
}

export function applySync(root, changes) {
  for (const ch of changes) writeFileSync(join(root, ch.file), ch.content, 'utf8');
}
