# Contributing to envaudit

Thanks for helping! envaudit stays small and dependency-free on purpose, so please keep PRs focused.

## Setup

```bash
git clone https://github.com/your-username/envaudit
cd envaudit
npm test             # Node 22+ for the test runner (the CLI itself supports Node 18+)
node bin/envaudit.js ../some-project
```

There is no build step: the source in `src/` is what ships.

## Project layout

| File | Purpose |
|---|---|
| `src/extractors.js` | Per-language regexes that find env var reads, plus comment masking |
| `src/dotenv.js` | `.env` parser (line numbers, multi-line values, `# OPTIONAL=` keys) |
| `src/analyze.js` | Builds scopes (one per example file), compares code against docs |
| `src/scan.js` | File listing (`git ls-files` or a directory walk), git status helpers |
| `src/secrets.js` | High-precision patterns for real credentials |
| `src/report.js` | Pretty / JSON / GitHub output |
| `src/sync.js` | Plans and applies edits to example files |
| `src/cli.js` | Argument parsing and commands |

## Adding a language or pattern

1. Add an entry (or a pattern) to `LANGUAGES` in `src/extractors.js`. Every regex needs a named group `name`; reuse the `N`, `QN` and `DQN` helpers.
2. Set `comments` to `'c'`, `'hash'` or `'php'` so commented-out code is skipped.
3. Add a case to `test/extractors.test.js`, including at least one thing that must **not** match.
4. Add a row to the language table in the README.

## Guidelines

- **Precision over recall.** A false positive in CI makes people uninstall a tool; a missed variable is just a missed variable. When in doubt, don't match.
- **No runtime dependencies.**
- Keep the output readable at a glance: one line per finding, with a file:line people can click.
