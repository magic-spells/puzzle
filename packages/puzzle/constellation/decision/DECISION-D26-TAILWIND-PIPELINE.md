---
name: >-
  D26 — Tailwind pipeline: config is puzzle.json, one-shot CLI per production build, one composition
  path
status: verified
verified_at: '2026-11-30T22:20:04.042Z'
connections:
  - COMPONENT-COMPILER-CLI
  - COMPONENT-DEV-SERVER
  - FLOW-BUILD
  - DECISION-D12-TAILWIND-FIRST
  - DECISION-D03-SCRIPTS-REAL-JS
  - DECISION-D27-FAST-DEV-REBUILDS
  - DECISION-D181-HASHED-OUTPUT-NAMES-AND-MODULEPRELOAD
code_refs:
  - compiler/cmd/puzzle/add.go
  - compiler/internal/build/build.go
  - compiler/internal/config/config.go
  - compiler/internal/dev/dev.go
  - compiler/internal/styles/resolve.go
  - compiler/internal/styles/styles.go
  - compiler/internal/styles/watch.go
  - starters/default/package.json
  - starters/default/puzzle.json
verified_sha: a94c72c494bc858a1b746e75361135faa84d0701
---

# D26 — Tailwind pipeline: `puzzle.json` config, one-shot CLI per build, one composition path

How [[DECISION-D12-TAILWIND-FIRST]] is implemented. Dev's warm path is [[DECISION-D27-FAST-DEV-REBUILDS]].

## Decision

- **The config is `puzzle.json`, JSON read in Go.** `compiler/internal/config` reads, checks and validates it with no Node process, so every command starts without paying for one. A syntax error names its line and column. Values that differ per environment are `"${NAME}"` placeholders ([[DECISION-D190-CONFIG-ENV]]). No config file → zero-value defaults. A `puzzle.config.js` with no `puzzle.json` beside it is an error naming the move: ignoring it would drop Tailwind, the output mode and every other setting without a word. The config is loaded once per `Build()`.
- **`//` and `/* */` comments are allowed**, because a setting often needs its reason beside it. `config/comments.go` blanks them with spaces before parsing, so errors keep the file's lines and columns. Everything else is strict JSON; a trailing comma is an error. VS Code marks a comment in a `.json` file as an error unless the file's schema sets `allowComments`, which `puzzle.schema.json` does.
- **A key Puzzle does not read is an error**, at its line and column, naming the nearest key or the block it belongs in (`config/keys.go`). Ignored, `"style"` for `"styles"` built an app with an empty stylesheet and exited 0. Names inside `env` and `dev.proxy` are the app's own; a proxy entry holds only `target` and `changeOrigin`. Names are case-sensitive.
- **`puzzle.schema.json` ships in the package** and `init` and `add tailwind` write a relative `$schema` to it, so an editor completes and checks the file offline against the installed version. `TestSchemaMatchesKeys` holds it to the loader's keys.
- **CLI resolution** (`compiler/internal/styles`): Tailwind v4's `@tailwindcss/cli` first, then v3; if none runs, fail loudly with an install hint — never a silent empty stylesheet. v4 needs both `@tailwindcss/cli` and `tailwindcss` as devDependencies. Input is `app/styles/styles.css` when present; `--minify` in production.
- **`build.Build` owns the whole stylesheet.** It runs the CLI once and composes one global stylesheet = Tailwind layer + collected `<style>` blocks (Tailwind first), written as `dist/styles.css` (content-hashed under `build.hashNames`, [[DECISION-D181-HASHED-OUTPUT-NAMES-AND-MODULEPRELOAD]]). In production esbuild minifies the collected blocks first, with no browser targets, so vendor-prefixed duplicates survive. A declared-but-unrunnable pipeline fails the build.

## Gotcha
A failure report must never show only the first stderr line: Tailwind v4 opens stderr with its version banner, which hid the real error (e.g. `Can't resolve '@magic-spells/<pkg>/css'` from a dangling `file:` dependency). `NpxRunner.Run` reports each attempt's exec error plus the last 20 non-blank stderr lines. `RunOptions.CLIs` is a test-only seam.

## Alternatives rejected
- **A JavaScript config (`puzzle.config.js`) run by Node** — every command paid a Node start to read what is, in nearly every app, one static object. What it could compute was environment values, which placeholders cover.
- **Both files, JSON preferred** — two formats to document and test, and two answers to "where is this set".
- **A warning for an unknown key** — a build log scrolls past, and CI ships the result.
- **A schema on a web host** — it would describe the newest release, not the installed one.
- **A `puzzle.jsonc` name** — a second spelling of one file, only to tell editors what the schema already does.
- A `tailwind --watch` child driving `puzzle build` — a watcher can clobber the appended `<style>` layer and needs a watch on `dist/`; dev gets a warm child that writes to a private file instead (D27).
- Silently skipping an unrunnable pipeline — it fails the build and each dev rebuild.
