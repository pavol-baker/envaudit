// Output formatters: human-friendly terminal output, JSON, and GitHub annotations.

export function makeColors(enabled) {
  const wrap = (open, close) => (s) => (enabled ? `\x1b[${open}m${s}\x1b[${close}m` : String(s));
  return {
    bold: wrap(1, 22), dim: wrap(2, 22), red: wrap(31, 39), green: wrap(32, 39),
    yellow: wrap(33, 39), blue: wrap(34, 39), cyan: wrap(36, 39), gray: wrap(90, 39),
  };
}

export function shouldUseColor(stream, flag) {
  if (flag === false) return false;
  if (flag === true) return true;
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(stream.isTTY);
}

const loc = (l) => `${l.file}:${l.line}:${l.column}`;

/** Pretty, human-readable report. */
export function formatPretty(result, { color = false, verbose = false } = {}) {
  const c = makeColors(color);
  const out = [];
  const multi = result.scopes.length > 1;
  const pad = (names) => Math.min(Math.max(0, ...names.map((n) => n.length)) + 2, 40);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  out.push(
    `${c.bold('envaudit')} ${c.gray('·')} ${plural(result.filesScanned, 'source file')} scanned` +
      (result.configSource ? c.gray(` · config: ${result.configSource}`) : ''),
  );

  for (const s of result.scopes) {
    const exampleLabel = s.exampleFiles.length ? s.exampleFiles.join(', ') : c.yellow('no .env.example yet');
    const header = multi ? `${c.bold(s.dir || '(root)')} ${c.gray('—')} ` : '';
    const docCount = [...s.documented.values()].length;
    out.push('');
    out.push(`${header}${exampleLabel}${s.exampleFiles.length ? c.gray(` · ${plural(docCount, 'variable')} documented`) : ''}`);

    const clean =
      !s.undocumented.length && !s.unused.length && !s.missingLocal.length && !s.duplicates.length &&
      !s.secrets.length && s.envGitStatus !== 'tracked' && s.envGitStatus !== 'untracked';
    if (clean) {
      out.push(`  ${c.green('✔')} ${c.gray(`in sync (${plural(s.refs.size, 'variable')} referenced in code)`)}`);
      continue;
    }

    if (s.secrets.length) {
      out.push(`  ${c.red('✖')} ${c.bold('Looks like a real secret in an example file')} ${c.gray('(rotate it!)')}`);
      for (const x of s.secrets) out.push(`      ${c.red(x.name)}  ${c.gray(`${x.file}:${x.line}`)}  ${x.kind}`);
    }

    if (s.envGitStatus === 'tracked') {
      out.push(`  ${c.red('✖')} ${c.bold(`${s.envFile} is committed to git`)} ${c.gray(`→ git rm --cached ${s.envFile} && echo ${baseName(s.envFile)} >> .gitignore`)}`);
    } else if (s.envGitStatus === 'untracked') {
      out.push(`  ${c.yellow('⚠')} ${c.bold(`${s.envFile} is not in .gitignore`)} ${c.gray('— one `git add .` away from leaking secrets')}`);
    }

    if (s.undocumented.length) {
      const target = s.exampleFiles[0] ?? '.env.example';
      out.push(`  ${c.red('✖')} ${c.bold(`Undocumented (${s.undocumented.length})`)} ${c.gray(`— used in code, missing from ${target}`)}`);
      const w = pad(s.undocumented.map((u) => u.name));
      for (const u of s.undocumented) {
        const shown = verbose ? u.refs : u.refs.slice(0, 2);
        const more = u.refs.length - shown.length;
        out.push(`      ${c.red(u.name.padEnd(w))}${c.cyan(shown.map(loc).join(', '))}${more ? c.gray(`  +${more} more`) : ''}`);
      }
    }

    if (s.unused.length) {
      out.push(`  ${c.yellow('⚠')} ${c.bold(`Unused (${s.unused.length})`)} ${c.gray('— documented but never referenced')}`);
      const w = pad(s.unused.map((u) => u.name));
      for (const u of s.unused) out.push(`      ${c.yellow(u.name.padEnd(w))}${c.gray(`${u.file}:${u.line}`)}`);
    }

    if (s.duplicates.length) {
      out.push(`  ${c.yellow('⚠')} ${c.bold(`Duplicate keys (${s.duplicates.length})`)} ${c.gray('— the last one silently wins')}`);
      for (const d of s.duplicates) out.push(`      ${c.yellow(d.name)}  ${c.gray(`${d.file}:${d.line} (first at line ${d.firstLine})`)}`);
    }

    if (s.missingLocal.length) {
      out.push(`  ${c.blue('ℹ')} ${c.bold(`Missing from your ${s.envFile} (${s.missingLocal.length})`)} ${c.gray('— your app may crash locally')}`);
      out.push(`      ${c.blue(s.missingLocal.join(', '))}`);
    }
  }

  if (result.uncovered.length) {
    out.push('');
    out.push(`${c.blue('ℹ')} ${c.bold(`Not covered by any example file (${result.uncovered.length})`)}`);
    const w = pad(result.uncovered.map((u) => u.name));
    for (const u of result.uncovered) out.push(`      ${u.name.padEnd(w)}${c.gray(loc(u.refs[0]))}${u.refs.length > 1 ? c.gray(`  +${u.refs.length - 1} more`) : ''}`);
  }

  // summary line
  const k = result.counts;
  const errors = k.undocumented + k.secrets + k.committedEnv;
  const warnings = k.unused + k.duplicates + k.exposedEnv;
  out.push('');
  if (errors === 0 && warnings === 0) {
    out.push(c.green(c.bold('✔ All environment variables are documented.')));
  } else {
    const parts = [];
    if (errors) parts.push(c.red(plural(errors, 'error')));
    if (warnings) parts.push(c.yellow(plural(warnings, 'warning')));
    out.push(`${result.ok ? c.yellow('!') : c.red('✖')} ${parts.join(', ')}`);
    const hints = [];
    if (k.undocumented) hints.push(`run ${c.cyan('npx @pavol-baker/envaudit sync')} to add the missing keys to your example file`);
    if (k.unused) hints.push(`remove stale keys with ${c.cyan('npx @pavol-baker/envaudit sync --prune')}, or list library-only vars under "ignoreUnused" in envaudit.config.json`);
    for (const h of hints) out.push(c.gray(`  → ${h}`));
  }
  return out.join('\n') + '\n';
}

/** Machine-readable JSON. */
export function formatJson(result) {
  const scopes = result.scopes.map((s) => ({
    dir: s.dir,
    exampleFiles: s.exampleFiles,
    envFile: s.envFile,
    envGitStatus: s.envGitStatus,
    documented: Object.fromEntries([...s.documented].map(([k, v]) => [k, { file: v.file, line: v.line, optional: v.optional }])),
    referenced: Object.fromEntries(s.refs),
    undocumented: s.undocumented,
    unused: s.unused,
    missingLocal: s.missingLocal,
    duplicates: s.duplicates,
    secrets: s.secrets,
  }));
  return JSON.stringify(
    { ok: result.ok, filesScanned: result.filesScanned, counts: result.counts, scopes, uncovered: result.uncovered },
    null,
    2,
  ) + '\n';
}

/** GitHub Actions workflow commands: inline annotations on the PR diff. */
export function formatGithub(result) {
  const out = [];
  const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const prop = (s) => esc(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
  const ann = (level, { file, line, column }, title, msg) =>
    out.push(`::${level} file=${prop(file)},line=${line}${column ? `,col=${column}` : ''},title=${prop(title)}::${esc(msg)}`);

  for (const s of result.scopes) {
    const target = s.exampleFiles[0] ?? posixJoin(s.dir, '.env.example');
    for (const u of s.undocumented) {
      for (const r of u.refs.slice(0, 10)) {
        ann('error', r, 'Undocumented env var', `${u.name} is used here but missing from ${target}. Run \`npx @pavol-baker/envaudit sync\` to add it.`);
      }
    }
    for (const u of s.unused) {
      ann('warning', u, 'Unused env var', `${u.name} is documented in ${u.file} but never referenced in code.`);
    }
    for (const d of s.duplicates) ann('warning', d, 'Duplicate env key', `${d.name} is defined twice (first at line ${d.firstLine}).`);
    for (const x of s.secrets) ann('error', x, 'Secret in example file', `${x.name} looks like a real ${x.kind}. Remove it and rotate the credential.`);
    if (s.envGitStatus === 'tracked') ann('error', { file: s.envFile, line: 1 }, 'Committed .env file', `${s.envFile} is committed to git.`);
  }
  return out.length ? out.join('\n') + '\n' : '';
}

function baseName(p) {
  return p.split('/').pop();
}

function posixJoin(dir, f) {
  return dir ? `${dir}/${f}` : f;
}
