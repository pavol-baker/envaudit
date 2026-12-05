import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Create a throwaway project from a { 'path': 'content' } map. */
export function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'envaudit-'));
  for (const [p, content] of Object.entries(files)) {
    const abs = join(root, p);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return {
    root,
    read: (p) => readFileSync(join(root, p), 'utf8'),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** Collects writes like a stream. */
export function sink() {
  let data = '';
  return { isTTY: false, write: (s) => ((data += s), true), get text() { return data; } };
}
