# Puzzle agent knowledge base

Read this file before working in the repository. It is the compact operating
guide; the Constellation cards hold the detailed contracts and implementation
map.

## Source of truth

1. `constellation/doc/DOC-SPEC.md` is the source of truth; keep it current.
   When code and SPEC disagree, decide on the merits — usually the SPEC is
   right, but sometimes the SPEC should change to match a code decision.
   Either way, a SPEC change must be reflected in a decision card — but pick
   the right card:
   - **New decision** (a question nothing has answered yet) → new numbered
     card.
   - **Changed decision** (a question some card already owns, now answered
     differently) → **rewrite that card in place**.
     Do not add a second card superseding the first.
     One decision, one card, forever; a chain of cards for a single question is
     a defect, not a record. State the current design as if it were always the
     design — the discarded approach belongs in that card's "Alternatives
     rejected" as rationale, never as narration of what the card used to say.
2. Read the relevant component, feature, decision, flow, and test cards before
   changing covered code. Update those cards as part of the same change.
3. `constellation/doc/DOC-RELEASE-SURFACE.md` is the concise inventory of what
   ships today. `constellation/plan.md` is the current roadmap and card index.
4. Decision cards preserve rationale. Git history preserves chronology. Do not
   turn component cards or this file back into release-by-release changelogs.

## Required verification

Before claiming success, run the suites:

```bash
npx vitest run
npm run test:runtime-types             # runtime JSDoc + published .d.ts drift
(cd compiler && go test ./...)
(cd ../puzzle-lang && go test ./...)   # the parser is its own Go module
```

`test:runtime-types` type-checks the plain-JavaScript `client-runtime/` from
its JSDoc (`tsconfig.runtime.json`) and holds `types/*.d.ts` to what each
package export actually exports (`tests-types/drift`). A runtime edit stays
JavaScript: when it trips the check, fix the JSDoc (or `types/*.d.ts`, if the
export's contract changed) — never by changing code to please the checker.

Run focused checks as well when appropriate: `npm run test:types`,
`npm run verify:pack`, example builds, or browser tests. Report anything not
run.

CI exists (`.github/workflows/ci.yml`: Go vet/build/test, `npm test`,
`verify:pack`, `test:types`, `test:runtime-types`, `test:e2e-pack`, and a
Playwright browser smoke),
so do not describe this repo as having none — what it has no job for is
*publishing*. Run the suites locally anyway: CI is a backstop, not a substitute
for verifying your own change.

Two footguns in the scripts: `npm run build` in this package is aliased to
`node scripts/release-prep.mjs`, so it runs the whole release preparation —
cross-compiling five Go binaries and packing a tarball — not a framework build.
And `release:prep` hard-fails on the `@magic-spells/puzzle` ranges in the
`starters/*/package.json` and every `examples/*/package.json`, so that sweep is
enforced, not merely advised.

## Current release state

- Published: `0.1.0` (2026-07-21), `0.1.1` (2026-07-22, D77 init prompts),
  `0.1.2` (the embedded agent skill + `puzzle add skills`, D78/v1.45), `0.2.0`
  (2026-07-24), `0.3.0` (2026-07-25), `0.3.1` (2026-07-25), `0.4.0`
  (2026-07-28), `0.5.0` (2026-08-07), `0.6.0` (2026-08-15), `0.7.0`
  (2026-09-09), `0.8.0` (2026-10-01), `0.9.0` (2026-10-21), and **`0.10.0` (published
  2026-11-26)** are live on npm (six packages since 0.7.0 — the root plus five platform binaries — MIT,
  manual publish via
  `npm run release:prep` — there is no CI publish). Everything from D88 onward
  shipped in `0.3.0` — minor, not patch: two new export subpaths (`./testing`,
  `./fixtures`) plus breaking changes in D110, D112 and build-time-only managed head tags (D84). **`0.3.0` is published
  but BROKEN and deprecated** — its registry metadata carries no
  `optionalDependencies`, so it installs the CLI shim with no platform binary
  and `puzzle` exits 1 on every machine (D120). `0.3.1` is the same feature set,
  correctly published; never recommend `0.3.0`. Do not describe `0.2.0` or
  `0.3.0` as unpublished; each error sat in these files for a day after the fact
  — check `npm view @magic-spells/puzzle versions` before trusting this
  paragraph.
  `0.2.0` adds path-shaped links via
  `router.url()` + the `link` function (D79/v1.46) and the true static-pages
  output mode (`output: 'static'` / `--static`, D81/v1.47); the D67
  prerendered-SPA mode is renamed `output: 'hybrid'` / `--hybrid` — the config
  rename is why this is 0.2.0, not 0.1.3. Also in 0.2.0: compiler a11y
  warnings (D82/v1.48), router query snapshot + `replace()` (D83/v1.49),
  route head management (D84/v1.50), the `flip` attribute (D85/v1.51), the
  `@event:outside` modifier (D86/v1.52), route guards — the inherited `guard`
  route field (D87/v1.53) — and the dev-server port scan (D90/v1.54). Then the
  framework-gap round (D91-D98: adapter `beforeRequest`, dev build errors in
  the browser, router focus + route announcement, `/testing`, `/fixtures` +
  mock adapter), agent-skill upgrade ergonomics (D78), the DevTools
  runtime bridge (D100 — the extension's v1 is built and smoke-verified in its
  separate public repo `magic-spells/puzzle-devtools`), and a deep-review
  hardening round (D110 `dev.proxy` prefix
  validation, managed head tags build-time only per D84).
- `0.4.0` (2026-07-28): the perf round (D121/D122 profiler + DevTools
  protocol), the Grok review rounds (D132/D133), D134 capitalized composition
  markers + ecosystem migration, and D135–D143 (marker fallback bodies, hybrid
  route snapshot, mount-throw ownership, and friends). Merged to `main` and
  `verify:published`-clean. Editor grammars (vscode/sublime/zed), puzzle-pieces,
  puzzle-music-demo, and the site adopted D134/D141.
- `0.5.0` (2026-08-07, published and `verify:published`-clean): D144
  Portal scoped v1
  (`<Portal>` marker + framework outlet + portal-aware `@event:outside`), D145
  error boundaries (`onError` funnel + script-side `errorContent()`), D146
  transactional reused-ancestor refresh (prepare/commit closes the D19/D30
  soft-violation), D147 implicit two-way form binding, D148
  `puzzle preview` + real static serving in `puzzle dev` for
  `output: 'static'` projects (hybrid devs as the SPA), and D149 payload keys
  colliding with a computed getter. Also in: the Portal
  showcase `examples/overlays`, the Portal component-root steering error
  (wrap `<Portal>` in a root element; documented in D144), and the D76 change
  that points `puzzle upgrade` at the running CLI rather than the cwd. Cards
  truthed through D149.
- **`0.6.0` (2026-08-15, published and `verify:published`-clean;** registry
  metadata pins all four platform packages, a temp-dir
  install runs `puzzle version 0.6.0`, and a fresh-app `puzzle add piece`
  resolves `npm:@magic-spells/puzzle-pieces@0.6.0`): D150 `{#raw}` static raw template
  block; the pieces npm transport (a D32 amendment, not a new card — default
  registry is `npm:@magic-spells/puzzle-pieces` resolved to the CLI's
  major.minor, older-only fallback with a printed notice, `--pieces-version`
  pin, `pieces.lock` gains a `puzzle` field); and the D151–D156 build/dev
  performance round (shell-head plan, build-scoped compile cache, `.puzzle/`
  scratch dir, warm static dev rebuilds, route-level invalidation, pipeline
  hardening + `--profile-build`); and the D145 errorView amendment
  (v1.71, BREAKING): per-view `errorContent(error)`/ViewNode fallbacks are
  removed in favor of one app-level `errorView` compiled view with
  `{ error, info, retry }` props — retry re-runs the normal
  navigation/refresh pipeline; the `boundary` phase is renamed
  `error-view`. Byte-neutral by measurement (+126 gzip framework-side,
  −71 net with the todos demo cleanup); treated as an API simplification,
  not a size lever; D157 extracts server sync into the opt-in
  `@magic-spells/puzzle/adapter` subpath (a capability value passed once in
  the app config); D158 makes model adapters per-verb fetch functions with
  endpoint-generated REST defaults, plus `adapter.defaults()` — the app-wide
  dialect tier (dispatch: model function → app default → generated REST); and
  D159 turns hash/memory routing into
  imported factories from `/router-modes` (`routerMode: hashRouter()` —
  strings throw, path routing stays the inline default — "path routing" is the
  mode's official name, never "history"; `routerInitialPath` folds
  into `memoryRouter({ initialPath })`); and D160 adds opt-in SPA code
  splitting (`build: { splitting: true }` makes a dynamic `import()` a lazy
  chunk under `dist/chunks/` — default off, static mode forces it off, dev
  prunes stale chunks per rebuild, and the size banner gained a per-dependency
  composition report), which also bumps embedded esbuild 0.19.11 → 0.28.2.
  The 2026-08-15 launch-fix round (three PRs off the two release reviews)
  closed the static-adapter identity gap with three-tier page entries (bare /
  conventional `app/adapter.js` / capture-mode `app.js` import — inline
  `adapter.defaults()` is legal and must keep working in static builds),
  made errorView retry hold its face until something refills the position,
  and landed the small fixes (`mock` allowlist, `/testing` alias, falsy
  `create()` throw + branded `RouterMode`, SVG anchor clicks, D158 write-guard
  CHANGELOG). Production sizes as published — hello-world **19.6 KB gzip**,
  todos **22.7 KB gzip** (the figures the `v0.6.0` README banner carries).
  `@magic-spells/puzzle-pieces`
  `0.6.0` is live on npm (`latest`) — the version-locked pieces resolution is
  verified end-to-end. Note `PUZZLE_PIECES_REGISTRY` is set in Cory's shell
  profile pointing at the pieces registry — now
  `packages/puzzle-pieces/registry` in this monorepo; unset it when smoke-testing
  the npm transport.
- **`0.7.0` (2026-09-09, published and `verify:published`-clean;** registry metadata pins all five platform packages including the
  NEW `@magic-spells/puzzle-win32-x64` — the first Windows release — a temp-dir
  install runs `puzzle version 0.7.0`, and a fresh-app `puzzle add piece`
  resolves `npm:@magic-spells/puzzle-pieces@0.7.0`. A fresh-app smoke went
  further: `puzzle init` + `add piece accordion` +
  `@magic-spells/collapsible-content` 1.2.0 builds with the component bundled.
  Tagged `v0.7.0`, `release/0.7.0` merged to `main` via PR #130, GitHub release
  notes posted): D161 auto-fetching finds (BREAKING — a tracked
  `findOne`/`findMany` inside `data()` fetches what the store is missing and the
  view settles across fetch rounds; `store.loadAll` and the `loadAll` adapter
  verb are `loadMany` and every old spelling throws; generated read failures are
  `PuzzleAdapterError`; `output: 'static'` pages carry the build's read state
  and HMR preserves it across a dev reload); D162 the monorepo — the framework
  moved to `packages/puzzle` with pieces, devtools, and the two lint/format
  plugins as lockstep siblings; D163 `lazy()` route views and layouts behind
  `__PUZZLE_HAS_LAZY__`; D164 the playground's parser+codegen WASM core (tooling
  only — no app or runtime surface); D165 `puzzle check`, which type-checks
  `.pzl` files with the app's own `node node_modules/typescript/bin/tsc`; D166
  snippets (`<Snippet fits>` plus marker arguments; a snippet body is a
  composition **leaf**; snippets forward through a wrapper's bare
  `<Children/>`); D167 component families — dotted component tags
  (`<Frame.Wrapper>`), the `Object.assign` barrel convention,
  `puzzle generate component --family`, and capitalized tag names validated as
  `Ident('.'Ident)*` (BREAKING, though the names it now rejects only ever
  compiled to invalid JavaScript); and D168 text-run whitespace across a line
  break. Also in: Windows x64 CLI binaries, path-preserving compound
  `puzzle add piece` installs, the documented `\{` / `\}` brace escape, the
  `{#for i in 1...5}` steer, and the deep-review and final-review rounds (guard
  redirects, authored SVG `<text>`, save-vs-read ordering, Date key sorting,
  settle-window fixes). Closing it out, five behavior-preserving runtime size
  cleanups — the last warn-once diagnostics behind `__PUZZLE_DEV__`, one refresh
  funnel in `PuzzleView`, and title-only head sync per navigation (the other
  three head fields stay SSG-only) — take production sizes to hello-world
  **20.8 KB gzip**, todos **23.8 KB gzip**; the README banner matches (the size
  scripts only check the banner; the README line is edited by hand). The sizes
  are unchanged by the four late fixes that landed after the review round: the
  router guard self-redirect hang and D168 completed at control-flow boundaries
  (PR #127), the Tailwind stderr diagnostic (#128), and the pieces demo's npm
  dependencies (#129).
  **Publish prerequisite, learned the hard way:** eight upstream web components
  had to be published to npm *before* 0.7.0 could ship, because the D167
  families were built against unpublished local versions and the pieces
  registry declares bare dependency names that resolve to npm `latest` —
  collapsible-content 1.2.0, dropdown-panel 2.1.0, tab-group 1.2.0,
  select-dropdown 0.3.0, split-panel 0.2.0, panel-stack 0.2.0,
  scrolling-content 2.1.0, and quantity-input 1.1.0. The pieces demo now
  installs them from npm rather than local `file:` paths (PR #129). A registry
  version-floor mechanism closes the gap as D169 (0.8.0): each piece manifest
  now pins the floor it needs, so the gate becomes "every floor a manifest
  declares is published on npm".
- **`0.8.0` (2026-10-01, published; tagged `v0.8.0`
  with `packages/puzzle-lang/v0.8.0`; `0.7.1` was never published and is
  folded in):** one language, incremental rendering. D169 registry version
  floors; D170 incremental rendering (persistent `{#for}` row blocks,
  static-subtree caching, record render revisions); D171 `puzzle add theme`
  and the pieces theme system (`appearance-picker`, 102 pieces); D172 one
  language, two dialects, with the template parser extracted into the
  `packages/puzzle-lang` Go module (tagged `packages/puzzle-lang/vX.Y.Z` beside
  each `vX.Y.Z`); D173 core semantics (`?.` member guarding on every step,
  loop domain, slot-filled rule, value printing, script-less components); D174
  the function library (19 standard functions plus PuzzleKit's `link` and
  `timeago`; functions that duplicated JS methods, the list functions and
  `noescape` removed; sanitized `raw`; apps register under the `functions`
  config key since 0.10); D175 translations (`t`, `ctx.i18n`); D176 the
  expression language — a closed JavaScript-shaped grammar parsed once in
  `packages/puzzle-lang/expr`, functions instead of `|` pipes (the `|` steer
  names each removed function's replacement), `.length` not `.size`, no
  `this`; D168 rewritten as the merged whitespace rule. Also in: any
  JavaScript identifier as a component class or tag name, TypeScript apps
  end to end (`init --typescript`, `app/app.ts`, typed `puzzle generate`
  stubs, D54), `puzzle check` under TS 6 and `noUncheckedIndexedAccess`, the
  D76 background update notice, the runtime preflight, and the plugin and
  devtools ports of the splitter/scanner rules. The three editor grammars are
  swept for the 0.8.0 grammar (`0.4.0` on each repo's `release/0.4.0`); the Go
  evaluator in Sites (P6) comes after the tag (see
  DECISION-D176-EXPRESSION-LANGUAGE). Heavily BREAKING for templates — the
  CHANGELOG opens the entry with an "Upgrading from 0.7" checklist.
  Production sizes: hello-world **21.9 KB gzip**, todos **26.0 KB gzip**.
- **`0.9.0` (2026-10-21, published; tagged `v0.9.0` with
  `packages/puzzle-lang/v0.9.0` and merged to `main`; there is no npm
  `0.8.1`, which was the Go-module-only `packages/puzzle-lang/v0.8.1` tag, and
  `packages/puzzle-lang/v0.9.1` is Go-module-only too):** multilingual static sites. D177
  locale URL prefixes (`i18n.routing: 'prefix'`, per-locale prerender in
  static and hybrid plus SPA path routing, `hreflang` + `site`, sitemap,
  first-visit redirect, `<html dir>`, translated `meta` titles; BREAKING:
  `i18n.locales` is `{ locale, label, href, active }[]`); D178
  `afterUpdate(prev)`; D179 `staticPaths`; and the `language-switcher` and
  `language-menu` pieces; D180 `<Component>` for runtime selection
  from constructors imported by the caller (`is={ current }` or
  `is={ cards[key] }` forwards children as the normal default slot; nullish
  selection renders nothing; BREAKING: `Component` is a reserved tag/family
  root); and D181 content-hashed production entry/CSS/page
  module names and static-import modulepreloads (`build.hashNames` followed
  `build.splitting` in 0.9.0; 0.10.0 turns it on for every production
  build). The agent/tooling APIs:
  D182 `push()`/`replace()` resolve a never-rejecting `NavigationResult`;
  D183 `router.views` and the `agent` route field; D184 `store.observe()`;
  D185 `app.idle()`; D186 dynamic URL bindings drop script schemes; D187
  `passive`/`capture` modifiers; D188 `this.renderTick()` (the method is
  `renderTick`, never `tick`) on the one shared frame scheduler
  (`client-runtime/scheduler.js`); D189 `ctx.idle()`, `catchAll: true` on
  catch-all results, and `store.modelFor()`. D89 now also reads installed
  packages' `.pzl` files (packages declaring `@magic-spells/puzzle`), and a
  `.pzl` the scan never read that uses a compiled-out feature fails the
  build. Pieces: four schemes × four styles (`dim` palette → `cool`;
  `data-theme` is `dark | dim | mixed | light`, BREAKING for copied theme
  files) and every item-form `{#for}` row keyed. Production sizes: hello-world
  **23.0 KB gzip**, todos **27.0 KB gzip** (about +1 KB each over 0.8.0,
  mostly the D182–D189 built-in APIs).
- **`0.10.0` (tagged `v0.10.0`):** forms, server queries, tests and deploys. D190 `env` config values (`import.meta.env.KEY`); D191
  `setState()`/`getState()` (BREAKING: `setData()` is gone; a `setState()` of
  a key `data()` read re-runs `data()`, D23); D192 the opt-in `/forms`
  subpath (`createForm`); D193 server queries (`findMany` `query`,
  `store.invalidate()`, `store.syncStatus()`); D194 the `/vitest` plugin and
  the scaffolded test suite; D195 lazy-route link prefetch; D196 named routes;
  D197 `data({ params, props, shared })` and `share()` (BREAKING); D198 deploy
  templates (`puzzle add deploy <host>`); D199 the upgrade pass,
  `puzzle check --fix`, with the `<Outlet/>` rename (a bare `<Slot/>` is an
  error) and the `functions` config key (BREAKING); D200 the Node 24 minimum
  (BREAKING); D201 `dev.proxy` `{ target, changeOrigin }`; D202 the CLI stops
  when it and the project's installed runtime are a breaking release apart
  (`build`, `dev`, `check`, `generate`, `add piece`; `doctor` fails its runtime
  row). Also BREAKING:
  production builds hash output names by default (D181), `puzzle check` needs
  TypeScript 7, React/Vue/Svelte spellings are compile errors (D147),
  `StoreOptions`/`PuzzleValue` are removed, `injectShell` /
  `injectStaticShell` take no `title`, and the `todos` starter is gone
  (`puzzle init` offers `default` and `static`). New examples: `auth`,
  `paginated-posts`. Production sizes: hello-world **23.9 KB gzip**, todos
  **27.8 KB gzip** (+0.9 KB and +0.8 KB over 0.9.0).
- **`0.10.1` (published 2026-11-30, tagged `v0.10.1` and
  `packages/puzzle-lang/v0.10.1`; `release/0.10.1` is its release
  branch):** a patch, mostly list rendering. D203 the build file: SPA and
  hybrid builds write `puzzle-build.json` and `<meta name="puzzle-build">`,
  and a `lazy()` view that fails to load reloads the page when the deployed
  build id differs from the running one. A keyed reorder re-inserts only the
  rows that changed position (the moved row loses focus and its animations
  restart; DOM that outside code rearranges needs `island`); a keyed re-render
  matches rows by position before building key maps; a row cell holding a
  row-cached handler is cached with the row; each model schema is normalized
  once; compiled templates are about half a percent smaller. The full list is
  the CHANGELOG's `## 0.10.1` section. Production sizes: hello-world
  **23.8 KB gzip**, todos **27.7 KB gzip**.
- **`0.11.0` (published 2026-12-05 and `verify:published`-clean; tagged
  `v0.11.0` and `packages/puzzle-lang/v0.11.0`; `release/0.11.0` is its release
  branch):** the render pipeline, with no template or API change. D204 the
  row proof: the compiler lists, for each `{#for}`, the values a row shows and
  the values it hands to a component, and a row is drawn again only when one
  of them changed, so rows of plain objects, rows that show a relation, a
  getter or a deep path, and rows drawn through a snippet (D166) are all
  reused; functions called in a row or snippet are taken as pure. D205 a
  leaving tree owns its vnodes. D206 a record keeps its store, type, synced
  and deleted flags and render revision in private fields behind prototype
  accessors (`_store`, `_type`, `_synced`, `_deleted` read as before; a
  `Proxy` around a record or `Object.create(record)` reads them as
  `undefined`). D207 the changed record itself is the store's pending
  notification entry. Creating 10,000 records takes 6.6 ms against 16.1. The
  frame wait before a render stays (D63). The full list is the CHANGELOG's
  `## 0.11.0` section. Production sizes: hello-world **24.0 KB gzip**, todos
  **27.7 KB gzip**.
- **`0.11.1` (published 2026-12-29 and `verify:published`-clean; tagged
  `v0.11.1` and `packages/puzzle-lang/v0.11.1`; `release/0.11.1` is its release
  branch):** a patch, with no template or API change. `puzzle dev` on a static site starts
  sooner: the usage scan runs in parallel, the browser and prerender bundles
  build together, and D208 renders only the home and 404 pages before the ready
  line, any other page on request and the rest in the background. Fixes: the
  usage scan skips other projects kept inside the project, the Slider thumb
  shows in dark mode, a bound `style` works under a strict `style-src`, and a
  handler reads the committed route wherever it is rendered. The full list is
  the CHANGELOG's `## 0.11.1` section. Production sizes: hello-world
  **24.1 KB gzip**, todos **27.8 KB gzip**.
- **`0.12.0` (in progress on `release/0.12.0`):** `puzzle dev` swaps template and
  style edits into the open page (D209), and they reach the screen in about
  35 ms whatever the app's size, on static sites too. TypeScript apps see type errors
  in the terminal after each save (D165). The next free decision number is **D211**.
- Product line: v1 through v1.81 (D134 = v1.64, D141 = v1.65, D144 = v1.66,
  D145 = v1.67, D147 = v1.68, D148 = v1.69, D150 = v1.70, the D145 errorView
  amendment = v1.71, D157 = v1.72, D158 = v1.73, D159 = v1.74, D160 = v1.75,
  D161 = v1.76, D163 = v1.77, D165 = v1.78, D166 = v1.79, D167 = v1.80,
  D175 = v1.81; D146, D162, D164, D168, D170–D174 and D176 have no product-line
  entry),
  plus the July
  21 pre-release correctness/performance hardening pass and the July 24
  deep-review round. The `constellation/decision/` cards are the authoritative
  decision record — do not restate them here; they move faster than this file.
  (There is deliberately no DOC-DECISIONS index card: each decision lives in
  its numbered card only, never in two spots.)
- Public package: `@magic-spells/puzzle`, with root, `./adapter`, `./forms`
  (D192), `./morph`,
  `./router-modes`, `./ssg`, `./static`, `./testing`, `./fixtures`,
  `./vitest` (Node-only, D194), and `./puzzle-env` exports (plus the build-served `./formatters/manifest` and
  `./i18n/manifest`, which a Puzzle build replaces at bundle time)
  plus a `puzzle` binary shim and five
  optional platform binary packages (macOS/Linux arm64/x64, Windows x64 —
  Windows-on-ARM runs the x64 binary under emulation, so there is no
  win32-arm64 package).
- Architecture: SPA-first browser runtime with two optional prerender output
  modes. `output: 'hybrid'` emits content-complete HTML the same SPA runtime
  takes over at navigation zero; `output: 'static'` emits true static pages —
  no router, no `app.js` — with a per-page `mountStatic` module. There is no SSR
  server or hydration protocol in either.
- Canonical app: `examples/todos`. Other examples are acceptance cases for
  routing, data, TypeScript, morphs, static output, DOM islands, canvas, and
  virtual scrolling.
- Releases are published by hand: bump every version stamp `release:prep`
  asserts — package.json, the five platform manifests, version.go, the
  README's `**Status: x.y.z**` line, the `FRAMEWORK_VERSION` literal in
  `client-runtime/devtools.js` (it ships in the runtime), and the
  sibling-package train: pieces (package.json,
  demo/package.json, the demo header badge in
  `demo/app/layouts/Default.pzl`), the ESLint and Prettier plugins
  (package.json each) and devtools (package.json, panel/package.json,
  extension/manifest.json). The repo manifest must **not** declare
  `optionalDependencies` — the platform pins are injected at pack time by
  `scripts/inject-platform-pins.mjs` (`prepack` injects, `postpack` restores),
  and `npm run verify:pack` fails if the repo manifest carries them. Then run
  `npm run release:prep`, publish the five platform packages, then the root.
  **The root is published as the packed tarball it prints — `npm publish
  ./magic-spells-puzzle-<version>.tgz` — never as `npm publish` in the repo
  directory** (D120): a directory publish re-reads the manifest after `postpack`
  strips the pins, so the registry gets no `optionalDependencies` and the CLI
  installs with no binary behind it. That is how 0.3.0 shipped broken.
  `prepublishOnly` now refuses a directory publish outright. After publishing,
  run `npm run verify:published` — it is the only check that inspects the
  registry metadata npm actually resolves against.
- Then `npm run starter-repos -- --push` regenerates the four starter repos
  (`magic-spells/puzzle-starter`, `puzzle-starter-static`, `puzzle-starter-ts`,
  `puzzle-starter-static-ts`) from `starters/`, one commit per release; without
  `--push` it only writes the folders to look at. Before the first run, create
  all four repos on GitHub empty (no README or licence: each push replaces the
  whole tree). Run it from the published release commit.
- Every framework tag `vX.Y.Z` needs a companion `packages/puzzle-lang/vX.Y.Z`
  tag, pushed with it (`git tag packages/puzzle-lang/vX.Y.Z && git push origin
  packages/puzzle-lang/vX.Y.Z`): Go finds a subdirectory module's versions only
  through directory-prefixed tags, so Sites and other `go get` consumers cannot
  resolve the language module without it. The `release:prep` summary prints the
  reminder; it creates no tags — Cory tags both.
- Before every release, sweep the `@magic-spells/puzzle` dependency ranges that
  are NOT bumped by the version scripts and point them at the version being
  published:
  - `starters/*/package.json` (each starter and its `-ts` overlay) — these
    are `go:embed`ed into the binary, so a stale range ships a broken
    `puzzle init`: caret ranges do not cross 0.x minors, so `^0.1.0` installs
    `0.1.x` into an app scaffolded by a `0.3.0` binary. Fixing this requires
    rebuilding the platform binaries; a JS-only republish will not carry it.
  - `examples/*/package.json` — kept at the current version so the examples
    install against what is actually published.
  - `client-runtime/devtools.js` `FRAMEWORK_VERSION` — a literal that SHIPS in
    the runtime and is reported to the DevTools extension (D100); the ESM bundle
    cannot import package.json. `release:prep` now asserts it matches, because
    the "bump it at every release" comment did not stop it sitting at `0.3.0`
    through the `0.3.1` bump.
  Check with `rg -n '"@magic-spells/puzzle":' examples/*/package.json
  starters/*/package.json`. Leave each starter's
  own `"version"` field alone; that is the scaffolded app's starting version.
- Since 0.6.0 the pieces registry is version-locked: `puzzle add piece`
  resolves `@magic-spells/puzzle-pieces` to the CLI's major.minor. Publish the
  matching pieces release (from `../puzzle-pieces` — the `release:prep`
  summary prints it in order) at or before the CLI release, or zero-config
  `add piece` and `add theme` stop with an error.
  The devtools zip (`npm run build:compiler`, then `build:zip` in
  `../puzzle-devtools`) is separate and unhurried.
- Sweep the release-facing prose no script checks: CHANGELOG completeness for
  the version being shipped and `DOC-RELEASE-SURFACE.md`. The README size
  banner IS scripted now — `release:prep` runs
  `scripts/measure-size.mjs --check` (builds `examples/hello-world` +
  `examples/todos` in production and fails on a stale figure; regenerate with
  `npm run measure:size`) after its banner sat stale through four releases.
- Snapshot the benchmark on the clean release tree: `npm run bench:update`,
  then `npm run bench:snapshot` (writes `benchmarks/history/<version>.json`;
  it refuses a baseline measured on a dirty tree). Commit both.

## Monorepo layout (D162)

This package IS the framework, and it lives at `packages/puzzle` inside the
`magic-spells/puzzle` monorepo — the repo root is a private shell (named
plain `puzzle`) whose scripts delegate here. Everything
that versions in lockstep with the framework is a sibling under `packages/`:

- `../puzzle-lang` — the Puzzle language as its own Go module,
  `github.com/magic-spells/puzzle/packages/puzzle-lang` (D172): `parser`
  (section splitter, lexer, AST, template grammar, positioned errors), `expr`
  (the D176 expression parser and method table), `conformance` (the shared
  tables both hosts run), plus the `jsident` and `textutil` helpers codegen,
  build, and pieces share. It is
  outside `internal/` so other hosts (Magic Spells Sites) can import it. This
  package's `go.mod` requires it at `v0.0.0` with
  `replace ... => ../puzzle-lang`, so the compiler always builds against the
  working tree; `go test ./...` here does NOT run its tests — run them inside
  `../puzzle-lang` (CI does both). Outside consumers resolve it through a
  `packages/puzzle-lang/vX.Y.Z` tag, which Cory creates alongside `vX.Y.Z`.
  It has its own constellation root (connected repo `puzzle-lang`; pass
  `repo=puzzle-lang` from here, `repo=packages/puzzle-lang` from the monorepo
  root) holding the parser's code binding: FILE-PARSER, the FILE-PARSER-* and
  FILE-EXPR-* cards, and TEST-COMPILER-PARSER, with paths relative to that module.
  COMPONENT-TEMPLATE-PARSER and every decision card stay in this plan — plans
  cannot connect cards across repos, and ~45 cards here connect to the
  component.
- `../puzzle-pieces` — the `@magic-spells/puzzle-pieces` npm transport
  (registry + demo + its own constellation root). Version must equal this
  package's exactly (the D32 major.minor lock); `release:prep` asserts it and
  prints the pieces publish in the release order.
- `../puzzle-devtools` — the Chrome DevTools extension (D100).
  `private: true`; its `@magic-spells/puzzle` dep is `file:../puzzle`, so its
  vitest suite always runs against the working tree, and CI runs it on every
  push — a framework breaking change fails the build the day it lands.
- `../puzzle-eslint` / `../puzzle-prettier` — the .pzl lint/format plugins.
  Both vendor JS ports of the section splitter/lexer in
  `../puzzle-lang/parser`, so grammar changes must land there too — CI
  runs their suites on every push. Train-versioned, not yet published.

Each package keeps its own npm install and lockfile — there are deliberately
no npm workspaces (editing any package's dependencies means regenerating its
lockfile, or `npm ci` hard-fails). The three editor grammars
(puzzle-vscode/sublime/zed) stay in separate repos and are **not part of the
npm release train**: each is **dev-install only** — cloned and linked into the
editor by hand, never published to a marketplace — and each is **versioned
independently** of the framework (all three are stamped `0.5.0` on their own
`release/0.5.0` branches, which carry the 0.9.0 grammar plus the 0.10.0 sweep;
puzzle-vscode and puzzle-sublime are tagged `v0.5.0`, the 0.9.0 grammar).
Because they carry their own copy of the template grammar, sweep all three
whenever the grammar changes, as a PR into a new `release/x.y.z` in each repo;
the 0.7.0 sweep added dotted tags, `<Snippet>`, and the `\{` / `\}` brace
escape in text and attribute values, the 0.8.0 sweep added the expression
language, and the 0.10.0 sweep (PR #8 in each repo, merged into
`release/0.5.0`) added the `<Outlet>` marker and, in puzzle-vscode, the
`data({ … })`, `share()` and `setState()` snippets. The absorbed puzzle-pieces and
puzzle-devtools repos are archived on GitHub, never deleted.

## Architecture at a glance

### Browser runtime (`client-runtime/`)

- `app.js`: `PuzzleApp` construction, service wiring, lifecycle hooks, mount /
  unmount, HMR restore, morph-handler forwarding.
- `router/router.js`: path/hash/memory routing, nested route chains,
  load-then-atomic-commit navigation, layouts/outlets, scroll restoration,
  transitions, SSG takeover; `router/routeViews.js` builds `router.views`
  and checks `agent` fields (D183).
- `views/PuzzleView.js`: model/local state layers, tracked `data()`, refresh,
  lifecycle, refs, memoization, skeletons, animation hooks.
- `views/ViewNode.js` + `views/viewManager.js`: vnode representation, DOM
  mount/patch, keyed reconciliation, components, slots, islands, refs, events.
- `views/componentSlot.js`: D180 compiler-support `dynamicComponent`
  helper for `<Component>`; ordinary component vnodes inside
  a stable comment-bracketed range, gated by `__PUZZLE_HAS_COMPONENT_SLOT__`.
- `views/listBlock.js`: one persistent row state per key for an item-form
  `{#for}` site — the row's item, index, stored record revision, live handler
  scope, cached vnode subtree and nested blocks; returns the cached subtree for
  a row whose inputs did not change (D170). Reached through the package root's
  `listRows` compiler-support export, which a compiled module imports as `__l`
  only when it lowers a loop — `PuzzleView` must never import it, or a loop-free
  app pays for the module.
- `renderRev.js`: the `RENDER_REV` Symbol alone, with no imports — `store.js`
  stamps a record's last notification sequence onto it, `views/` compares
  against it, and neither side may import the other.
- `scheduler.js`: the one frame scheduler shared by store flushes, view
  renders, `app.idle()` and `renderTick()`; steps on timers in a hidden tab
  (D63, D185, D188).
- `views/animate.js` + `views/visibility.js`: WAAPI animation normalization and
  shared IntersectionObserver scheduling for visible-trigger enters.
- `datastore/store.js` + `model.js`: core records, schema builders, validation,
  relationships, subscriptions, and persistence; `datastore/adapter.js` is the
  opt-in server read/write sync runtime.
- `formatters*`: the function library registry (the standard functions plus
  the app's own), missing-name guard, built-in tree-shaking.
- `display.js`: the one value-printing rule (D173 V6). `sanitize.js`: the
  allowlist sanitizer behind `raw` (D174), shared by the browser and prerender.
- `i18n.js`: the translations service behind `t` and `ctx.i18n` (D175).
- `hot.js`: development-only template swaps (D209), imported only by compiled dev
  modules. A new per-view render cache or runtime import must be added there.
- `devfields.js`: development-only; typed text across a swap or a dev reload.
- `devstate.js`: development-only state snapshot/restore across full reloads;
  also owns the live-view registry and its single observer slot.
- `devtools.js`: development-only bridge to the DevTools extension hook (D100,
  SPEC §55). No hook installed ⇒ every touchpoint is a no-op; production DCE
  removes the module entirely.
- `head.js` / `headTags.js`: route head resolution. `head.js` resolves the four
  reserved `meta` fields and syncs `document.title`; `headTags.js` is
  build-time only — the SSG injector is its sole consumer (D84).
- `morph.js`: optional morph-engine integration.
- `ssg/`: route prerender orchestration, ViewNode-to-HTML serialization, and the
  shared DOM-free chain assembly used by both prerender modes.
- `static/`: `mountStatic`, the per-page browser kernel for `output: 'static'`
  (rehydrate data island, assemble + preload chain, mount over prerendered
  markup; no router). Hybrid output reuses the router takeover instead.

### Go compiler and CLI (`compiler/`)

- The parser is not here: `.pzl` section splitting, lexer, AST, template
  grammar, and positioned errors live in `../puzzle-lang/parser` (imported as
  `github.com/magic-spells/puzzle/packages/puzzle-lang/parser`), and the
  expression parser in `../puzzle-lang/expr`.
- `internal/codegen`: render-function emission, expression scoping, handlers,
  keys, inline SVG, conditional arity stabilization, golden files.
- `internal/plugin` + `internal/build`: esbuild integration, aliases, CSS
  collection, atomic output swaps, public assets, watch builds, SSG node pass.
- `internal/config` + `internal/styles`: `puzzle.json` loading and the
  Tailwind-first style pipeline.
- `internal/dev`: recursive watch, incremental rebuild, local server, SSE
  reload, terminal controls.
- `cmd/puzzle` plus scaffold/generate/pieces packages: `init`, `dev`, `build`,
  `generate`, `add`, `check`, `preview`, `upgrade`, `doctor`, `info`,
  `version`, and `--version`.
- `cmd/pzlc`: single-file compiler used by tests and tooling.

## Public invariants that are easy to break

- `.pzl` scripts are real JavaScript/TypeScript bytes. Go never parses or
  rewrites the script body. TypeScript is transpile-only.
- A compiled class stays untouched; codegen attaches `prototype.render` after
  it. `PuzzleView` is a plain class, not an HTMLElement.
- `data()` owns the replace-on-commit derived layer. `setState()` owns persistent
  local UI state; a write to a key `data()` read (through `getData()` or
  `getState()`, called before its first `await`) re-runs `data()` with the
  next render, once per burst, and any other key just rerenders (D23).
  `refresh()` is only for on-purpose re-runs: `data()` reading an instance
  field, a module variable or the clock, or a caller that needs the new
  model rendered synchronously.
- Store queries inside `data()` auto-subscribe, and on an adapter-backed model a
  tracked `findOne`/`findMany` that misses queues a fetch and re-runs the pass
  rather than committing (D161). Reads outside `data()` never fetch. A record
  prop carries identity **and a render revision**, so a child refreshes on that
  record's own mutations through `update()` or any store path (D170); a related
  record's fields, a computed getter's inputs, and a direct field assignment
  advance no revision, so a child that needs those must still re-query by id.
- Navigation loads before commit. URL/title/history, mounted tree, route
  snapshot, outgoing scroll save, and reused-ancestor state (params, snapshot,
  data, subscriptions — D146) commit together. Failed or superseded pushes do
  not partially commit.
- `<Children>` is the component default marker, `<Slot name="x">` is named
  composition, and `<Outlet>` is the router outlet (a `<Slot>` with no name is
  a compile error since 0.10, D199; `<Outlet>` in a component warns). A marker is self-closing or
  paired — a paired body is fallback content, rendered only when nothing fills
  the position (D141) — and any lowercase `<slot>`/`<children>` is a
  positioned compile error steering to the capitalized form (D134). A
  `<Snippet>` body is a composition **leaf** — no `<Children>`, `<Outlet>`, `<Slot>`, nested
  `<Snippet>`, or `ref=` inside one (D166). A tag is a component when its
  first character is anything but an ASCII lowercase letter — the only
  characters that can begin an HTML element name — so `<Card>`, `<Übersicht>`
  and `<概要>` are components and `<straße-karte>` is a custom element; a
  component name is validated as `Ident('.'Ident)*` with JavaScript
  identifier rules, so the dotted family form `<Frame.Wrapper>` is legal and
  `<Frame-x>`, `<Frame:Wrapper>`, and `<Slot.Foo>` are not (D167).
- `<Component>` selects only compiled constructors already imported by its
  caller (D180, SPEC §67). `is={ value }` forwards normal default children;
  nullish is empty. `is={ cards[key] }` reads an ordinary map of imported
  constructors. Only `is` may read imports and simple module declarations
  directly (template locals → module bindings
  → data); destructured bindings need an alias or `data()` exposure. Other props,
  ordered `{...props}` spreads and children keep data scope; `name` and
  `from` are ordinary forwarded props. Missing or non-expression `is` is a
  compile error. A constructor swap completely tears down the old instance
  before mounting the new one
  with current props. `Component` is reserved as a tag/family root; rename a
  user file or import used under that name. No registry or runtime module
  lookup; component `bind:` remains unsupported (D147).
- Opt-in runtime features (`flip`, `raw()`, `<Portal>`, snippets,
  `<Component>`, library functions) ship only when the `.pzl` usage scan sees
  them written in a template (D89). A `flip` passed through a `{...spread}` is
  invisible to the scan, so write `flip` directly on the row; `flip` on
  `<Component>` is a compile error (wrap it in an element).
- DOM listeners are per-node and patch-managed. Component `@event` bindings
  are callback props, not custom DOM events; there is no `$emit`.
- Template text is not HTML-entity decoded and interpolations become text
  nodes. `{#svg}` is the explicit compile-time raw-markup exception, and
  `raw()` (sanitized) and `newline_to_br()` (escaped) are the runtime ones,
  legal only as the outermost call of a text interpolation (D174).
- `island` freezes an element's children after mount; its own attrs/listeners
  still patch. Components, slots, and view roots cannot be islands.
- Production defaults to ES2022, minification, and console stripping. Set
  `build.dropConsole: false` to preserve console calls.
- One-shot builds stage and atomically swap `dist/`. Failed builds preserve the
  last good output. Public files may not collide with generated output names,
  case-insensitively.

## Working conventions

- Use `rg` / `rg --files` for discovery. Preserve unrelated user changes in a
  dirty worktree.
- Keep changes narrow. Do not add abstraction layers for hypothetical needs.
- Generated `.pzl` templates must remain compiler-tested.
- Function is the project term for the template library (`round`, `date`,
  `t`, …); never call one a filter or a pipe. Apps register theirs under the
  `functions` config key; `formatter` survives only in the runtime's internal
  names (`ctx.formatters`, the registry), which no app writes.
- Future or rejected features must be clearly labeled. Do not describe them as
  shipped.
- Update current-state prose in card bodies. Keep only durable, surprising
  constraints in card notes. Do not append verification diaries; git already
  records them.

## Model policy

When the session model is Fable-class, do planning, design, review, and
Constellation truthing yourself. Delegate substantial code-writing to Opus
agents with a tight brief and verify their work. Small mechanical edits do not
need delegation.
