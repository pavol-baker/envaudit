// Language-aware extraction of environment variable references.
// Each language has a list of regexes with a named group `name`.
// Matches that are assignments (`process.env.X = 1`) are skipped.

const N = '(?<name>[A-Za-z_][A-Za-z0-9_]*)';
const UPPER_N = '(?<name>[A-Z_][A-Z0-9_]*)';
const Q = `(?<q>['"\`])`;
const QN = `${Q}${N}\\k<q>`; // quoted name, same quote on both sides
const DQN = `"${N}"`;

const JS_OBJECTS = String.raw`(?:process\.env|import\.meta\.env|Bun\.env)`;

/** @type {Record<string, { test: (path: string) => boolean, patterns: RegExp[], custom?: Function[] }>} */
export const LANGUAGES = {
  javascript: {
    comments: 'c',
    test: ext(['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'vue', 'svelte', 'astro']),
    patterns: [
      re(String.raw`\b${JS_OBJECTS}\??\.${N}\b`),
      re(String.raw`\b${JS_OBJECTS}\??\.?\[\s*${QN}\s*\]`),
      re(String.raw`\bDeno\.env\.get\(\s*${QN}`),
    ],
    custom: [jsDestructuring, svelteKitEnvImports],
  },
  python: {
    comments: 'hash',
    test: ext(['py', 'pyi']),
    patterns: [
      re(String.raw`\b(?:os\.)?environ\s*\[\s*${QN}\s*\]`),
      re(String.raw`\b(?:os\.)?environ\.(?:get|pop|setdefault)\(\s*${QN}`),
      re(String.raw`\b(?:os\.)?getenv\(\s*${QN}`),
    ],
  },
  go: {
    comments: 'c',
    test: ext(['go']),
    patterns: [re(String.raw`\bos\.(?:Getenv|LookupEnv)\(\s*${DQN}`)],
  },
  rust: {
    comments: 'c',
    test: ext(['rs']),
    patterns: [
      re(String.raw`\b(?:std::)?env::var(?:_os)?\(\s*${DQN}`),
      re(String.raw`\b(?:option_)?env!\(\s*${DQN}`),
      re(String.raw`\bdotenvy?::var\(\s*${DQN}`),
    ],
  },
  ruby: {
    comments: 'hash',
    test: (p) => ext(['rb', 'rake', 'erb', 'ru'])(p) || /(^|\/)(Gemfile|Rakefile)$/.test(p),
    patterns: [
      re(String.raw`\bENV\s*\[\s*${QN}\s*\]`),
      re(String.raw`\bENV\.(?:fetch|key\?|has_key\?|include\?)\(?\s*${QN}`),
    ],
  },
  php: {
    comments: 'php',
    test: ext(['php']),
    patterns: [
      re(String.raw`\bgetenv\(\s*${QN}`),
      re(String.raw`\$_ENV\s*\[\s*${QN}\s*\]`),
      re(String.raw`\benv\(\s*${QN}`), // Laravel
    ],
  },
  jvm: {
    comments: 'c',
    test: ext(['java', 'kt', 'kts', 'scala', 'groovy', 'gradle']),
    patterns: [re(String.raw`\bSystem\.getenv\(\s*${DQN}`)],
  },
  spring: {
    comments: 'hash',
    // Spring placeholders: only UPPER_CASE names are treated as env vars
    test: (p) => /\.properties$/.test(p) || /(^|\/)application[^/]*\.ya?ml$/.test(p),
    patterns: [re(String.raw`\$\{${UPPER_N}(?::[^}]*)?\}`)],
  },
  csharp: {
    comments: 'c',
    test: ext(['cs', 'fs', 'vb']),
    patterns: [re(String.raw`\bEnvironment\.GetEnvironmentVariable\(\s*${DQN}`)],
  },
  elixir: {
    comments: 'hash',
    test: ext(['ex', 'exs']),
    patterns: [re(String.raw`\bSystem\.(?:get_env|fetch_env!?)\(\s*${DQN}`)],
  },
  swift: {
    comments: 'c',
    test: ext(['swift']),
    patterns: [re(String.raw`\bProcessInfo\.processInfo\.environment\[\s*${DQN}\s*\]`)],
  },
  dart: {
    comments: 'c',
    test: ext(['dart']),
    patterns: [
      re(String.raw`\bPlatform\.environment\[\s*${QN}\s*\]`),
      re(String.raw`\b(?:String|int|bool)\.fromEnvironment\(\s*${QN}`),
    ],
  },
  prisma: {
    comments: 'c',
    test: ext(['prisma']),
    patterns: [re(String.raw`\benv\(\s*${DQN}\s*\)`)],
  },
  compose: {
    comments: 'hash',
    test: (p) => /(^|\/)(docker-)?compose[^/]*\.ya?ml$/.test(p),
    patterns: [
      re(String.raw`(?<!\$)\$\{${N}(?:[:?+-][^}]*)?\}`),
      re(String.raw`(?<!\$)\$${UPPER_N}\b`),
    ],
  },
};

function ext(list) {
  const set = new Set(list);
  return (p) => {
    const i = p.lastIndexOf('.');
    return i !== -1 && set.has(p.slice(i + 1).toLowerCase());
  };
}

function re(src) {
  return new RegExp(src, 'gd'); // d = match indices, for exact columns
}

/** Returns the language key for a path, or null if we don't extract from it. */
export function languageFor(relPath) {
  const p = relPath.replace(/\\/g, '/');
  for (const [key, lang] of Object.entries(LANGUAGES)) {
    if (lang.test(p)) return key;
  }
  return null;
}

/**
 * @typedef {{ name: string, line: number, column: number }} Reference
 * @param {string} text
 * @param {string} relPath
 * @returns {Reference[]}
 */
export function extract(text, relPath) {
  const key = languageFor(relPath);
  if (!key) return [];
  const lang = LANGUAGES[key];
  const lineStarts = computeLineStarts(text);
  const lines = text.split('\n'); // original lines, for ignore comments
  const code = maskComments(text, lang.comments, key);
  /** @type {Reference[]} */
  const refs = [];
  const seen = new Set();

  const push = (name, index) => {
    const line = lineAt(lineStarts, index);
    if (isIgnored(lines, line)) return;
    const id = `${name}:${index}`;
    if (seen.has(id)) return;
    seen.add(id);
    refs.push({ name, line, column: index - lineStarts[line - 1] + 1 });
  };

  for (const pattern of lang.patterns) {
    pattern.lastIndex = 0;
    let m;
    while ((m = pattern.exec(code))) {
      const after = code.slice(pattern.lastIndex, pattern.lastIndex + 8);
      if (/^\s*=(?![=>])/.test(after)) continue; // assignment, not a read
      push(m.groups.name, m.indices.groups.name[0]);
    }
  }
  for (const fn of lang.custom ?? []) {
    for (const { name, index } of fn(code)) push(name, index);
  }

  refs.sort((a, b) => a.line - b.line || a.column - b.column);
  return refs;
}

// const { API_KEY, DB_URL: dbUrl, PORT = 3000, ...rest } = process.env
function* jsDestructuring(text) {
  const r = new RegExp(String.raw`(?:const|let|var)\s*\{([^}]*)\}\s*=\s*${JS_OBJECTS}\b(?!\s*\.)`, 'g');
  let m;
  while ((m = r.exec(text))) {
    const bodyStart = m.index + m[0].indexOf('{') + 1;
    yield* namesInBraces(m[1], bodyStart);
  }
}

// import { API_KEY } from '$env/static/private'
function* svelteKitEnvImports(text) {
  const r = /import\s*\{([^}]*)\}\s*from\s*['"]\$env\/static\/(?:private|public)['"]/g;
  let m;
  while ((m = r.exec(text))) {
    const bodyStart = m.index + m[0].indexOf('{') + 1;
    yield* namesInBraces(m[1].replace(/\bas\s+\w+/g, (s) => ' '.repeat(s.length)), bodyStart);
  }
}

function* namesInBraces(body, offset) {
  let pos = 0;
  for (const part of body.split(',')) {
    const nm = /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(part);
    if (nm && !part.trim().startsWith('...')) {
      yield { name: nm[1], index: offset + pos + part.indexOf(nm[1]) };
    }
    pos += part.length + 1;
  }
}

/**
 * Replace comment contents with spaces (keeping newlines, so positions are
 * unchanged) so commented-out code isn't reported. String-aware, so that
 * `"http://x"` or `"#fff"` are left alone. Deliberately simple: single/double
 * quoted strings end at a newline, so a mis-detected quote can't swallow a file.
 */
export function maskComments(text, style, lang) {
  if (!style) return text;
  const slash = style === 'c' || style === 'php';
  const hash = style === 'hash' || style === 'php';
  const quotes = lang === 'rust' ? '"' : lang === 'go' || lang === 'javascript' ? `'"\`` : `'"`;
  const out = text.split('');
  const n = text.length;
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  };
  const lineEnd = (from) => {
    const e = text.indexOf('\n', from);
    return e === -1 ? n : e;
  };
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (quotes.includes(ch)) {
      if (lang === 'python' && text.startsWith(ch.repeat(3), i)) {
        // triple-quoted string
        const end = text.indexOf(ch.repeat(3), i + 3);
        i = end === -1 ? n : end + 3;
        continue;
      }
      let j = i + 1;
      while (j < n && text[j] !== ch) {
        if (text.charCodeAt(j) === 92) j++; // backslash escape
        else if (text[j] === '\n' && ch !== '`') break;
        j++;
      }
      i = j + 1;
      continue;
    }
    if (slash && ch === '/' && text[i + 1] === '/') {
      const e = lineEnd(i);
      blank(i, e);
      i = e;
      continue;
    }
    if (slash && ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    // in YAML a `#` only starts a comment at line start or after whitespace
    if (hash && ch === '#' && (lang !== 'compose' || i === 0 || /\s/.test(text[i - 1]))) {
      const e = lineEnd(i);
      blank(i, e);
      i = e;
      continue;
    }
    i++;
  }
  return out.join('');
}

function computeLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineAt(starts, index) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function isIgnored(lines, line) {
  const cur = lines[line - 1] ?? '';
  if (/envaudit-ignore(?!-next-line)/.test(cur)) return true;
  const prev = lines[line - 2] ?? '';
  return /envaudit-ignore-next-line/.test(prev);
}
