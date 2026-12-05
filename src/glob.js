// Tiny glob -> RegExp converter. Supports `**`, `*`, `?` and `{a,b}`.
// Patterns without a slash match against any path segment suffix
// (like .gitignore): `dist` matches `dist`, `a/dist` and `a/dist/x.js`.

export function globToRegExp(pattern) {
  let p = pattern.replace(/\\/g, '/').trim();
  const anchored = p.startsWith('/');
  if (anchored) p = p.slice(1);
  if (p.endsWith('/')) p = p.slice(0, -1);
  const hasSlash = p.includes('/');

  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*') {
      if (p[i + 1] === '*') {
        // `**/` matches zero or more directories, trailing `**` matches anything
        if (p[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '{') {
      const end = p.indexOf('}', i);
      if (end === -1) {
        re += '\\{';
      } else {
        const alts = p.slice(i + 1, end).split(',').map(escapeRe);
        re += `(?:${alts.join('|')})`;
        i = end;
      }
    } else {
      re += escapeRe(c);
    }
  }

  const prefix = anchored || hasSlash ? '^' : '(?:^|/)';
  // match the path itself or anything inside it
  return new RegExp(`${prefix}${re}(?:/.*)?$`);
}

function escapeRe(s) {
  return s.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

export function makeMatcher(patterns) {
  const res = patterns.filter(Boolean).map(globToRegExp);
  return (relPath) => {
    const p = relPath.replace(/\\/g, '/');
    return res.some((r) => r.test(p));
  };
}
