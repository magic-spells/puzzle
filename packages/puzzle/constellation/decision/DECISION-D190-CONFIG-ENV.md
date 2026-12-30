---
name: D190 — `env` config values, read as `import.meta.env.KEY`
status: verified
connections:
  - FILE-CONFIG
  - FILE-BUILD
  - FILE-BUILD-OPTIONS
  - FILE-BUILD-WATCH
  - FILE-BUILD-PRERENDER
  - FILE-BUILD-PRERENDER-PAGES
  - FILE-DEV-SERVER
  - FILE-PACKAGE
  - COMPONENT-DEV-SERVER
  - DOC-SPEC-ANATOMY
  - DOC-SPEC-BUILD
  - DOC-RELEASE-SURFACE
  - DECISION-D54-TYPESCRIPT-SCRIPTS
  - DECISION-D89-FEATURE-USAGE-TREESHAKE
  - DECISION-D175-TRANSLATIONS
  - TEST-BUILD-AND-DEV-PIPELINE
notes:
  - kind: gotcha
    text: >-
      `fillPlaceholders` reports an unset variable as `errUnsetVariable`. `env` and `site` return
      it; `dev.proxy` skips the entry on it, so a dev-only target never fails a build
      ([[DECISION-D201-DEV-PROXY-CHANGE-ORIGIN]]). TestLoadConfigNullBehavesAsUnset and
      TestLoadConfigPlaceholders pin the forms.
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# D190 — `env` config values, read as `import.meta.env.KEY`

## Context

An app needs values that differ per environment: an API origin, a feature flag, a public key. `import.meta.env.KEY` is the spelling authors arriving from Vite already type. Without a define it builds unchanged and throws in the browser, and `puzzle check` rejects it.

## Decision

- **Config.** `env` is a top-level flat object in `puzzle.json`. Keys are JavaScript identifiers (`expr.IsIdentifier`: reserved words and non-ASCII names work); values are strings, numbers or booleans. `validate` checks both in Go and reports one line, like every other key (`puzzle.json: env.API_URL must be a string, number or boolean; got null`); a non-object `env` gets `env must be a flat object of strings, numbers or booleans; got …`. Absent or `null` means unset.
- **Placeholders.** The config is JSON ([[DECISION-D26-TAILWIND-PIPELINE]]), so an environment value is written `"${NAME}"` or `"${NAME:-default}"`, the spelling shells and Docker Compose use. `fillPlaceholders` fills them in Go, inside a longer string too, in the three places that differ per environment: `env` values, `site` and `dev.proxy` targets. As in a shell, `:-` also covers a variable that is set but empty. A filled value is always a string and is not expanded again. Without a default, an unset variable is an error naming the key and the variable. `$${` is a literal `${`; any other `${` is an error; a bare `$NAME` is plain text.
- **Defines.** `bundleDefines` ([[FILE-BUILD-OPTIONS]]) maps each `import.meta.env.KEY` to its JSON literal and the bare `import.meta.env` to the whole object (`{}` without `env`). Every bundle the compiler makes goes through it: build, dev, both prerender passes, static pages, both dev builders. A direct read compiles to its literal alone; destructuring, a computed key, an undeclared key or `typeof import.meta.env` pulls in the full object. An undeclared key reads `undefined` and never throws.
- **Public.** The values are written into the shipped JavaScript, so secrets do not belong in `env`. Compile-time substitution only: no runtime code.
- **Types.** The root `puzzle-env.d.ts` (`/puzzle-env`) declares `ImportMetaEnv` (index signature `string | number | boolean | undefined`) and `ImportMeta.env`; an app augments `ImportMetaEnv` with its exact keys. It is the one file the exports map, the `puzzle check` shim and the scaffold tsconfig load.
- **Threading.** `cfg.Env` enters where `i18n` does: `passContext.env` for a one-shot build, `WatchOptions.Env` for `puzzle dev`, `StaticWatchBuilder.cfg` for static dev; it reaches `bundleDefines` on `bundleFlags.Env`.
- **Dev.** An `env` edit in `puzzle.json` restarts the dev session like any other key ([[DECISION-D27-FAST-DEV-REBUILDS]]); a variable changed in the shell needs a new `puzzle dev`. A config that fails to load drops `env` with everything else, and the fallback warning names it.
- **Not built:** modes, `.env` file loading, `DEV`/`PROD`/`MODE` built-ins, prefix filtering, a function-form config. A view test under Vitest sees Vitest's own `import.meta.env`.

## Alternatives rejected

- **Bare `import.meta.env` always `{}`**: destructuring and computed reads would see no values.
- **Define the bare object only when the source mentions `import.meta.env`** (a usage bit beside `HasLazy`, [[DECISION-D89-FEATURE-USAGE-TREESHAKE]]): byte-identical bundles for apps that never read it, but about ten lines of scan code to avoid a renaming permutation, and a package in `node_modules` that reads `import.meta.env` would throw again.
- **Define it only when `env` is set**: no code, but an app without `env` throws on any read.
- **Carry env on the plugin** (a field plus `SetEnv`, read through `pl` in `bundleDefines`): it touches fewer signatures but measured 7 lines larger than threading it beside `i18n`.
- **A same-named environment variable overrides each `env` key**: shorter to write, but an unrelated variable on a CI machine silently changes the build, and it does not reach `dev.proxy` or `site`.
- **A file per environment** (`puzzle.production.json`): merge rules and modes, and a value set in a host's dashboard still has no way in.

## Consequences

- The minified names of every bundle permute, even in an app that never reads `import.meta.env`. esbuild turns any non-primitive define into an injected `<define:import.meta.env>` module and adds an import of its symbol to every file it parses; unused, it is tree-shaken and emits nothing, but the extra source and symbols change the minifier's slot order (hello-world +6 raw bytes, gzip unchanged). A primitive define changes no bytes.
- A Vite-style library in `node_modules` that reads `import.meta.env.X` gets `undefined` instead of a TypeError.
