---
name: puzzle
description: >
  Triggers on any work building or editing a Puzzle framework app: .pzl files,
  "puzzle view", "puzzle component", "PuzzleApp", "puzzle routes", "puzzle build",
  "puzzle dev", SSG/static export of a Puzzle app, or work in a repo containing
  puzzle.json. Covers app structure, .pzl anatomy, events, routing, the data
  layer, testing and fixtures, loading skeletons, morph transitions, static
  prerendering rules, and puzzle-pieces conventions.
version: 1.3.0
---

# Puzzle Framework — App-Builder Guide

Puzzle is Magic Spells' SPA framework: single-file `.pzl` components compiled by
a Go + esbuild toolchain, with an optional static-prerender (SSG) mode. Puzzle is
NEW — assume you have no training data about it; this skill is the source of
truth, and Puzzle is not React/Vue/Svelte (no hooks, no `$emit`, no SFC
`<template>` conventions). When you need more than this file covers, learn from
the working example apps in `packages/puzzle/examples/` at
https://github.com/magic-spells/puzzle (`packages/puzzle/examples/todos` is the
canonical app).

## App skeleton

```
my-app/
├── puzzle.json            # { "styles": { "use": ["tailwindcss"] }, "output": "static" or "hybrid" }
└── app/
    ├── app.js             # new PuzzleApp({ target: '#app', routes, models, functions }); MUST `export default app` for prerender modes
    │                      #   (app.ts in a TypeScript app — the build takes app/app.ts over app/app.js and refuses both)
    ├── routes.js          # route table (see below)
    ├── public/index.html  # the shell: #app mount + <script type="module" src="/app.js">
    ├── styles/styles.css  # global entry; Tailwind v4 via the config's styles pipeline
    ├── layouts/*.pzl      # chrome with <Outlet/>
    ├── views/*.pzl        # pages
    ├── components/*.pzl
    ├── locales/<tag>.json # translations, only with `i18n` in puzzle.json (see Translations)
    └── models/*.js
```

CLI (bin `puzzle`, installed with `@magic-spells/puzzle`; needs Node 24 or later):
`dev` (template and style edits swap in place; other edits reload with state kept), `build` (`--static`,
`--hybrid`, `--mode production|development`), `check` (run the app-installed
TypeScript compiler over `.pzl` scripts and template expressions), `preview`
(serve an existing `dist/` with production-host semantics), `init` (`puzzle create`
is the same command; `--template default|static`, the second an `"output": "static"` site; `--typescript`
scaffolds `<script lang="ts">` components, `.ts` modules with an `app/app.ts`
entry, a strict tsconfig and an `npm run check` script), `generate` (TypeScript stubs — `<script lang="ts">`,
`app/models/<name>.ts`, an `index.ts` family barrel — when the project root
has a `tsconfig.json`),
`add` (tailwind integration, `piece <name…>`, `theme <name…>`, `deploy <host>`,
`skills`),
`upgrade`, `doctor`, `info`.

- Inside a project, run the CLI as `npm run dev`, `npm run build` or
  `npx puzzle <command>`, never a bare global `puzzle`: the project's own CLI
  always matches its installed `@magic-spells/puzzle`. A CLI 0.10 or later from
  another 0.x minor stops `build`, `dev`, `check`, `generate` and `add piece`,
  naming both versions, and `puzzle doctor` fails its runtime row the same way;
  an older one builds against the wrong runtime without a word.
- `dev` and `build` both take `--fixtures` (see Fixtures below).
- `dev` and `build` both take `--profile-build` (or `PUZZLE_PROFILE_BUILD=1`):
  per-phase timing tables on stderr — check it before guessing why a build or
  save feels slow.
- A busy `--port` is not fatal: `dev` scans upward for the first free one and
  warns when it moved. `--strict-port` restores bind-or-fail.
- `puzzle upgrade` lists the global CLI and the current project's
  `@magic-spells/puzzle` with their versions, then asks about each one that is
  behind (`--check` only lists, `--yes` upgrades all). Without a terminal it
  upgrades only the install it was run from and prints the command for the
  other, so in a script pass `--yes` (it upgrades the project too, across a
  breaking release if there is one) or run that command.
- `puzzle upgrade skills` refreshes the installed agent skill from the running
  binary. `puzzle upgrade` also offers the refresh after it installs a new
  version. Re-running `puzzle add skills` skips an install that is already
  current and asks before replacing an older one (a non-interactive run needs
  `--force` for that).
- Upgrading from 0.9: `npx puzzle check` lists every site 0.10 renamed (a bare
  `<Slot/>` router outlet, `this.setData(`, positional `data(params, props)`,
  the `formatters` config key) and fails; `npx puzzle check --fix` rewrites them
  (`<Outlet/>` in layouts and views, `<Children/>` in components), then
  type-checks.

## Build configuration

Public values that vary by environment belong in the top-level `env` object of `puzzle.json`:

```json
{
  "env": {
    "API_URL": "${API_URL:-http://localhost:3000}",
    "BETA": false
  }
}
```

```js
// app code (including .pzl scripts)
fetch(import.meta.env.API_URL + '/users');
```

Keys must be JavaScript identifiers; values must be strings, finite numbers or
booleans. The compiler substitutes JSON literals in build, dev and prerender
bundles; these values are written into the public bundle, so secrets do not
belong in them. `import.meta.env` is always an object (empty without config),
and undeclared keys read `undefined`; destructuring and computed reads work.

`"${NAME}"` is filled from the environment variable `NAME` when the CLI reads
the config, and `"${NAME:-default}"` falls back when it is unset or empty.
Without a default, an unset variable is an error. Placeholders work in `env`,
`site` and `dev.proxy` targets (an unset target leaves its prefix unproxied);
write `$${` for a literal `${`. Puzzle adds no `.env` loading, modes or
built-in keys. `puzzle.json` may hold `//` and `/* */` comments but no trailing
commas, and a key it does not define is an error. Saving the file
restarts a running `puzzle dev` with the new settings; a changed environment
variable needs a new `puzzle dev`.

For TypeScript, reference `@magic-spells/puzzle/puzzle-env` and augment the global
`ImportMetaEnv` interface with exact keys, for example
`interface ImportMetaEnv { readonly API_URL: string; readonly BETA: boolean; }`.
A view test under Vitest sees Vitest's own `import.meta.env`, not the values in
`puzzle.json`; supply test values through Vitest's configuration.

Production builds default to ES2022, minification, and **console stripping** —
set `"build": { "dropConsole": false }` in puzzle.json to keep console calls.
Linked source maps are **opt-in** in production (`"build": { "sourceMap": true }`);
dev always emits them. Note that a JSON `null` means "unset" for these keys, not
`false`.

**Code splitting.** By default the SPA build emits ONE app bundle
(`dist/app-<hash>.js` in production) and a dynamic `import()` is inlined into
it — a heavy on-demand dependency (mermaid, a chart library, an editor) is paid
for on every page load. Set
`"build": { "splitting": true }` and each dynamic `import()` becomes a lazy chunk
under `dist/chunks/`, fetched by the browser only when that code path runs.
The build adds `modulepreload` links to the shell for the entry's transitive
static-import chunks; lazy chunks stay on demand. esbuild's ESM splitting has
no chunk-loader runtime, so it adds no runtime bytes. Notes:

- **Production names are content-hashed by default, split or not:**
  `app-<hash>.js`, `styles-<hash>.css`, and `app-<hash>.css` when the entry
  imports CSS; the shell's references are rewritten to match. Set
  `"build": { "hashNames": false }` for the fixed `app.js` / `styles.css` (preloads
  stay on with splitting). Development builds keep fixed names and add no
  preloads. `public/` files are never renamed.
- Hashing needs a shell reference to `/app.js`, `./app.js` or `app.js` (and the
  same for `styles.css`). With `hashNames` unset, an unreferenced file (or one
  another `public/*.html` page names by its fixed name) keeps its fixed name and
  the build warns once for it; an explicit `"hashNames": true` fails on a shell
  with no entry reference and rewrites the other public pages. Choose
  `"hashNames": false` when another page or a host rule needs a fixed URL.
- `"pageFiles": 3` beside `"splitting": true` merges the lazy pages into three
  files in production, for an app whose build has dozens of small chunks. Opening
  a page also downloads the pages merged with it.
- **`chunks/` becomes a reserved output name** while the flag is on: a
  root-level `public/chunks` asset fails the build (as `app.js` already does).
- `"output": "static"` always splits its own per-page bundles and ships no app
  entry. Its page modules and stylesheet are hashed in production too;
  `"hashNames": false` keeps the fixed names. `hybrid` splits like the SPA.
- The build's size banner prints a **largest-dependencies** breakdown from
  esbuild's metafile and, in production, flags any single dependency over
  200 KB — the signal to move it behind a dynamic `import()`. Your own code and
  the framework itself are listed but never flagged.
- With splitting on, vendoring a chunked ESM build as a static asset (loading it
  through a variable URL so esbuild leaves it alone) is no longer necessary —
  write a plain `await import('pkg')` instead.

**Dev API proxy.** `"dev": { "proxy": { "/api": "http://localhost:3091" } }` forwards
matching prefixes to a backend so the app can use same-origin paths
(`apiURL: ''`) with no CORS middleware. Paths are forwarded unrewritten, and the
backend sees the browser's `Host` (`localhost:<dev port>`), as a local backend
expects. A hosted API that picks the site by `Host` answers that with an error
page (404, 403 or 421) or the wrong site; for one, write Vite's object form,
`'/api': { target: 'https://api.example.com', changeOrigin: true }`, which sends
the target's host instead. As in Vite, `changeOrigin` changes `Host` only (for
WebSocket upgrades too) and never `Origin`, so a backend that checks `Origin`
against `Host` (Django's CSRF check, Rails, Go WebSocket servers) rejects POSTs
and WebSocket connects through it. Unlike Vite, the string form never sets it,
and only `target` and `changeOrigin` are read: Vite's `rewrite` and other
options are ignored, and a path in the target URL is dropped. A `/` prefix and
two prefixes differing only by a trailing slash are both config errors — proxy a
specific prefix.

## .pzl anatomy

Template markup + `<script>` (+ optional `<style>`, `scoped` supported):

```html
<puzzle-view>
  <button class={ classes } @click={ increment }>{ number_with_delimiter(count) }</button>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Counter extends PuzzleView {
  data() { return { count: this.getData()?.count ?? 0 }; }  // runs at render — and under NODE during prerender
  events = {
    increment: () => this.setState('count', this.getData().count + 1),
  };  // handlers should be arrow functions in the `events` class field so
      // `this` is the component — method shorthand gets the events object as `this`
      // (development builds warn when a non-arrow handler uses `this`)
  mounted() { /* browser-only setup: listeners, intervals, DOM */ }
  destroyed() { /* MANDATORY cleanup of window listeners/intervals */ }
}
</script>
```

`data()` takes **one object**: `data({ params, props, shared })` — route
params, props, and what ancestors share. Destructure only what you use
(`data({ props })`, `data({ params })`, `data()`); the old positional
`data(params, props)` is gone (0.10.0, D197) and gets the object as `params`.

`share()` hands values and callbacks to every view a component's template
mounts, at any depth and through slots, under `shared.<camelCaseClassName>`
(`Tabs` → `shared.tabs`). It takes the same object, runs after each `data()`
commit, and must be synchronous. `shared` is always an object, so
`data({ shared: { tabs = {} } })` is safe; handlers read `this.shared`.
Children change the parent only by calling a shared callback
(`select: (id) => this.setState({ active: id })`); there is no `setShared()`.
The nearest same-named ancestor wins, and a layout's `share()` does not reach
its routed page. A view whose `data()` read a changed key runs `data()` again
after the sharer renders and before the sharer's `afterUpdate()`, so a view
that render removes does not run. Don't name a component `Params`, `Props` or
`Shared`.

Names starting with `__` belong to the compiler: don't define `__`-prefixed
fields or methods on a component (`__c`, `__lists`, `__walk`,
`__propRevs`, …) or bind them in a `<script>` (`__l`,
`__e`, `__r`, `__L0`, …; binding one the compiled template also emits,
such as `__l` beside a `{#for}`, is a compile error).

Template syntax: `{ expr }` — a JavaScript-shaped expression (see *Template
expressions* below; a display transform is a function call, `{ currency(price) }`),
`{#if}/{:else if}/{:else}/{/if}`, `{#unless}`, `{#for item in items, i}`
(trailing `, name` binds the index), `{#case}/{:when}`, `{#raw}…{/raw}` (brace
grammar off inside — literal braces compile as-is, HTML still parses; no
nesting, and attribute-value use is a compile error; a single literal brace
anywhere, attribute values included, is `\{` / `\}` — e.g. `pattern="[0-9]\{5\}"`),
`@event={ handler }` with modifiers, component imports used as capitalized tags
(dotted family members too — `<Frame.Wrapper>`), and `<Component>` for runtime
selection from imported constructors (puzzle ≥ 0.9.0; below). A range loop binds its
counter after the range: `{#for 1...n, i}`. HTML void elements (`<br>`,
`<img …>`, `<input …>`) need no `/>`, and a closer such as `</br>` is a
compile error.
`<script lang="ts">` for TypeScript (build remains transpile-only; run
`puzzle check` separately for static checks). Name the props interface on the
base class — `class Card extends PuzzleView<CardProps>` — and the script reads
its props typed, with no cast.

The function library is the standard set shared with Sites plus the
PuzzleKit-only `link` and `timeago`; a template calls one by name, and calls
nest (`{ truncate(capitalize(title), 40) }`). Text: `capitalize` (first
character only — `iPhone` stays `IPhone`), `truncate(s, n, '…')`,
`strip_html`, `strip_newlines`, `pluralize(n, 'comment')` → `3 comments`
(prints the count too; irregular `pluralize(n, 'person', 'people')`), `escape`
(an identity on text). Numbers: `round(v, places)` (half away from zero, a
number), `currency(v, '$', 2)` → `-$1,234.50`, `percentage(v, places)` (the
number as written: `12.5` → `13%`), `number_with_delimiter(v)` (viewer locale;
a second argument forces the delimiter), `compact_number(v)` → `1.2K`. Values:
`json(v)`. Markup: `raw` and `newline_to_br` (see Rendering HTML below). Dates:
`date(v, preset)`, `time(v, preset)`, `datetime(v, preset)` with presets
`short`, `medium`, `long`, `iso` — no preset is `date` medium (`Sep 24, 2026`),
`time` short (`3:04 PM`), `datetime` medium date + short time;
`date(v, 'short')` is date-only (`9/24/26`), so a short date-and-time stamp
is `datetime(v, 'short')`. A literal preset the standard functions do not know
(`time(at, 'shrot')`) is a build warning, and at run time an unknown preset
renders the default. `in_timezone(v, 'America/New_York')` re-expresses an
instant and returns a `Date`, which prints nothing on its own, so format it:
`date(in_timezone(v, 'America/New_York'))`. `t(key, vars)`
translates (below); `link(path)` builds an href (Routing). What a JavaScript
method or `Math` global already says is not a function: write
`name.toUpperCase()`, `.toLowerCase()`, `.trim()`, `.replaceAll(a, b)`,
`tags.join(', ')`, `Math.floor(x)` / `ceil` / `abs`. There are **no list
functions** either — shape a list with array methods (`items.filter(…)`,
`.toSorted(…)`, `.at(-1)`) or in `data()`. A removed 0.7 name written as a
call (`upcase(name)`) is NOT a compile error: it passes the value through
unchanged, with a dev error naming the replacement, so convert an old pipe
to the method, never to a same-named call. App functions register through the
`functions` config map (the pre-0.10 `formatters` key throws) and are called
like the built-ins: `{ specialFormat(product.title) }`. Don't register one under a
standard name (it wins, with a dev warning, and changes what the name means).
Keep an app function a pure function of its arguments: a cached `{#for}` row
or a kept snippet does not re-run its calls, so one that reads the clock or other ambient state
freezes. Compute such values in `data()`.

### Rendering HTML: `raw` and `newline_to_br` (puzzle ≥ 0.8.0) — security

`{ raw(post.bodyHtml) }` renders a value as real HTML, and it is **always
sanitized** — there is no unsanitized escape hatch, by design:

```html
<article class="prose">{ raw(post.bodyHtml) }</article>
<p>{ newline_to_br(comment.text) }</p>        <!-- escaped text, real <br>s -->
<div>{ raw(truncate(post.bodyHtml, 300)) }</div>
```

- **What survives:** paragraphs, headings, lists, tables, `b`/`i`/`em`/
  `strong`/`code`/`pre`/`blockquote`/`br`/`hr`, `span`/`div`, links
  (`<a href>`, plus `target` only as `_blank`, which always gets
  `rel="noopener noreferrer"`) and images (`<img src srcset alt width
  height>`), plus `class`, `id`, `title`, `lang` and `dir` (DOMPurify's
  defaults). `id` is kept verbatim for heading anchors and styling — except
  on `<img>` (it would clobber properties of a `<form>` it lands in) and
  except an id starting with `__` (framework globals and dev hooks).
- **What is removed:** `<script>` with its contents; `<style>`, `<iframe>`,
  `<object>`, `<embed>`, `<svg>`, `<math>`, `<template>`, `<noscript>` with
  their contents; forms and inputs (their text stays); every `on*` handler;
  `style`, `name` (never kept — it is what reaches `document.<name>`) and any
  author `rel`; any `target` other than `_blank` (a named target sets
  `window.name` in the opened page; `_top`/`_parent` escape a frame); and any
  `href`/`src`/`srcset` URL that is not relative or `http(s)` (links also
  keep `mailto:`/`tel:`) — obfuscated `JaVaScRiPt:`, entity-encoded,
  control-character-prefixed and whitespace-split schemes included.
- **`class` and `id` survive, so untrusted HTML can reach your CSS and your
  global names.** For HTML your own editors write, that is the point
  (Tailwind `prose` tweaks, callouts, `#section` anchors). For untrusted user
  HTML it is a UI and naming risk, not code execution:
  - `class` can pull in your overlay utilities — a `fixed inset-0 z-50` block
    can cover the page or fake a dialog. Render user HTML inside a container
    that contains it: `contain: layout paint` (plus `relative
    overflow-hidden`), so fixed/absolute children are clipped to the box.
  - Every kept `id` becomes a `window[id]` named property when the page has no
    global of that name: `<a id="CONFIG" href="…">` makes `window.CONFIG` that
    element for code that reads an optional global (`window.CONFIG ??
    defaults`). Don't read optional globals by bare name, and expect a user
    id to collide with your own ids — skip-link targets, `label for`,
    `aria-labelledby`. (GitHub-style `user-content-` id prefixing would avoid
    both; PuzzleKit keeps ids verbatim instead, so in-content anchors work.)
  - Prefer `newline_to_br` (or plain `{ text }`) for user-typed text.
- **`raw` must be the OUTERMOST call of a TEXT interpolation, with one
  argument.** Anything else is a compile error: `{ raw(x).trim() }`,
  `{ escape(raw(x)) }`, `{ raw(x) + 'a' }`, `title={ raw(x) }`,
  `<Card body={ raw(x) } />`, `raw(a, b)`, or `{ raw(x) }` inside a raw-text
  element (`<script>`, `<style>`, `<textarea>`, `<title>`, `<noscript>`,
  `<xmp>`, `<iframe>`, …). Pass markup to a component as a string prop and
  call `raw` on it inside the component's own template.
- **App functions can't inject markup.** Registering your own `raw` does
  nothing for templates (a dev warning says so): the compiler lowers the name
  itself. Don't try to build HTML strings in a custom function — they print
  as text.
- **Still treat it as untrusted-content rendering.** Sanitizing makes the
  markup inert, not trustworthy: a user can still post links and images.
  Prefer `newline_to_br` (or plain `{ text }`) for user-typed text, and keep
  `raw` for CMS/rich-text fields.
- The output renders as sibling nodes with no wrapper element and prerenders
  identically in `hybrid`/`static` output. Cost: ~2.3 KB gzip in an app that
  uses `raw` (the sanitizer), ~0.4 KB in one that only uses `newline_to_br`,
  nothing otherwise.

**Dynamic URLs are guarded** (puzzle ≥ 0.9.0). A brace or mixed `href`,
`src`, `action`, `srcset` (and the other URL attributes) drops a
`javascript:` or `vbscript:` value, and `data:` outside image positions: the
attribute is omitted, and development warns. Static attributes are trusted,
and a literal head that fixes the scheme (`href="/users/{ id }"`) skips the
check. A dynamic `srcdoc` on `<iframe>` is a compile error unless every
`sandbox` attribute on that iframe is static and none allows scripts
(`sandbox=""`); for user HTML, prefer the sanitized `raw` function.

Rules that bite:

- **Text is text.** Template text is NOT HTML-entity decoded and interpolations
  become text nodes — you cannot inject markup through a plain `{ expr }`. The
  only ways markup gets in are compile-time `{#svg 'path.svg'}` inline SVG and
  the sanitized `raw` function (see Rendering HTML above). `{#raw}` is
  neither — it only turns the brace lexer off; no runtime value can reach
  inside it.
- **What prints.** `null`, `undefined`, `NaN`, ±Infinity and objects (a `Date`
  included — format it with `date(v)`) print nothing; an object also warns in
  development. A list prints comma-joined in text, but in a brace-only
  attribute it is a space-joined token list that drops `false` and empty items,
  so the clsx idiom `class={ [active && 'on', 'btn'] }` writes `class="btn"`;
  an object in a brace-only attribute omits the attribute, as `false`/`null` do.
- **Whitespace renders like HTML** (puzzle ≥ 0.8.0). A line break between
  text and an element (either order) is one space, so prose may wrap around
  `<code>`, `<a>` or `<b>` freely; a line break between two elements, or at a
  parent's first/last child, is dropped, so stacked buttons get no gap. To
  keep text and an inline element touching, write them on one line with no
  whitespace between. `<pre>` and `<textarea>` bodies keep their bytes exactly
  (only the newline right after the start tag is dropped), so don't indent
  their contents with the template — bind them (`<pre>{ code }</pre>`,
  `value={ text }`) or dedent.
- **Template expressions are JavaScript, from a closed table** (puzzle ≥
  0.8.0). One grammar, parsed once and shared with Sites: literals, template
  literals, arrays and objects; `a.b`, `a?.b`, `a[i]`; the operators with
  JavaScript precedence (`+ - * / %`, comparisons, `== != === !==`, `&& || !`,
  `??`, `?:`). Count with `.length` (a string counts UTF-16 units, as in
  JavaScript); fall back with `??` (not `||`, which swallows `0` and `''`).
  JavaScript semantics include its sharp edges, which 0.7's coercing
  formatters hid: a string method throws on a non-string
  (`{ zip.toUpperCase() }` on a number sends the view to `errorView`), so
  coerce with `String(zip ?? '')` first; `+` with a string concatenates
  (`Number(count) + 1`); `.replace()` replaces only the first match
  (`.replaceAll()`); `.split()` needs its separator; and `.toSorted()`
  without a comparator compares as text, so pass one
  (`items.toSorted((a, b) => a - b)`).
  Calls are three kinds: a **function** by name (`currency(price)`, the library
  above plus the app's own); a **method** from the table on a string
  (`trim`, `toUpperCase`, `toLowerCase`, `includes`, `startsWith`, `slice`,
  `split`, `replace`, `replaceAll`, `padStart`, …), an array (`filter`, `map`,
  `find`, `some`, `every`, `reduce`, `includes`, `join`, `slice`, `at`,
  `toSorted`, `toReversed`, `flat`, …) or a number (`toFixed`, `toString`);
  and the **globals** `Math.*` (`round`, `floor`, `ceil`, `abs`, `min`, `max`,
  …), `Number(x)`, `String(x)`, `Boolean(x)`, `parseInt`, `parseFloat`,
  `isNaN`, `isFinite`, `encodeURIComponent`, `decodeURIComponent`,
  `encodeURI`, `decodeURI`, `Array.isArray(x)`,
  `Object.keys/values/entries(x)` — not `atob`, `btoa` or `structuredClone`.
  Arrow functions go only in call arguments:
  `{#for t in todos.filter(t => !t.done)}`, `{ items.map(i => i.name).join(', ') }`.
  No method mutates: there is no `push`, `sort`, `reverse` or `splice` — use
  `toSorted` / `toReversed`. Everything else is a compile error that names the
  replacement: other methods, `new Date()` and `Date.now()` (dates reach a
  template from `data()` and print through `date()`), `JSON.stringify(x)`,
  `**`, bitwise operators, spread, regex literals, comments, assignment,
  `typeof`/`in`/`instanceof`. Reading `window`, `document` or `globalThis` as
  a value is a compile error: read what you need in `data()` and return it.
  Other browser names (`location`, `localStorage`, `console`, …) are ordinary
  data fields, so `{ location }` prints a `data()` field named `location`. A 0.7 pipe
  (`{ price | currency }`) is a compile error at the `|` that says to write
  `currency(price)` — after a removed formatter (`| upcase`) it names the
  replacement instead; there is no bitwise OR. **`this` is not a template
  identifier**: a template never reaches the view instance, so `this` in a
  value, a block header, a function argument, or an `@event` handler's
  arguments or ternary condition is a compile error. Every value a template
  shows comes through `data()` — move a getter's body into a `data()` field,
  and read the local state it depends on with `getData()` there; a later
  `setState()` of that key re-runs `data()` on its own.
  Member access is guarded, so `{ user.address.city }` prints nothing when
  `address` is missing instead of throwing (`?.` is legal but unnecessary),
  and a method call on a missing value prints nothing too (dev warning). A
  bare call names the library, so a data field is never callable; a bare read
  names `data()`, except the `<Component>` `is` attribute may read script module
  bindings directly. A missing collection or a non-list loops zero times (dev
  warns on a non-list; range bounds truncate to whole numbers), so a string's
  characters are `{#for c in text.split('')}`. `==` keeps its
  JavaScript meaning; `x == null` is the absence test. Object literals work as
  function arguments (`{ t('cart.count', { count: n }) }`) but cannot START an
  expression. A component with no `data()` reads its props by bare name
  (`{ tone }`).
- **Handlers are the one door into the view.** `@click={ save(items.length - 1) }`
  calls the view's `save` with arguments in the same expression language,
  evaluated when the event fires. An `@event` value is always a call to a
  view handler, a handler's bare name (`@click={ save }`), or a ternary
  choosing one; a bare call there names the view's handler first (a handler
  sharing a library function's name draws a dev warning). Inside its
  arguments `event` is the DOM event, and a chain rooted at it is
  unrestricted — `@input={ rename(event.target.value) }`,
  `@click={ pick(event.target.closest('li')) }`. Call `event.preventDefault()`
  inside the handler method (or use `:prevent`), never as the handler value.
  Calling a template binding (a loop item, a snippet parameter, an arrow
  parameter) is a compile error. Outside handlers a data field or prop named
  `event` reads as data (`<EventCard event={ item } />` works), but a template
  that both reads one and uses `event` inside a handler is a compile error:
  rename the field or prop.
- **`puzzle check` types the language where a type is known.** Methods are
  checked as the same JavaScript methods and library calls against the function
  signatures (an app function is `any`), and template handlers against the
  component's `events`, each error at its line and column. A value read from
  `data()` is `any`, so a misspelled data field (`{ user.nmae }`) or a method
  its real type lacks passes unreported. The check adds the ES2019–ES2023
  string and array libs whatever the app's `target`, so `.at()`,
  `.replaceAll()` and `.toSorted()` type in templates — and in that file's
  `<script>` too, which can hide a method your `target` lacks from the check
  (the build is unaffected). `puzzle check` needs TypeScript 7 or later. In an
  `app/app.ts` app `puzzle dev` prints the same errors after each save (`dev.check`
  in `puzzle.json` turns that on or off).
- **Four marker tags, one meaning each.** `<Children/>` marks where a
  component's default children render; `<Slot name="x"/>` declares a named
  region (the caller routes a direct child in with a static `slot="x"`
  attribute); `<Outlet/>` is the ROUTER outlet in a layout or view, where a
  child route or routed view renders (a `<Slot>` with no name is a compile
  error since 0.10);
  `<Snippet>` passes a reusable template that the component may stamp repeatedly
  with fresh data. Composition `<Children>` and named `<Slot>` markers may carry
  data attributes, and a snippet declares matching parameters as bare
  attributes; binding is by name. `fits="x"` routes it to `<Slot name="x">`,
  while omitted `fits` targets `<Children>`. Children, Outlet and Slot markers may
  be paired with fallback content, which supplied content replaces entirely —
  and content only counts when it renders something, so a false `{#if}` or an
  empty `{#for}` at the call site shows the fallback (the empty-state idiom).
  When siblings follow a marker in the component's template, keep its fallback
  to ONE root element: a fallback whose node count differs from the content's
  shifts those siblings on every flip, and the positional patcher remounts
  them (lost focus, reset child state). One marker per name on any render path: the same `<Children/>` in both
  branches of an `{#if}/{:else}` is fine, twice on one path is an error. A
  Snippet must be paired and be a direct child of a component call; composition
  markers and `ref=` are forbidden inside its body. Lowercase
  `<children>`/`<slot>`/`<snippet>` steer to the capitalized marker spellings
  with compile errors.

  ```html
  <UserList>
    <Snippet fits="row" user><strong>{ user.name }</strong></Snippet>
  </UserList>

  <!-- inside UserList.pzl: one marker in the loop produces N stamps -->
  {#for user in users}<li key={ user.id }><Slot name="row" user={ user } /></li>{/for}
  ```

- **Component families are dotted tags + a barrel** (puzzle ≥ 0.7.0). A
  capitalized tag must be `Ident('.'Ident)*` — `<Card>` or `<Frame.Wrapper>`;
  a dash, a colon, or an empty segment is a compile error, and a marker name
  (`Children`/`Outlet`/`Slot`/`Snippet`/`Portal`/`Component`) cannot be a family root. A dotted tag
  is a plain member expression resolved against module scope, so group the
  family in a directory with a plain JS barrel — `.pzl` stays ONE class per
  file, and there is no registry or compiler magic:

  ```js
  // app/components/Frame/index.js — beside Frame.pzl, Wrapper.pzl, Content.pzl
  import Frame from './Frame.pzl';
  import Wrapper from './Wrapper.pzl';
  import Content from './Content.pzl';

  export { Frame, Wrapper, Content };
  export default Object.assign(Frame, { Wrapper, Content });
  ```

  ```html
  <!-- import Frame from '@/components/Frame'; -->
  <Frame><Frame.Wrapper><Frame.Content>…</Frame.Content></Frame.Wrapper></Frame>
  ```

  `puzzle generate component Frame --family Wrapper,Content` scaffolds it all.

- **`<Component>` chooses an imported constructor** (puzzle ≥ 0.9.0). Every
  possible component must already be imported by this file. There is no lazy
  manifest, global registry or runtime string-to-module lookup.

  ```html
  <puzzle-view>
    <div>
      <Component is={ current } title={ title } @close={ close }>
        <p>Default content for the selected card</p>
      </Component>

      <Component is={ cards[embed.type] } {...embed.props}/>
    </div>
  </puzzle-view>

  <script>
  import { PuzzleView } from '@magic-spells/puzzle';
  import TaskCard from './TaskCard.pzl';
  import BacktestCard from './BacktestCard.pzl';
  const cards = { task: TaskCard, backtest: BacktestCard };

  export default class EmbedHost extends PuzzleView {
    events = { close: () => {} };
  }
  </script>
  ```

  `current` may be a constructor returned by `data()`; `is={ TaskCard }`
  also reads the import directly. `is` forwards children as the selected
  component's normal default slot; `null`/`undefined` renders nothing.
  `is={ cards[embed.type] }` selects through an ordinary script map. A missing
  map entry evaluates to `undefined`, so it renders nothing too.

  Only `is` may read imports and simple script declarations
  directly (including later `const`/`let`/`var` declarators). Destructured
  bindings need a simple module alias or exposure through `data()`. Template
  loop/snippet/arrow bindings win, then module bindings, then data fields.
  Other props, including `name` and `from`, spread operands and child
  expressions keep ordinary data scope. `{...props}` merges props in written
  attribute order; later attrs or spreads win. This is attribute syntax, not
  spread inside expressions.
  Use a variable or parenthesized object literal for its operand; the
  leading-object-literal restriction still applies.
  Reactive props and callback props work as on a normal component; `bind:`
  remains unsupported. A constructor swap destroys the old instance and its
  subscriptions/listeners/refs before mounting with current props; a stable
  constructor retains its instance. Both prerender modes emit selected HTML
  or nothing. Missing or non-expression `is` is a compile error; a spread
  cannot supply it. `Component` is a reserved tag/family root: rename a
  user `Component.pzl` or tag import named `Component`.

- **`<Portal>` teleports overlays.** `<Portal>…</Portal>` (paired-only,
  attribute-free) mounts its children into a framework-created outlet beside
  the app root while staying in the owner's component tree — for modals and
  full-screen panels that must escape ancestor CSS. `@event:outside` treats
  portaled content as inside its logical owner. Portals emit nothing in
  prerendered HTML (content appears at takeover). For focus-trapped modals,
  prefer native `<dialog>.showModal()` via a ref. A `<Portal>` cannot be a
  COMPONENT's template root (the root receives call-site attrs and the scoped
  style stamp) — wrap it: `<div style="display: contents"><Portal>…</Portal></div>`.
  A portal-only view is fine.
- **Error handling.** `new PuzzleApp({ onError(error, { phase, view, route }) })`
  hears every framework-contained failure (mount, refresh, navigation);
  `errorView: AppErrorView` (an ordinary compiled `.pzl` view) is the app-wide
  fallback — a failed view/component is replaced in place by a fresh error-view
  instance (parent and siblings survive) with `{ error, info, retry }` props;
  `retry()` uses a full same-location navigation for routed failures or the
  parent's normal refresh for component failures, never automatically. There
  is no per-view error member — write error UI as normal template markup, never
  as hand-built ViewNodes. Event handlers stay uncaught (browser events are
  outside the boundary); a template function or method that throws during
  render fails that view like any other render throw, so `errorView` takes
  over.
- **`island` freezes children.** An element with the `island` attribute keeps
  its children untouched by patching after mount (for third-party DOM widgets);
  the element's own attrs/listeners still patch. Components, slots, and view
  roots cannot be islands.
- **`flip` animates keyed reorders** (puzzle ≥ 0.2.0). On a keyed `{#for}` row
  root, `flip` (bare) makes retained rows SLIDE to their new position when the
  list is sorted/filtered/reordered — inserts and removes keep their normal
  enter/leave animations. Options via an object from `data()`:
  `flip={ flipOpts }` with `flipOpts: { duration: 400, easing: '...' }`
  (an object literal cannot start a template expression). Respects
  reduced motion; never write `flip` on an unkeyed row.

## Events

- On DOM elements, `@click={ handler }` attaches a real, patch-managed listener.
  Modifiers stack: `@click:prevent:stop`, `@keydown:enter`, `@click:once`.
- **Outside-dismiss is one modifier** (puzzle ≥ 0.2.0): `@pointerdown:outside={ close }`
  fires only when the event lands OUTSIDE the bound element. Put it on the
  panel root inside `{#if open}` (listener lifetime tracks the panel), or on
  an always-mounted root as `@pointerdown:outside={ open ? close : null }`.
  The listener lives on `document` (capture phase) and Puzzle removes it on
  unmount — never hand-roll `document.addEventListener` for dismissal again.
  Works on any event: `@click:outside`, `@focusin:outside` (focus left the
  widget).
- **`passive` and `capture`** (puzzle ≥ 0.9.0) pass native listener options:
  `@wheel:passive`, `@touchmove:passive`, `@click:capture`. They stack with
  the other modifiers (`@pointerdown:outside:passive`). `passive` with
  `prevent` is a compile error: a passive listener cannot cancel.
- On COMPONENT tags, `@save={ savePost }` is NOT a DOM event — it's a **callback
  prop**. The child invokes it as `this.props.save(payload)`, with one argument.
  A second argument never reaches the parent, so send one object to pass more.
  There is no `$emit` and no event bubbling between components; child→parent
  communication is callback props. Modifiers are compile errors on component
  callback props.
- `ref="name"` on a plain element in your OWN template gives `this.refs.name`
  (live node, populated before `mounted()`). `ref` is NOT allowed on component
  tags — when a parent needs a child's imperative handle (a carousel's
  `.next()`), the child delivers it up once via an `@ready` callback prop; store
  it on an instance field (not `setState`) and guard every use with `?.`.
- If a callback prop is wired into a long-lived external system, read it at fire
  time (`(e) => this.props.name?.(e)`), never capture it at wiring time.

## Two-way form binding (puzzle ≥ 0.5.0)

Form controls bind themselves — write NO input handler:

```html
<input value={ draft } />                             <!-- local state -->
<input type="checkbox" checked={ todo.completed } />  <!-- record field -->
<input type="number" value={ profile.hue } />         <!-- commits on change -->
```

- Binds when the expression is a plain path (`draft`, `profile.hue`,
  `form.values.title`: any depth of `.name` steps, no `[k]` or `?.`) on a plain
  `<input>`/`<textarea>`/`<select>` with no author `@input`/`@change`, no
  static `readonly`/`disabled`, and an absent or static classifiable `type`.
  Never on components (their `value` is a plain prop). Excluded: radio, file,
  `<select multiple>`, dynamic `type={ }`, `value` on a checkbox.
- Text-ish inputs, textarea, and range update on `input`; number, checkbox,
  date kinds, and select commit on `change`. Numeric edges: `''` writes
  `null` (never `0`), NaN is skipped. Mid-IME-composition events never write.
- **Bind the path you want written.** A member path (`profile.name`) writes
  the record through validated `update()` — a rejected write reports to
  `onError` with `phase: 'bind'` and leaves the typed text on screen. A bare
  key (`draft`) writes local state AND re-runs `data()`, so derived values
  (a filtered list, a disabled submit) stay live as you type. Do NOT bind a
  local key that `data()` derives from a record — the next commit reverts it
  (dev warns once per key).
- Constrained fields (`required()`, `min(3)`): bind a local draft, commit
  with `record.update()` on submit, pre-check with the non-throwing
  `validate()` — a bind can never clear a `required()` field. The optional
  `@magic-spells/puzzle/forms` module (puzzle ≥ 0.10.0, below) does this
  bookkeeping for you.
- Opting out needs no syntax: write your own `@input`/`@change` (the author
  handler owns the write — nothing is synthesized), use a non-path expression
  (`value={ x ?? '' }`), or add static `readonly`. Migration gotcha: a
  handler-less `value={ x }` that a `@keydown:enter` handler used to commit
  is now live-bound — escape with `x ?? ''` when you need edit-buffer
  semantics (Enter-commit / Escape-cancel).
- In tests, `await handle.type('input.search', 'hello')` (from
  `@magic-spells/puzzle/testing`) drives a bound control and settles.

## Forms (puzzle ≥ 0.10.0)

For a form with rules, use the optional `/forms` module instead of hand-rolling
the draft, errors and submitting flag:

```html
<form @submit={ save(event) } @focusout={ touch(event) } novalidate>
  <input name="title" value={ form.values.title } />
  {#if form.errors.title}<p class="error">{ form.errors.title }</p>{/if}
  <Field form={ form } name="body" label="Body" />
  {#if form.error}<p class="error">{ form.error }</p>{/if}
  <button disabled={ form.submitting }>Save</button>
</form>
```

```js
import { createForm } from '@magic-spells/puzzle/forms';

export default class EditPost extends PuzzleView {
  created() {
    this.form = createForm(this, Post, { from: this.props.post, fields: ['title', 'body'] });
  }
  events = {
    save: (event) => this.form.submit(event, (values) => this.props.post.update(values)),
    touch: (event) => this.form.touch(event),
  };
}
```

- `createForm(view, Model, { from, fields, key, serverErrors })` writes the
  controller to view state under `key` (default `'form'`). Name the import
  `createForm`; an import named `form` makes the build warn about the
  template's `form` reads.
- `form.values.x` binds directly. Rules come from `Model.validate()`; an error
  shows once the field is touched (blurred, given a `name`) or after a submit
  attempt, then clears as soon as the value is fixed.
- Bind a field itself, never a step inside it. A bind on
  `form.values.address.city` writes into the source's own object, so `dirty`
  stays false and `reset()` cannot undo it. Change an object field whole, in a
  handler: `this.form.set('address', { ...this.form.values.address, city })`.
- `submit(event, fn)` validates, focuses the first invalid control, guards a
  double submit, and awaits `fn(values)`. A thrown `PuzzleValidationError` or a
  4xx body with `errors` maps onto fields; anything else becomes `form.error`
  and reaches `onError` with `phase: 'submit'`. It resolves `true` on success.
- `form.dirty`, `form.changed.x`, `form.valid`, `form.reset(from?)`. A record
  that `data()` loads is not there in `created()`: seed it in both `mounted()`
  and `afterUpdate()` (which skips the first render) with
  `if (post && this.form.source !== post) this.form.reset(post)`. Without the
  `source` check, every render resets the form and wipes the draft.
- The Field piece takes `form` + `name` and wires value, error and blur itself.
  It writes the input's text, a string, so a number field binds a plain
  `<input type="number" name="price" value={ form.values.price } />` instead.

## Routing

`app/routes.js` exports an array of `{ path, name, view, layout, guard, meta, children }`.

- **Router mode** (puzzle ≥ 0.6.0): path routing is the default — omit
  `routerMode` entirely. Hash and memory routing are imported factories:
  `import { hashRouter, memoryRouter } from '@magic-spells/puzzle/router-modes'`,
  then `routerMode: hashRouter()` or `memoryRouter({ initialPath: '/' })`. The
  strings `'hash'`/`'memory'` throw at construction (the error names the
  import) — path-mode apps ship none of the other modes' code.
- Nested routes: `children` with **relative** paths render at the parent view's
  `<Outlet/>`; `layout` is top-level-only; params merge down the chain.
- **Route guards** (puzzle ≥ 0.2.0): `guard: ({ to, from, ctx }) => verdict` on
  any route covers that node AND all its children — guard the top-level route
  once to lock the whole layout subtree; a child may add its own stricter
  guard (they run root→leaf, first failure wins). Verdicts: `undefined`/`true`
  allow; `false` blocks (stay put, nothing commits); a path string redirects
  (the denied URL never enters history, and the redirect inherits the denied
  navigation's verb — a push redirect mints one entry for the destination, so
  Back still reaches the page the user came from; pop and nav #0 redirects
  replace the entry the browser already sits on). Guards run
  before views construct or `data()` runs, on every navigation including
  params-only and nav #0 (`from === null` there); async guards are awaited.
  Restore sessions in the app-config `beforeMount(app)` hook (awaited before
  nav #0) so guards stay synchronous store reads. Redirect-after-login idiom:
  guard returns `'/login?redirect=' + encodeURIComponent(to.path)`; the login
  view reads `this.route.query.redirect` and `router.replace()`s it. Guards
  are UX, not security — the server must authorize independently; prerendered
  (hybrid) pages with guards warn at build (markup ships publicly; set
  `prerender: false`), and static output warns too (no router — guards never
  run there).
- `:param` and `*` supported; `*` catch-all must stay **last** (routes match in
  order). Route views/layouts may be statically imported or wrapped in
  `lazy(() => import('./View.pzl'))`; guards run before a lazy module downloads,
  and `build.splitting: true` lets the dynamic import become its own chunk.
  A tab opened before a deploy may ask for a chunk the deploy removed: the
  router then reads `puzzle-build.json` and, when it names a different build from
  the page's `<meta name="puzzle-build">`, reloads the target page (puzzle ≥
  0.10.1). No app code is needed; the host must not cache that file. A lazy
  module that throws in the same build still just reports its error.
- **Links prefetch lazy routes** (puzzle ≥ 0.10.0). A link to a `lazy()` route
  loads that route's code when the pointer rests on it, a touch lands on it or
  it takes focus. Only code loads: no guard and no `data()` runs. A route
  behind a guard is skipped. Per link: a bare `data-prefetch` loads a guarded
  route too, `data-prefetch="visible"` also loads when the link scrolls into
  view, and `data-prefetch="off"` never loads. `prefetch: false` in the app
  config turns the default off. `await router.prefetch(path)` loads a route's
  code from a script (a named target works too) and resolves `true` when it
  is ready. Links do not prefetch under Save-Data or on a 2g connection.
- **Head metadata lives on `meta`** (puzzle ≥ 0.2.0): `title`, `description`,
  `canonical`, `socialImage` — static strings, each inherited leaf→root
  independently (`null` suppresses an inherited value). Define root-route
  defaults so child routes never show stale values. Values are static only — no
  functions or per-record titles. **Delivery is split, and this trips people
  up:** the browser syncs `document.title` on every navigation, but the
  og/twitter/canonical tags are baked per page **at build time only** and are
  never touched at runtime. Crawlers and unfurlers GET each URL fresh and never
  client-navigate, so they always read the correct baked copy. The consequence:
  in the default SPA build (no `output` key — the only valid values are
  `'static'` and `'hybrid'`, so no prerender pass runs)
  `description`/`canonical`/`socialImage` are accepted but **inert** — if you
  need social previews, build
  `hybrid` or `static`. Do not write code that reads an og tag out of the live
  DOM after an in-app navigation; it will be navigation zero's value.
- **Focus + route announcement are automatic** (puzzle ≥ 0.2.0): every committed
  navigation moves focus to the incoming view root (with `preventScroll`, under
  a transient `tabindex="-1"` that also suppresses `outline`/`box-shadow` for
  its lifetime — no focus ring around the view) and announces the committed
  title in a
  framework-owned visually-hidden `aria-live` region. A view can choose its own
  focus: focus that `mounted()` put inside the view stays there, and an
  `autofocus` element in the view is focused instead of the root. You get
  accessible SPA navigation for free — don't hand-roll it. `focusBehavior` mirrors
  `scrollBehavior`: omit for the default, `false` to disable entirely
  (announcement included), or a function to take over. Memory mode and
  navigation #0 are no-ops; static output has no router, so it gets neither.
- **Query state is on the route snapshot** (puzzle ≥ 0.2.0): `this.route.query`
  is a parsed, frozen object (`?q=x&tag=a&tag=b` → `{ q: 'x', tag: ['a','b'] }`);
  `this.route.pathname`/`hash` split the raw `path`. Query never merges into
  params. For transient URL state (filters, search, tabs) update with
  `this.ctx.router.replace('/list?q=' + encodeURIComponent(v))` — same
  pipeline as `push()` but NO new history entry and scroll stays put; a
  query-only change re-runs `data()` with the new snapshot.
- Navigation loads before commit: URL, title/head, history, mounted tree, and
  scroll save land atomically together — a failed or superseded navigation
  commits nothing.
- **`push()`/`replace()` resolve a result and never reject** (puzzle ≥ 0.9.0).
  `const r = await router.push('/account')`: `r.ok` is true when it committed,
  with `r.route` the committed snapshot, `r.redirectedFrom` the path you asked
  for when a guard redirected, and `r.catchAll` when the `*` route caught it.
  Otherwise `r.reason` is `'blocked'` (a guard returned `false`),
  `'superseded'` (a later navigation won), `'not-found'` (no route, no
  catch-all) or `'error'` (`r.error`, also sent to `onError`). Read the result
  instead of polling `router.current`. A push to the current path is a no-op
  that resolves ok; a push to the path already loading returns that
  navigation's promise. `go()`/`back()`/`forward()` return nothing useful.
- **`router.views` and the `agent` route field** (puzzle ≥ 0.9.0).
  `router.views` lists every leaf route (catch-all excluded) as frozen
  entries with `path`, `params`, `name`, `meta`, `title`, `agent` and `chain`:
  the page map a tool or agent reads. The top-level `agent` route field
  describes a route to those readers: `agent: false` hides the route and its
  children, `agent: { name: 'admin-help', about: 'How to use admin' }` names
  it, and the nearest value from the leaf up wins. The router and the
  prerender never act on it, so a hidden route still navigates and
  prerenders. Development throws on an invalid value and, once any route sets
  `agent`, warns about routes that set neither `false` nor a `name`.
- Write template hrefs **path-shaped through the built-in `link` function**:
  `href="{ link('/todos/' + t.id) }"`. It emits the mode-appropriate href
  (plain path in path mode, base-prefixed under `routerBase`, `#/...` in
  hash mode); strings not starting with `/` pass through (external URLs,
  `mailto:`, `#anchor`). Hand-written `#/...` hrefs still work in hash mode,
  but `link()` hrefs are the portable spelling.
- Link or navigate **by route name** (puzzle ≥ 0.10.0) with an object of
  `name`, `params` and optional `query` and `hash`:
  `href="{ link({ name: 'todo', params: { id: t.id } }) }"`,
  `router.push({ name: 'todo', params: { id } })`, `replace()`,
  `router.prefetch()`, or a guard's redirect. Names must be unique;
  nested and index routes resolve by full path; params are URI-encoded. An
  unknown name or a missing param throws.

## Translations (puzzle ≥ 0.8.0)

Configure `"i18n": { "locales": ["en", "es"], "defaultLocale": "en" }` in
`puzzle.json` (the key is `defaultLocale`, not `default`) and write one
`app/locales/<tag>.json` per locale (BCP 47 with `-`: `pt-BR.json`, never
`pt_BR.json`). Files may nest — `{ "cart": { "title": "…" } }` is the key
`cart.title`. An object whose keys are ALL CLDR categories (`zero one two few
many other`) is a plural entry and must have `other`.

- Template: `{ t('cart.title') }`; variables come as ONE object —
  `{ t('greeting', { name: user.name }) }` fills `{name}`, and a numeric
  `count` picks the plural form (`{ t('cart.items', { count: cart.count }) }`).
  A data field or a store record works too (`t('greeting', user)`; a model's
  getters count).
  An exact `count` of 0 uses the entry's `zero` form when it has one, even in
  English — the way to say "Your cart is empty". Brace-only attributes work:
  `placeholder={ t('search.hint') }`. Runtime-built keys work:
  `{ t('status.' + order.status) }`.
- Script: `this.ctx.i18n.t('key', vars)`, `.locale`, `.locales`,
  `.defaultLocale`, and `this.ctx.i18n.setLocale('es')` — it fetches the file
  first, then switches, stores the choice, sets `<html lang>` (except in
  memory mode, which never touches the document), and rebuilds the page at the
  same location (store records survive; `setState` state does not — keep state
  that must survive a switch in the store). It resolves once the new strings
  are active; if a navigation (push, replace or pop) is in flight, that
  navigation lands first and the page is rebuilt after it. So a root layout's
  `data()` or a route guard may `await this.ctx.i18n.setLocale(user.locale)`;
  asking for the locale already active does nothing (unless the last rebuild
  into it failed — then it retries).
  `setLocale` rejects if the file fails to load or the rebuild fails, so
  `.catch()` it in a switcher. `ctx.i18n` exists ONLY when
  `i18n` is configured.
- A missing key prints the key itself (dev warns with a did-you-mean). The
  build fills every locale's missing keys from the default and warns; a
  literal key missing from the default locale is a build warning too.
- Output is text: markup in a translation prints literally.
- With `i18n` configured, `date`/`time`/`datetime`, `number_with_delimiter`,
  `compact_number`, the `pluralize` count and `timeago` follow the ACTIVE
  locale (not the browser's); pass an explicit locale to `date(…)` to pin one.
- Translate a route's `meta.title` or `meta.description` with a reference in
  place of the string: `meta: { title: { t: 'products.title' } }`. A plain
  string is not translated.
- Prerendered pages (`--hybrid`/`--static`) render in `defaultLocale` and carry
  its table inline; a viewer in another locale sees one swap after load.
- `ctx.i18n.locales` is a list of objects, one per configured locale: `locale`
  is the tag, `label` the language's own name, `href` the current page in that
  locale and `active` marks the active one. Return it from `data()` to render
  a language switcher that calls `setLocale(entry.locale)`.

## Data layer

Models live in `app/models/`, extend `PuzzleModel`, and declare a `static
schema` with `Puzzle` builders (the only documented way to define fields):

```js
import { PuzzleModel, Puzzle } from '@magic-spells/puzzle';

export default class Todo extends PuzzleModel {
  static schema = {
    id:        Puzzle.string().primary(),
    text:      Puzzle.string().required().min(1, 'Todo text cannot be empty'),
    completed: Puzzle.boolean().default(false),
    createdAt: Puzzle.date().default(() => new Date()),
  };
  // static adapter = { endpoint: '/api/todos' }; // generates the five REST transports
}
```

Enable server sync once through `app/adapter.js`; model files need no adapter import:

```js
// app/adapter.js — bare REST capability
import { adapter } from '@magic-spells/puzzle/adapter';
export default adapter;

// app/app.js
import adapter from './adapter.js';
const app = new PuzzleApp({ target: '#app', routes, models, adapter });
```

For an app-wide API dialect, export `adapter.defaults({ ...verbs })` instead.
The transport ladder, most-specific first, is: model function → app default →
endpoint-generated REST. App defaults use the same five verbs but receive a
trailing `{ type, endpoint }` argument after the normal verb arguments;
`endpoint` is undefined for a model without one. `endpoint` is the raw value
declared on the model and is **not** `apiURL`-prefixed — only the generated
transport prepends `apiURL` — so a dialect in an app that sets `apiURL` must
prefix it itself. A model function always wins and keeps its existing
signature unchanged:

```js
// app/adapter.js — unwrap the same envelope for every model
import { adapter } from '@magic-spells/puzzle/adapter';

export default adapter.defaults({
  async loadMany(fetch, options, { endpoint }) {
    const response = await fetch(endpoint);
    return (await response.json()).data;
  },
});
```

Builders: `string() number() boolean() date() array() object()`, plus
`belongsTo(type)` / `hasMany(type)` relationships (lazy getters backed by the
store). Chainable modifiers: `.primary() .required() .default() .min() .max()
.oneOf([...]) .validate(fn)`. A literal array or object default
(`.default([])`) is cloned for each record. Use the function form for a value
computed per record (`.default(() => new Date())`).
Register model classes in the app's `models` config. In TypeScript, type the
fields with a fields interface (`type TodoRecord = Todo & TodoFields`, as
`puzzle init --typescript` scaffolds) or `declare text: string`, never
`text!: string`: unless your tsconfig sets a `target` below ES2022 (the
scaffold uses ES2020), that emits a real class field, which resets the field to
`undefined` on every record.

Views reach the store as `this.ctx.store`:

- Reads: `findOne(type, id)`, `findMany(type, { filter }?)`, and with the
  adapter `findMany(type, { query })` for one server page (below).
- Writes: `createRecord(type, data)` (validates, defaults, notifies), then
  records mutate in place — `record.update(patch)`, `record.destroy()`,
  `record.validate()` → `{ valid, errors }` (non-throwing, for form UX).
- Server sync (needs a `static adapter` plus the `/adapter` capability passed
  once to `PuzzleApp`): `record.save()` and `record.delete()` write back.
  `{ endpoint: '/api/todos' }` is the REST shorthand: it generates
  GET/POST/PUT/DELETE transports. Override only the verbs your API changes, or
  omit `endpoint` for a fully custom adapter. `store.request()` remains the
  endpoint-prefixed JSON escape hatch.
- Watch from outside a view (puzzle ≥ 0.9.0): `store.observe('task', fn)`
  fires when any task is created, updated or removed, and
  `store.observe('task', id, fn)` for one record (even before it exists).
  `fn()` takes no arguments, runs at most once per batched flush, and never
  fetches. Both return `stop()`; call it on teardown.
- `store.modelFor(type)` returns the registered model class (`PuzzleModel`
  for an unknown type), and `Model.primaryKey()` names its primary field.

### Server data: one rule

**Server data comes from `data()`. `findOne`/`findMany` fetch what the store is
missing. A committed `null` means the record does not exist.**

There is no loading code to write, no `load()` hook, no `{#await}`, no seeding
step. A tracked find that misses returns `null` (or an empty array) and queues
the fetch; the view does not commit that pass. Puzzle re-runs `data()` behind
the batch until a pass comes back with every read warm, and commits that one. So
this is the entire data layer of a deep-linkable detail page:

```js
data({ params }) {
  const store = this.ctx.store;
  const post = store.findOne('post', params.id);
  const author = post ? store.findOne('user', post.authorId) : null;
  return { post, author };
}
```

Land on it with an empty store and it settles in three rounds — miss the post,
get the post and miss the author, get both — then renders once, fully populated.
Nothing declares that the author depends on the post; the loop discovers it.

What follows from the rule:

- **`null` is never "still loading."** `{#if post} … {:else} Not found` needs no
  companion `loaded` flag. A `null` you can see is a 404 (or a model with no
  read verb), full stop.
- **Only a tracked `data()` run fetches, and only through `this.ctx.store`.**
  Read the store the way the example above does. `this.ctx.store` is a per-view
  handle, and a read through it, by this view, during this view's own `data()`
  run is the one thing that can fault: event handlers, model methods, timers,
  and a store captured in a module variable all get a local snapshot and never
  issue a request. A handler that needs other server data writes a key
  `data()` reads with `setState()` (or calls `this.refresh()`), which re-enters
  the loop. Calling
  `store.loadOne`/`store.loadMany` from inside
  `data()` warns in dev and points you at `findOne`/`findMany` — the imperative
  loaders are a force-refresh escape hatch, not the read path.
- **Relationships never fetch.** `post.author` and `post.comments` are local
  lookups by design, so a 50-row list cannot become 50 GETs. When a view needs a
  related record that may be missing, it asks for it: one more tracked find on
  the foreign key, as above.
- **No adapter, no read verb ⇒ nothing changes.** A model with no `static
  adapter` (or a fixtures/local-first app) keeps pure local finds. `findOne`
  needs a resolvable `loadOne`; `findMany` needs a resolvable `loadMany`.
- **Requests dedupe and cache for the session.** Concurrent misses on the same
  identity share one request; a successful no-options `findMany(type)` marks the
  type complete so later finds on it are pure local reads; a 404 is remembered,
  so a missing id is not re-requested on every render.
- **`data()` must tolerate running several times per navigation.** Keep it a
  pure derivation — no side effects, no one-shot gates.
- **Errors fail the navigation.** A network failure, a 500, or a malformed body
  rejects the run and reports to `onError`. A later navigation stays on the
  current page; a first load shows `errorView` in the page's place, and a
  skeleton view shows it in that view's place. Only a 404 becomes a committed
  `null`.

Skeletons need no change: every settle round counts as one load, so a
`<puzzle-skeleton>` shows once and holds until the view commits.

Adapter functions receive an enhanced `fetch` as their first argument. It has
the standard fetch signature and returns a standard `Response`, but also runs
`beforeRequest` and routes through the fixtures mock seam. Puzzle owns response
validation and reconciliation after a framework verb returns:

```js
// REST shorthand
static adapter = { endpoint: '/api/posts' };

// Different URL, standard payload: Puzzle checks/parses the Response.
static adapter = { loadMany: (fetch) => fetch('/v2/posts') };

// Envelope + custom method
static adapter = {
  async loadMany(fetch, options) {
    const query = new URLSearchParams(options);
    return (await (await fetch(`/v2/posts?${query}`)).json()).data;
  },
  async publish(fetch, id) {
    return (await fetch(`/v2/posts/${id}/publish`, { method: 'PATCH' })).json();
  },
};

// Imperative loads (outside data()): a force refresh.
await store.loadMany('post');
const post = store.upsert('post', await store.adapter('post').publish(id));
```

**Pages, invalidation and write status (puzzle ≥ 0.10.0).** Don't load a big
collection with `findMany(type)`. Read one page with `query`; each query is
its own cached entry, fetched once and kept in server order:

```js
data() {
  const page = Number(this.route.query.page ?? 1); // page in the url: links and back work
  const posts = this.ctx.store.findMany('post', { query: { page } });
  return { posts, page, hasNext: !!posts.meta?.nextPage };
}
```

- `query` goes to the server (the REST shorthand puts it in the URL); `filter`
  stays a local predicate. Values are strings, numbers, booleans or arrays of
  those.
- `posts.meta` is what the server sent beside the rows. An authored `loadMany`
  returns an object with `records` and `meta` for an API that wraps rows; a plain array has no
  meta. A cursor is just another param: put `meta.nextCursor` in the next query,
  and keep the cursors walked so far in `setState` for a "load more" list.
  The first page has no cursor, so send another param with it (`limit`, say):
  a query whose values are all `null` or `undefined` is no query, and reads the
  whole collection with no `meta`.
- After a write that changes what lists show, call
  `this.ctx.store.invalidate('post')` (or `invalidate('post', id)`,
  `invalidate('post', { query })`). It never fetches: views reading that data
  refetch on their next run and keep the old rows on screen until the new ones
  land. Don't call `loadMany` to refresh a list.
- Show a save without your own flags: `store.syncStatus(record)` in `data()`
  returns `pending` (`'save'`, `'delete'` or `null`) and `error`, and re-runs the view
  as it changes. The promise from `save()`/`delete()` carries its own
  `pending` (`true` until it settles) and `error`. Those two do not re-run a
  view, so read `syncStatus()` in `data()`.
- No TTL, no refetch on focus: data stays until you invalidate it.

Using global `fetch` instead of the supplied parameter is legal and literal:
it bypasses both `beforeRequest` and fixtures interception.

A custom `loadOne` reports "no such record" by returning a non-OK `Response`
(`new Response(null, { status: 404 })`) — Puzzle normalizes it into a
`PuzzleAdapterError`, and on the auto-fetch path that 404 is what becomes the
committed `null`. Returning `null` instead is a response-shape error, not a
not-found convention.

The collection verb is `loadMany` (`store.loadMany`, `static adapter.loadMany`,
`adapter.defaults({ loadMany })`). The 0.6 spelling `loadAll` throws everywhere
it could appear rather than being silently ignored.

**Record identity ignores number/string spelling.** `findOne('todo', id)` returns
the same record whether `id` is `7` or `'7'` — which matters constantly, because
route params are always strings while JSON payloads usually carry numbers. FK
comparison in `belongsTo`/`hasMany` uses the same rule. Only numbers normalize:
`null`/objects keep strict identity, and there is no numeric parsing (`'01'` ≠
`1`). A record's own key field keeps its original type. So
`findOne('post', this.route.params.id)` is correct as written — do not add
`Number(...)` coercion.

**Auth headers: `beforeRequest`.** Generated transports, supplied-fetch calls,
and `store.request()` funnel through one hook you set in the app config:

```js
new PuzzleApp({
	adapter,
	beforeRequest(init, { type, method, url }) {
    init.headers = { ...init.headers, Authorization: `Bearer ${token()}` };
  },
});
```

It is **synchronous by design**, so inline token refresh is not supported —
refresh outside the request path and let the hook read the current token. Mutate
`init` or return a new one.

The reactivity contract — the three methods are not interchangeable:

- **`data()`** owns the derived layer. Store queries made inside `data()`
  **auto-subscribe** the view; when matching records change, `data()` re-runs
  and the result replaces the view's data wholesale (replace-on-commit).
- **`setState(patch)`** owns persistent local UI state (open panels, drafts).
  It survives `data()` re-runs. When `data()` read the written key through
  `getData()` or `getState()`, the next render re-runs `data()` first (one run
  per burst of writes); any other key just re-renders. In an async `data()`,
  only `getData()`/`getState()` calls made before the first `await` are
  tracked, so read state above it. `getState()` reads the
  state layer alone; `getData()` reads the merged model the template sees.
  There is no `setData()` (removed in 0.10.0).
- **`refresh()`** re-runs `data()` on purpose. Do not put it after a
  `setState()`: the write already re-runs `data()` when `data()` reads that
  key. Use it when `data()` derives from something the runtime cannot see (an
  instance field, a module variable, the clock), or when the next line needs
  the new model already rendered.
- **A record prop tracks that record, and only that record.** Records mutate in
  place, so a record prop is always reference-equal — but it also carries a
  render revision, so a child receiving `todo={ todo }` DOES re-run `data()`
  when that record is updated through `update()` or any store path. What it
  cannot see: a change to a RELATED record (`todo.author.name`), a computed
  getter's inputs, or a field assigned directly (`todo.title = 'x'`, which
  notifies nothing and re-renders nothing). For those, pass the id and re-query
  inside the child's own `data()` for a live subscription.

Persistence: give the app config a `storage` (e.g. localStorage-backed); the
store hydrates at startup and persists snapshots after changes, fail-soft.

## Waiting for renders and for quiet (puzzle ≥ 0.9.0)

Store flushes and view renders land on the next frame (a timer in a hidden
tab). Two awaits observe that work; neither forces it:

- `await this.renderTick()` in a view resolves once every scheduled store flush and
  view render has landed, including the renders those schedule. Use it after
  `setState()` before measuring `this.refs`. It does not wait for async
  `data()`, fetches or navigation.
- `await app.idle()` (or `this.ctx.idle()` from any view or component)
  resolves `true` once two consecutive frames find no mount, navigation,
  store flush, view render, async `data()`, locale load or tracked fetch in
  flight, and `false` when the timeout (`app.idle({ timeout: 5000 })`,
  default 10000 ms) runs out. It never rejects. It cannot see your own
  timers, animations or an unawaited `save()`. In tests prefer `settled()`,
  which also drives the work.

## Testing (`@magic-spells/puzzle/testing`)

Puzzle ships its own test utilities — do NOT hand-roll a harness, and do not
reach into private fields to await renders.

Tests run in Vitest. Apps from `puzzle init` already have the setup: `tests/`
with a starter test, `npm test` (`vitest run`), and a `vitest.config.js` whose
`plugins: [puzzle()]` (from `@magic-spells/puzzle/vitest`) compiles every
`.pzl` a test imports and resolves `@/`, with `environment: 'jsdom'`. An older
app adds that file plus `vitest` and `jsdom` dev dependencies; without the
plugin, importing a `.pzl` file in a test fails. Put new tests in `tests/`
(or next to the code; Vitest finds `*.test.js` anywhere).

```js
import { mountView, createTestApp, settled } from '@magic-spells/puzzle/testing';

const view = await mountView(TodoItem, { props: { id: '1' }, models: { todo: Todo } });
await view.click('button.toggle');       // dispatches, then awaits settled()
expect(view.find('.title').textContent).toBe('Walk the dog');
view.destroy();                          // always, to release subscriptions

const app = await createTestApp({ routes, models });   // real app, memory router
await app.router.push('/todos/1');
```

- `mountView(ViewClass, options)` mounts ONE view against a detached container.
  Options: `params`, `props`, `children`, `ref`, `route`, `models`, `store`,
  `router`, `functions`, `adapter`, `ctx`, `i18n: { locale, strings }` (a
  translated view with no fetch; `strings` is the flat dotted-key table).
  Returns a handle: `instance`, `container`,
  `element`, `ctx`, `store`, `router`, `find(sel)`, `findAll(sel)`,
  `click(target)`, `type(target, text)`, `setProps(props)`, `destroy()`.
  Without a `router` option the view gets a router with no routes, so a
  navigation goes nowhere: test navigation with `createTestApp`, or pass a
  `router`.
- `createTestApp(config)` boots a REAL `PuzzleApp` — `target` and memory
  routing are forced (`routerInitialPath` seeds it), everything else passes
  through (`i18n: { locale, strings }` too). Handle: `app`, `store`, `router`, `ctx`,
  `find`, `findAll`, `click`, `type`, `visit(path)`, `destroy()`.
- `settled()` awaits the framework's pending render/flush work. `click()`,
  `type()`, `setProps()` and `visit()` already await it; use it directly after
  mutating the store.
- `installFakeAnimate()` / `installFakeObserver()` stub Web Animations and
  IntersectionObserver so animation and `trigger: 'visible'` code paths run
  deterministically under jsdom.

## Fixtures and the mock adapter

Schema-driven fake data, generated from the model `static schema` alone:

```js
// app/fixtures.js
export default {
  seed: 42,                                 // one PRNG seed: the same fake data every run
  mock: { todo: { latency: 150 } },         // intercept adapter calls for this type
  setup(app) {                              // runs before the first data()
    app.store.seed('todo', 12);             // 12 todos generated from the schema
  },
};
```

Run with `puzzle dev --fixtures` or `puzzle build --fixtures`. **Without the
flag nothing imports the module**, so fixtures can never reach a production
bundle — that exclusion is structural, not a tree-shaking heuristic. In tests,
call `installFixtures(config)` (re-exported from `/testing`) yourself.

The mock adapter replaces the store's single network seam, so it behaves
identically in `puzzle dev` and in Vitest — this is deliberately a client-side
mock, not a dev-only mock server.

## DevTools

A Chrome DevTools extension (`packages/puzzle-devtools` in the framework
monorepo) inspects views, store records, and the subscription graph. The
framework ships only a dev-only bridge that activates when the extension is
installed; it costs **zero production bytes** and needs no config. Nothing to
wire up — but if you are debugging reactivity, `window.__PUZZLE_APP__` is also
available in dev builds. Pages built with `"output": "static"` have neither: they
run no `PuzzleApp`, so the extension reports no app there.

## Loading skeletons

`<puzzle-skeleton>` is an optional TOP-LEVEL section of a `.pzl` file — a
sibling of `<puzzle-view>`, not a tag inside it. Its content renders while the
component's **first `data()`** is pending — an async `data()`, or a synchronous
one whose tracked finds are still fetching — then swaps for the real template.
Every settle round counts as one load, so the skeleton appears once and holds
until the view commits. No loading flag, no API — declare it and Puzzle handles
timing.

```html
<puzzle-view>…real template…</puzzle-view>

<puzzle-skeleton min-duration="300">
  <div class="animate-pulse h-24 rounded bg-surface"></div>
</puzzle-skeleton>
```

At most one per file. Its only legal attribute is `min-duration` (ms,
anti-flash hold — static number only); anything else is a compile error.

## Morph transitions (optional)

Shared-element route transitions ("the card grows into the detail page"),
powered by the optional `@magic-spells/morph-engine` peer dependency. Apps that
never import the subpath bundle none of it.

```js
// npm install @magic-spells/morph-engine
import { enableMorph } from '@magic-spells/puzzle/morph';
const app = new PuzzleApp({ ... });
enableMorph(app);   // once, after construction; before or after mount()
```

Usage: mark two elements with the same `data-puzzle-morph="some-id"` and the
router morphs between them across a navigation — in BOTH directions, including
the browser back button. Both route shapes are handled automatically: a
nested-route dialog whose source card stays mounted (live pairing), and a full
sibling view swap where the source is destroyed before the target mounts (the
runtime snapshots the outgoing element and flies a clone). No options needed.

Directional variants share the same id namespace, one attribute per element:

- `data-puzzle-morph="id"` — launches AND receives (symmetric pairs, dialogs).
- `data-puzzle-morph-trigger="id"` — launches only, never a landing.
- `data-puzzle-morph-target="id"` — receives only; preferred over a plain
  same-id element when both could land.

Rules that bite:

- Don't position a morph element with `transform` and don't set stylesheet
  `opacity` on a target — the engine drives inline transform/opacity during the
  flight. Center with flex or `inset: 0; margin: auto`.
- No CHANGING dynamic `style={}` binding on either element — the patcher
  rewrites the whole style attribute and clobbers the engine's frames.
- The initial page load never morphs (deep links render plainly), and
  `prefers-reduced-motion` disables morphing entirely — both by design.

Working example: `packages/puzzle/examples/kanban-morph` in the framework repo.

## Prerendered output — THE RULES (bugs happen when these are missed)

Two output modes, chosen in puzzle.json or by flag. Both emit
`dist/<path>/index.html` per static route + `styles-<hash>.css` (`styles.css`
with `"build": { "hashNames": false }` or in development); top-level `*` renders to
`dist/404.html`; the route's `meta.title` is injected via a leaf→root walk.

- **`"output": "static"`** / `puzzle build --static` — a TRUE static site. No
  router, no SPA, no `app.js` in `dist/`. Each page ships a small module
  (`/_puzzle/<slug>-<hash>.js`, or `/_puzzle/<slug>.js` with `"hashNames": false`) that mounts
  only that page's components over the prerendered markup, so `@event` handlers
  and local state work; navigation is
  plain `<a href="/path/">` page loads. Every production page preloads its shared
  `/_puzzle/chunks/`, including with fixed names. Pick this for
  docs/marketing/blogs.
- **`"output": "hybrid"`** / `puzzle build --hybrid` — prerendered first paint,
  then the full SPA bundle takes over on load and re-renders (not true
  DOM-adoption hydration); all later navigation is client-side (transitions,
  morphs work). Entry/CSS names and preloads follow the SPA rules above. Pick
  this for apps that want SEO'd entry pages.

`puzzle dev` on a static-mode project serves the REAL static output (clean
URLs, full page loads, real 404s; a page renders when first opened, the rest in
the background); hybrid projects dev as the SPA. `puzzle preview` serves an existing `dist/` with
production-host semantics for any mode (SPA deep-link fallback, static real
404s) — use `puzzle build && puzzle preview` to check the shipped artifact.
`puzzle add deploy <host>` (`vercel`, `netlify`, `cloudflare`, `nginx`,
`apache`; no host lists them) writes that host's fallback and cache config
for the app's output mode; don't hand-write a `/* /index.html 200` rule
(on Cloudflare Pages it serves the shell in place of JavaScript).

1. **`data()` and `beforeMount` run under Node at build time** (both modes).
   Guard every browser global: `typeof document !== 'undefined'` before touching
   `document`, `window`, `localStorage`, `matchMedia`. DOM behavior belongs in
   `mounted()`. The locale-aware functions (`date`, `time`, `datetime`,
   `timeago`, `number_with_delimiter`, `compact_number`, the `pluralize`
   count) print in the build machine's locale (`LANG`/`LC_ALL`, or
   `i18n.defaultLocale` when configured) and time zone (`TZ`), then re-render
   in the viewer's in the browser. Pin the locale and `TZ` on the build
   machine for deterministic HTML.
2. **In static mode `beforeMount` NEVER runs in the browser.** Its store seeds
   (CMS fetches etc.) are serialized into an inline JSON island per page and
   rehydrated before mount — so build-time credentials stay build-side, and
   browser-only setup must not live in `beforeMount`.
3. **A `:param` route prerenders only the values its `staticPaths` lists.**
   Declare `staticPaths` on the leaf route in `app/routes.js`. It is an array
   of params objects (`staticPaths: [{ slug: 'hello' }, { slug: 'intro' }]`),
   a function that returns one and runs at build time after `beforeMount`
   (`staticPaths: async ({ store }) => (await store.loadMany('post')).map((post) => ({ slug: post.slug }))`),
   or a model name: `staticPaths: 'post'` makes one page per `post` record and
   reads each param from the record field of the same name. Each entry needs
   every param in the route's full path. A `:param` route with no `staticPaths`
   is skipped: a warning is printed and no file is written. Treat any
   "skipped" in the build summary as a regression.
4. **Inline `<script>` inside route markup is dead in both modes** — the mount
   over the prerendered markup discards it. Only the shell
   (`app/public/index.html`) may carry inline scripts (analytics, theme
   pre-paint). All other behavior: `mounted()` / cleanup in `destroyed()`.
5. **Static mode has no router and emits only plain path hrefs.** Hash-style
   `#/...` links belong to a hash-mode SPA (`routerMode: hashRouter()`) and
   have no meaning on a static site — never hand-write them in templates that
   build statically; path-shaped `link()` hrefs render as plain paths in
   static output and as `#/...` in a hash-mode SPA, from the same template.
   A hybrid build needs path routing: it fails when the app sets `routerMode`.
   `ctx.router` methods throw; `push()` calls
   are a bug — use plain links. App functions must be exported from
   `app/functions.js` to exist client-side (functions only in the app.js
   `functions` config trigger a build warning); models are picked up from
   `app/models/index.js`. `link()` works on a static page too: it returns a
   plain path, base-prefixed under `routerBase`. A named link
   (`link({ name })`) resolves in the browser only on a page whose prerender
   rendered one. Markup that first shows a named link after a click should
   link by path.
   A configured adapter (`adapter.defaults(...)`) is best exported from
   `app/adapter.js` and passed to the app from there: each static page then
   imports just that module. Configuring it inline in `app.js` still builds
   and behaves identically — the build falls back to importing the app entry
   from every page to reach the exact configured value (an advisory notes the
   page-weight cost). A bare `adapter` needs no file either way.
   The app config's `storage`, `beforeRequest`, `onError` and `errorView` do
   not reach a static page (`beforeRequest` still runs at build time). Use
   `"output": "hybrid"` when a page needs one of them.
6. `prerender: false` on a route emits an empty shell (invisible to any static
   search indexer): in hybrid it's an SPA island; in static it still gets its
   per-page module and renders fully client-side. Escape hatch for
   interactive-only pages.
7. Prerendered output pairs with post-build tooling: Pagefind can index `dist/`
   (content is baked into `#app`). Since puzzle 0.2.0 the build writes
   `<title>` PLUS og/twitter/canonical tags from the route `meta` head fields
   (see Routing) — and the build is the ONLY place those tags are ever written,
   so prerendering is what makes them exist at all. Set the top-level
   `"site": "https://example.com"` (the origin only) in puzzle.json and the
   build writes `dist/sitemap.xml`; a `public/sitemap.xml` of your own is kept
   instead.

## Styling

Tailwind v4 is the supported pipeline (`"styles": { "use": ["tailwindcss"] }` — the
CLI folds Tailwind output + collected `<style>` blocks into `dist/styles.css`
or `dist/styles-<hash>.css` when production hashing is on, `<style>` blocks
minified in production; wire it with `puzzle add tailwind`). A view, layout or
component `<script>` may also `import './page.css'`: in `"output": "static"`
every page links its own `_puzzle/<slug>.css` (hashed with the page module)
holding only the CSS its graph imports, in `build` and `dev` alike, so
page-only CSS loads only on that page. CSS imported from `app.js` reaches no
static page (the build warns); import it from a layout. SPA/hybrid builds emit
script-imported CSS as `app.css` (`app-<hash>.css` in production). Link
`/app.css` in `public/index.html`; the build rewrites the link to the emitted
name. For puzzle-pieces apps, import the theme after
`@import "tailwindcss"` — `@import "@magic-spells/puzzle-pieces/themes/default.css"`
(or the copied `app/styles/pieces.css`) plus any palette you offer
(`/themes/cool.css`, `/themes/warm.css`, `/themes/void.css`) — and style ONLY via
its semantic tokens (`bg-surface`, `text-ink`, `bg-brand`, `border-border`,
shell roles `bg-bar` / `bg-rail` / `bg-surface-panel`…). Two attributes on
`<html>` drive appearance: `data-scheme` is the palette (`cool | warm | void`;
absent = default) and `data-theme` is the style (`dark | dim | mixed | light`;
absent follows the OS — dim is the softer dark, mixed a dark sidebar around a
light panel, so anything on the frame uses the `bar-*` / `rail-*` roles). Tokens
are `light-dark()` pairs keyed on `color-scheme`, so the same markup is right in
every scheme × style; put both
attributes on any element to scope a subtree. Copy a palette in with
`puzzle add theme <name…>` (no name lists them with this app's install state);
the default lands as `app/styles/pieces.css`, every other as
`app/styles/themes/<name>.css`, and the `@import` line is printed, never
written. Persist and apply the choice with
`@magic-spells/puzzle-pieces/appearance` (`boot()` first thing in app.js,
`set({ scheme, mode })`, `mode: null` = follow OS) and inline
`@magic-spells/puzzle-pieces/pre-paint` in `<head>` before the stylesheet so
the stored choice paints before first paint.

## puzzle-pieces (component library)

Copy-in registry, shadcn-style: the piece files land in your app, and no piece
imports the registry package (only the optional theme CSS and the
`appearance`/`pre-paint` helpers under Styling come from it). Use
`puzzle add piece <name…>` (copies each piece + its transitive piece/lib
dependencies verbatim, records hashes in `pieces.lock`; refuses to overwrite any
existing file unless `--force` (`-f`); never runs npm or edits styles.css:
required npm packages, the theme merge and the stylesheets of the web components
a piece wraps are printed as next steps). Add each printed
`@import "…" layer(components);` once, after `@import "tailwindcss";` and in the
printed order: each line names the one it follows. When the app has no theme yet
it writes `app/styles/pieces.css` and prints the `@import` line. When the app's
`pieces.css` differs from the registry's, it prints a hint: run
`puzzle add theme default` for an unmodified older copy (0.8 pieces use tokens a
0.7 theme lacks, such as `surface-frame`, `bar-*` and `rail-*`), or hand-merge /
`--force` an edited one. A piece that needs extra palettes prints
`puzzle add theme <names…>` for the missing ones. The printed install line
carries each package's version floor —
`npm install @magic-spells/collapsible-content@^1.2.0` — so a piece never
resolves against an npm `latest` older than the component it wraps; run it as
printed. The default source is the `@magic-spells/puzzle-pieces` npm package:
the newest release on the CLI's own major.minor, or an error when there is none.
`--pieces-version` pins a release; `--registry` (or `$PUZZLE_PIECES_REGISTRY`)
takes `npm:<package>[@version]`, a local directory, or an http(s) URL. Once
copied, a piece is YOUR code: import it like any component
(`import Button from '../components/ui/Button.pzl'`) and use it as a capitalized
tag. Pieces follow a `BASE` + `VARIANT`/`SIZE` class-map convention with a
`class` prop for caller overrides. Audit copied pieces for SSG rule #1 above
before prerendering them.
