# envaudit

**Catch environment variable drift before it breaks prod.**

You add `process.env.STRIPE_SECRET_KEY` to your code, ship it, and forget to add it to `.env.example`.
Two weeks later a teammate pulls main, the app crashes, and they lose an hour asking around for "the env var thing".
Or the deploy fails because nobody set the variable in staging.

`envaudit` reads your code, works out which environment variables it actually uses, and checks them against your `.env.example`:

```
$ npx @pavol-baker/envaudit

envaudit · 5 source files scanned

.env.example · 6 variables documented
  ✖ Looks like a real secret in an example file (rotate it!)
      STRIPE_SECRET_KEY  .env.example:10  Stripe live key
  ⚠ .env is not in .gitignore — one `git add .` away from leaking secrets
  ✖ Undocumented (5) — used in code, missing from .env.example
      REDIS_URL      worker/queue.py:2:25
      REDIS_VERSION  docker-compose.yml:3:20
      SMTP_HOST      src/lib/mail.ts:2:21
      SMTP_PASSWORD  src/lib/mail.ts:3:59
      SMTP_USER      src/lib/mail.ts:3:29
  ⚠ Unused (1) — documented but never referenced
      LEGACY_SESSION_KEY  .env.example:7
  ℹ Missing from your .env (3) — your app may crash locally
      JWT_SECRET, LEGACY_SESSION_KEY, STRIPE_SECRET_KEY

✖ 6 errors, 2 warnings
  → run npx @pavol-baker/envaudit sync to add the missing keys to your example file
```

Then `npx @pavol-baker/envaudit sync` fixes the example file for you.

- **Zero dependencies.** One `npx` and it runs. Nothing to install, nothing to configure.
- **Polyglot.** JS/TS, Python, Go, Rust, Ruby, PHP, Java/Kotlin, C#, Elixir, Swift, Dart, Prisma, Docker Compose, Spring.
- **Monorepo-aware.** Each `apps/*/.env.example` covers its own subtree.
- **CI-ready.** Non-zero exit code, JSON output, and inline GitHub PR annotations.
- **Safety checks.** Finds real secrets pasted into example files, and `.env` files that are committed or missing from `.gitignore`.

## Quick start

```bash
npx @pavol-baker/envaudit         # audit the current directory
npx @pavol-baker/envaudit sync    # add undocumented vars to .env.example
npx @pavol-baker/envaudit list    # inventory: every env var the code reads, and where
```

Or install it in your project, then use the short `envaudit` command in npm scripts:

```bash
npm install --save-dev @pavol-baker/envaudit
```

```json
{ "scripts": { "env:check": "envaudit", "env:sync": "envaudit sync" } }
```

Requires Node.js 18 or newer, but the project you audit can be written in any of the languages below.

## What it checks

| Check | Severity | What it means |
|---|---|---|
| **Undocumented** | error | The code reads it but `.env.example` doesn't list it. A new teammate or a fresh deploy will be missing it. |
| **Secret in example file** | error | A value in `.env.example` looks like a real credential (Stripe live key, AWS key, GitHub token, private key, connection string with a password...). |
| **Committed `.env`** | error | Your real `.env` is tracked by git. |
| **Unused** | warning | `.env.example` lists it, but nothing reads it anymore. |
| **Duplicate key** | warning | The same key is defined twice in the example. The last one silently wins. |
| **`.env` not ignored** | warning | `.env` exists and isn't in `.gitignore`. |
| **Missing locally** | info | `.env.example` lists it but your local `.env` doesn't. This explains "works on their machine". |

The exit code is `1` when there are errors, or warnings too with `--strict`. Otherwise it's `0`.

### Fewer false positives

- **Commented-out code is skipped**, and the lexer knows about strings, so `"http://..."` doesn't count as a comment.
- **Well-known variables are ignored**: `NODE_ENV`, `PATH`, `HOME`, `CI`, `GITHUB_SHA`, Vite's `MODE`/`DEV`/`PROD`, and so on. Turn this off with `--no-builtins`.
- **"Unused" is cautious.** If a variable is mentioned anywhere in the repo (a Dockerfile, a shell script, a CI workflow, `next.config.js`), it doesn't count as unused, even when no code reads it directly.
- **Optional variables** can be documented commented out (`# SENTRY_DSN=`). They count as documented, but nobody is told they're missing from their `.env`.
- **Writes aren't reads.** `process.env.FOO = "x"` is not reported.

## Supported languages

| Language | Detected patterns |
|---|---|
| JavaScript / TypeScript (also `.vue`, `.svelte`, `.astro`) | `process.env.X`, `process.env["X"]`, `const { X, Y = 1 } = process.env`, `import.meta.env.X`, `Bun.env.X`, `Deno.env.get("X")`, SvelteKit `import { X } from '$env/static/private'` |
| Python | `os.environ["X"]`, `os.environ.get("X")`, `os.getenv("X")`, `environ["X"]` |
| Go | `os.Getenv("X")`, `os.LookupEnv("X")` |
| Rust | `env::var("X")`, `std::env::var_os("X")`, `env!("X")`, `option_env!("X")`, `dotenvy::var("X")` |
| Ruby | `ENV["X"]`, `ENV.fetch("X")`, `ENV.key?("X")` |
| PHP / Laravel | `getenv('X')`, `$_ENV['X']`, `env('X')` |
| Java / Kotlin / Scala / Groovy | `System.getenv("X")` |
| Spring (`.properties`, `application*.yml`) | `${X}`, `${X:default}` (UPPER_CASE names only) |
| C# / F# | `Environment.GetEnvironmentVariable("X")` |
| Elixir | `System.get_env("X")`, `System.fetch_env!("X")` |
| Swift | `ProcessInfo.processInfo.environment["X"]` |
| Dart / Flutter | `Platform.environment['X']`, `String.fromEnvironment('X')` |
| Prisma | `env("DATABASE_URL")` |
| Docker Compose | `${X}`, `${X:-default}`, `${X:?err}`, `$X` |

Is a pattern you use missing? Adding a language takes about five lines in [`src/extractors.js`](src/extractors.js). PRs are welcome.

## Monorepos

envaudit finds every example file (`.env.example`, `.env.sample`, `.env.template`, `.env.dist`) and makes each one responsible for the files below it:

```
.env.example              ← documents SHARED_SECRET
apps/web/.env.example     ← documents NEXT_PUBLIC_URL
apps/web/src/page.tsx     → checked against apps/web + root (inherited)
apps/api/.env.example
apps/api/main.go          → checked against apps/api + root
```

A variable documented in a parent example also counts as documented for its children. To use a single example file instead, pass `--example path/to/file`.

## Use it in CI

### GitHub Actions

```yaml
# .github/workflows/env.yml
name: env
on: [pull_request]
jobs:
  envaudit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npx @pavol-baker/envaudit
```

On GitHub Actions, envaudit detects the environment and adds **inline annotations to the PR diff** on the exact line that uses an undocumented variable.

You can also use the bundled action:

```yaml
      - uses: pavol-baker/envaudit@v0
        with:
          args: --strict
```

### Any other CI

```bash
npx @pavol-baker/envaudit --format json > envaudit.json   # machine-readable
npx @pavol-baker/envaudit --strict                        # also fail on stale variables
```

### pre-commit

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/pavol-baker/envaudit
    rev: v0.1.0
    hooks:
      - id: envaudit
```

Or with husky / lefthook, just run `npx @pavol-baker/envaudit`.

## Commands and options

```
envaudit [check] [dir]     Audit code against .env.example (default command)
envaudit sync [dir]        Add undocumented variables to .env.example
envaudit list [dir]        List every env var the code reads, and where

-e, --example <file>       Use this example file (disables monorepo detection)
    --env <file>           Local env file to compare against (default: .env)
    --strict               Also fail on unused / duplicate variables
    --ignore-var <names>   Never report these vars (comma-separated, globs ok: AWS_*)
    --no-builtins          Also report OS/CI/framework vars like NODE_ENV, CI, HOME
-f, --format <fmt>         pretty | json | github  (auto: github on GitHub Actions)
    --json                 Shortcut for --format json
-v, --verbose              Show every location, not just the first two
    --prune                (sync) also remove unused variables
    --dry-run              (sync) show what would change without writing
```

`sync` appends each missing variable with a pointer to where it's used, so reviewers get context:

```bash
# used in src/lib/mail.ts:2
SMTP_HOST=
```

## Configuration

Most projects need no config at all. If you do need it, create `envaudit.config.json` (or add an `"envaudit"` key to `package.json`):

```jsonc
{
  // never report these (globs allowed)
  "ignoreVars": ["AWS_*", "FEATURE_FLAG_*"],
  // documented vars that libraries read on their own (the AWS SDK, Prisma...)
  "ignoreUnused": ["AWS_REGION", "DATABASE_URL"],
  // extra paths to skip (.gitignore is already respected)
  "ignore": ["scripts/legacy/**", "**/*.stories.tsx"],
  "strict": false
}
```

To silence a single line:

```js
const x = process.env.SOMETHING_WEIRD; // envaudit-ignore

// envaudit-ignore-next-line
const y = process.env.ANOTHER_ONE;
```

## Programmatic API

```js
import { audit, planSync, formatPretty } from '@pavol-baker/envaudit';

const result = audit('./my-project', { strict: true });
console.log(result.ok, result.counts);
console.log(formatPretty(result));
```

## How it works and limitations

envaudit uses fast, language-aware pattern matching, not a full parser for every language. That keeps it dependency-free and quick (thousands of files per second), but it has limits:

- **Dynamic access isn't resolved**: in `process.env[name]` and `os.getenv(f"{prefix}_KEY")`, envaudit can't know the name.
- **Variables read by libraries** (the AWS SDK reading `AWS_REGION`, for example) never appear in your code. If you document them, list them under `ignoreUnused` so they aren't reported as unused.
- **Config-schema libraries** (`envalid`, `t3-env`, `pydantic-settings`) declare variables in their own way. If you validate env with zod, e.g. `z.object({ API_KEY: ... })`, write `process.env.API_KEY` in the `runtimeEnv` mapping (as t3-env recommends) and envaudit picks it up.

Files are listed with `git ls-files`, so your `.gitignore` is respected. Outside a git repo, envaudit walks the directory and skips the usual suspects (`node_modules`, `dist`, `.venv`, `target`, ...).

## Contributing

Bug reports with a small reproduction are gold. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
