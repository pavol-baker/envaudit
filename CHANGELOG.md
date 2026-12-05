# Changelog

## 0.1.0 - 2026-12-05

First release.

- `envaudit check`: undocumented / unused / missing-locally variables, duplicate keys
- Detects real secrets in example files and committed or un-ignored `.env` files
- `envaudit sync` (with `--prune` and `--dry-run`) to fix example files automatically
- `envaudit list` inventory
- 14 languages and formats: JS/TS, Python, Go, Rust, Ruby, PHP, JVM, Spring, C#, Elixir, Swift, Dart, Prisma, Docker Compose
- Monorepo support with per-directory example files and inheritance
- Pretty, JSON and GitHub Actions annotation output
- Config via `envaudit.config.json` or `package.json`, plus inline `envaudit-ignore` comments
