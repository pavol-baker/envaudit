// A small, forgiving .env parser that keeps line numbers and recognises
// commented-out keys (`# SENTRY_DSN=`) as "documented but optional".

const KEY_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/;
const COMMENTED_KEY_LINE = /^\s*#+\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

/**
 * @typedef {{ name: string, value: string, line: number, endLine: number, optional: boolean }} EnvEntry
 * @param {string} text
 * @returns {{ entries: EnvEntry[], keys: Map<string, EnvEntry> }}
 */
export function parseDotenv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  /** @type {EnvEntry[]} */
  const entries = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const m = KEY_LINE.exec(raw);
    if (m) {
      const name = m[1];
      let rest = m[2];
      const startLine = i + 1;
      let value;
      const q = rest[0];
      if (q === '"' || q === "'" || q === '`') {
        // quoted value, possibly spanning multiple lines
        let body = rest.slice(1);
        let close = findClosingQuote(body, q);
        while (close === -1 && i + 1 < lines.length) {
          i++;
          body += '\n' + lines[i];
          close = findClosingQuote(body, q);
        }
        value = close === -1 ? body : body.slice(0, close);
        if (q === '"') value = value.replace(/\\n/g, '\n').replace(/\\"/g, '"');
      } else {
        value = rest.replace(/\s+#.*$/, '').trim();
      }
      entries.push({ name, value, line: startLine, endLine: i + 1, optional: false });
      continue;
    }
    const c = COMMENTED_KEY_LINE.exec(raw);
    if (c) {
      entries.push({ name: c[1], value: c[2].trim(), line: i + 1, endLine: i + 1, optional: true });
    }
  }

  /** @type {Map<string, EnvEntry>} */
  const keys = new Map();
  for (const e of entries) {
    const prev = keys.get(e.name);
    // a real assignment wins over a commented-out one
    if (!prev || (prev.optional && !e.optional)) keys.set(e.name, e);
  }
  return { entries, keys };
}

function findClosingQuote(s, q) {
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && q === '"') {
      i++;
      continue;
    }
    if (s[i] === q) return i;
  }
  return -1;
}

/** Find duplicate (non-optional) keys, a common copy-paste bug. */
export function findDuplicates(entries) {
  const seen = new Map();
  const dups = [];
  for (const e of entries) {
    if (e.optional) continue;
    if (seen.has(e.name)) dups.push({ name: e.name, line: e.line, firstLine: seen.get(e.name) });
    else seen.set(e.name, e.line);
  }
  return dups;
}
