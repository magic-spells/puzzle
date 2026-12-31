# Puzzle

A SPA-first JavaScript framework with single-file components, reactive data binding, and Go-based compilation.

**[▶ Live demo](https://puzzle-music-demo.magicspells.io/)** — the [music example app](examples/music) built with Puzzle.

- **~200 ms production builds** — compile, bundle, Tailwind, and minify, end to end (todos example, Apple Silicon)
- **Small apps, honestly measured** — a minimal app is 24.1 KB gzip with the router, store, and validation included, not just a view layer; the complete todos example ships at 27.8 KB gzip. Regenerated every release by `npm run measure:size`
- **Zero JavaScript toolchain** — the CLI is one prebuilt Go binary; no Babel, no bundler config, no postinstall scripts

## Quick start

With Node 24 or later, install the `puzzle` CLI once (a prebuilt Go binary — no
toolchain needed):

```bash
npm install -g @magic-spells/puzzle
```

Then scaffold and run a new app:

```bash
puzzle init my-app
cd my-app
npm install
npm run dev
```

`npm run dev` updates the page as you edit, `npm test` runs the starter test in
`tests/`, and `npm run build` builds for production.

Inside a project, run Puzzle through its npm scripts or `npx puzzle <command>`.
Both use the CLI installed with the project, which always matches the
project's Puzzle; a global `puzzle` 0.10 or later from another 0.x minor stops
and says so, but an older one builds against the wrong runtime without a word,
so upgrade it (`puzzle upgrade`) or use the project's CLI.
`npx @magic-spells/puzzle init my-app` scaffolds without the global install.

Or add Puzzle to an existing project — one dev dependency gives you both the
client runtime and the CLI:

```bash
npm install -D @magic-spells/puzzle
```

> **Status: 0.12.0** — the current release. The browser runtime, Go
> compiler, static generator, and CLI are implemented and covered by Go,
> Vitest/jsdom, type, package, example, and browser-focused checks.
>
> Puzzle is pre-1.0, so **0.x minor bumps may carry breaking changes** — caret
> ranges do not cross them. See
> [CHANGELOG.md](CHANGELOG.md#upgrading-across-versions) before upgrading.
>
> **[constellation/doc/DOC-SPEC.md](constellation/doc/DOC-SPEC.md) is the canonical, frozen v1
> contract** — it indexes the numbered sections (§1–§69) across six domain
> cards, and they are the source of truth for exactly what ships; if anything
> here conflicts with it, the spec wins.

## Features

- **Single-file components** (`.pzl`) with template + scripts + styles — optional TypeScript (`<script lang="ts">`), scoped styles (`<style scoped>`), skeletons, comments, slots, and refs
- **Snippets** — `<Snippet fits="row" user>…</Snippet>` hands a component a template it can stamp repeatedly with its own data; parameters are declared as bare attributes, and a snippet forwards through a wrapper's `<Children/>`
- **Component families** — related components import as one unit and invoke with dot notation (`<Frame.Wrapper>`), scaffolded by `puzzle generate component Frame --family Wrapper,Content`
- **Reactive data** with automatic view updates
- **Values for nested views without prop drilling** — a view's `share()` hands values and callbacks to every view its template mounts, at any depth; a nested view reads them in `data({ shared })` under the sharer's class name in camelCase (`Tabs` → `shared.tabs`)
- **Two-way form binding with no directive** — `value={ draft }` and `checked={ todo.completed }` read *and* write; the compiler synthesizes the handler, so there is no `bind:` prefix and no mirror handler to maintain
- **Forms without the bookkeeping** — `createForm(this, Post, { from: post })` from the opt-in `@magic-spells/puzzle/forms` subpath gives a bindable draft (`value={ form.values.title }`), errors from the model's rules shown once a field is touched, `dirty`/`changed`, a double-submit guard, server field errors mapped back onto fields, and `reset()`
- **Model/store architecture** with adapters, relationships, schema validation, persistence, and read/write server sync — opt-in via the `@magic-spells/puzzle/adapter` subpath (local-only apps ship none of it)
- **Server data with no loading code** — `findOne`/`findMany` inside a view's `data()` fetch whatever the store is missing and settle before the view commits, so a committed `null` always means "does not exist", never "still loading"
- **Paginated server queries** — `findMany('post', { query: { page } })` caches each page (or cursor) on its own, `store.invalidate('post')` makes the views reading it refetch, and `store.syncStatus(record)` shows a save while it runs
- **Template expressions that are JavaScript** — `{ truncate(title.toLowerCase(), 40) }`, `{#for t in todos.filter(t => !t.done)}`: one closed grammar and method table, parsed once and shared with Magic Spells Sites, with display functions called like any function
- **Translations** — `{ t('cart.title') }` with one `app/locales/<tag>.json` per language: nested files, CLDR plurals through `Intl.PluralRules`, missing keys filled from the default at build time, and only the active locale's hashed file downloaded; `this.ctx.i18n.setLocale('es')` switches in place. Apps without `i18n` configured ship none of it
- **Multilingual static sites** — `i18n.routing: 'prefix'` gives every non-default language its own URLs (`/es/about`) and its own prerendered pages, with `hreflang` alternates, a `sitemap.xml` once `site` is set, a first-visit language redirect, `<html dir>` for right-to-left locales and translated page titles
- **Raw template blocks** — `{#raw}…{/raw}` turns off template-expression parsing so JSON, JavaScript, CSS, and syntax examples with literal braces compile as-is (HTML inside still renders normally)
- **Nested routing** with `<Outlet/>`, where a layout or view receives its child route — path routing by default, hash/memory via `hashRouter()`/`memoryRouter()` from `@magic-spells/puzzle/router-modes`; scroll restoration; base paths; anchors; mode-agnostic path-shaped hrefs via the built-in `link` function; named routes, so `link({ name: 'post', params: { slug } })` and `router.push({ name, params })` keep working when a path moves
- **Prerendered `:param` routes** — `staticPaths` lists a route's pages at build time (`/blog/:slug` becomes one page per post, per language), as an array, a function, or a model name
- **Runtime component selection** — `<Component is={ cards[embed.type] }>` picks one of the constructors the file imports; no registry, no runtime module lookup
- **Hooks for tests and tools** — `router.push()` resolves a `NavigationResult` instead of rejecting, `router.views` lists every page (with an optional `agent` description per route), `store.observe()` watches records from outside a view, and `await app.idle()` waits for the app to go quiet
- **On-demand route views** — `view: lazy(() => import('./views/Admin.pzl'))` in the route table downloads a view or layout on demand under `"build": { "splitting": true }`, guards first. A link to an unguarded lazy route starts the download when the pointer rests on it, a finger touches it or keyboard focus reaches it; `data-prefetch="off"` on a link or `prefetch: false` in the app config turns that off
- **Virtual DOM** with efficient diffing, pk-aware list keying, and `{#for}` rows and static markup cached between renders
- **Built-in view & component animations** (Web Animations API), including visibility-triggered enters and app lifecycle hooks
- **Route transitions**: sequential by default; overlapping cross-fades and shared-element morphs *(experimental — see below)*
- **App-level error handling** — one compiled `errorView` replaces a failed view in place with `{ error, info, retry }`; the `onError` hook funnels every framework-contained error
- **Go-based compiler** for fast builds and hot updates: template and style edits appear without a reload, and script edits reload with the store and local view state kept
- **`puzzle check`** — runs the app's own TypeScript over every `.pzl` and reports at the real line and column: `lang="ts"` scripts as written, and in templates the event handlers (an undeclared handler name, and in a `lang="ts"` component the wrong number of arguments or an argument of a known type that does not fit) and calls to the standard functions. Values a template reads from `data()` are untyped, so `{ user.nmae }` is not an error
- **SPA-first output with two optional prerender modes** — `"output": "hybrid"` (prerendered pages the SPA takes over) and `"output": "static"` (true static pages, no router or `app.js`); no request-time SSR server or hydration layer
- **[Puzzle Pieces](../puzzle-pieces) component library** — ready-made `.pzl` components installed with `puzzle add piece <name>` ([browse the catalog](https://magicspells.io/puzzle-pieces))

> **Experimental:** overlapping route transitions (`transitionMode:
> 'overlap'`) and shared-element morph transitions (`@magic-spells/puzzle/morph`)
> work and are tested individually, but their interaction matrix with other
> opt-in features (nested reused layouts, hash/base-path routing, anchors) has
> had less real-world mileage than the core. They're safe to try — just expect
> rougher edges there, and prefer the default sequential transitions where
> stability matters most.

## Installation

Puzzle needs Node 24 or later. Install it as a dev dependency. This one package
gives you **both** the client runtime
(`import { PuzzleView } from '@magic-spells/puzzle'`) and the `puzzle` CLI:

```bash
npm install -D @magic-spells/puzzle
```

The CLI is a prebuilt Go binary delivered through per-platform optional
dependencies (no compiler toolchain, no postinstall step). Prebuilt binaries ship
for **macOS (arm64, x64)**, **Linux (x64, arm64)**, and **Windows (x64)**; npm
downloads only the one matching your machine. Windows-on-ARM runs the x64 binary
under emulation. Once installed, `puzzle` is on your `PATH` for npm scripts:

```jsonc
// package.json
{
  "scripts": {
    "dev": "puzzle dev",
    "build": "puzzle build"
  }
}
```

### Scaffold a new project

With the CLI installed globally (`npm install -g @magic-spells/puzzle`):

```bash
puzzle init my-app
cd my-app
npm install
npm run dev
```

The generated app depends on `@magic-spells/puzzle` locally, so collaborators
who clone it only need `npm install` — no global CLI required.

For a TypeScript app, answer yes to the TypeScript prompt or pass the flag:

```bash
puzzle init my-app --typescript
cd my-app
npm install
npm run check
npm run dev
```

`npm run check` runs `puzzle check`, the type check.

Every component is `<script lang="ts">` with typed `data()`, props, events and
lifecycle hooks. A component names its props interface on the base class —
`class TodoItem extends PuzzleView<TodoItemProps>` — so `this.props` is typed
with no cast and the `props` a `data()` override receives
(`data({ props }: DataInput<TodoItemProps>)`) must fit it; plain
`extends PuzzleView` leaves props `any`. The modules are `.ts` — the build
entry `app/app.ts` and `routes.ts` — and `package.json` adds
`typescript` plus a `check` script. The build starts from `app/app.ts` when it
exists, otherwise `app/app.js`, and refuses an app that has both. It strips
types without checking them; `npm run check` is the type check, under the
strict `tsconfig.json` the scaffold writes. In an app with that
`tsconfig.json`, `puzzle generate` writes TypeScript too: `<script lang="ts">`
stubs, `app/models/<name>.ts`, and an `index.ts` family barrel.

### Other platforms, or building from source

The prebuilt binaries cover macOS, Linux, and Windows. On any other platform — or
if you prefer to build the CLI yourself — build it from a checkout with Go, then
put the `puzzle` binary on your `PATH`:

```bash
git clone https://github.com/magic-spells/puzzle
cd puzzle/packages/puzzle/compiler && go build -o puzzle ./cmd/puzzle
```

On Windows use `-o puzzle.exe`.

## Project Structure

```
my-puzzle-app/
├── app/
│   ├── app.js                # App initialization
│   ├── routes.js             # Route definitions
│   ├── models/               # Optional models and adapters
│   ├── views/                # Routed .pzl views
│   ├── components/           # Reusable .pzl components
│   ├── layouts/              # Route layouts with <Outlet/>
│   ├── assets/               # Source assets, including {#svg} files
│   ├── styles/               # Tailwind entry + global CSS
│   └── public/               # Static assets + index.html
├── tests/                    # Vitest tests (npm test)
├── puzzle.json               # Compiler, styles, and output config
├── vitest.config.js          # puzzle() compiles .pzl imports in tests; jsdom for the DOM
└── package.json
```

## Template Syntax

### Basic Interpolation

```html
<p>{ user.name }</p>
<h1>{ capitalize(title) }</h1>
<p>{ items.length } items, { currency(price * quantity) }</p>
<p>{ nickname ?? name } · { tags.join(', ') }</p>
<ul>{#for t in todos.filter(t => !t.done)}<li>{ t.title }</li>{/for}</ul>
```

A template expression is JavaScript from a closed table, so it means the same
thing when PuzzleKit compiles it to JavaScript and when Magic Spells Sites
evaluates it in Go. The grammar: literals, template literals, arrays and
objects; `a.b`, `a?.b`, `a[i]`; the operators with JavaScript precedence
(`+ - * / %`, comparisons, `== != === !==`, `&& || !`, `??`, `?:`); arrow
functions as call arguments (`items.map(i => i.name)`); and three kinds of
call — a display function by name (`currency(price)`), a method from the
table on a string, array or number (`name.trim()`, `items.filter(…)`,
`n.toFixed(2)`), and the globals `Math.*`, `Number`, `String`, `Boolean`,
`parseInt`, `parseFloat`, `isNaN`, `isFinite`, `encodeURIComponent`,
`decodeURIComponent`, `encodeURI`, `decodeURI`, `Array.isArray` and
`Object.keys/values/entries`. The count is `.length`. No method mutates
(`toSorted` and `toReversed`, not `sort` and `reverse`), and anything outside
the table — `new Date()`, `Date.now()`, `JSON.stringify(x)`, `**`, bitwise
operators, spread, regex literals, and `window`, `document` or `globalThis`
read as a value — is a compile error at its own line and column that names
the replacement. Member reads are
guarded: `{ user.address.city }` prints nothing when `address` is missing.

A template never reaches the view instance: `this` is a compile error in every
template expression, `@event` handler arguments included. Every value a
template shows comes through `data()`, and a handler reaches the view through
its own name (`@click={ save(items.length - 1) }` calls the view's `save`).
An `@event` value is always such a call (or the handler's bare name); inside
its arguments `event` is the DOM event and a chain rooted at it is
unrestricted — `@input={ rename(event.target.value) }`. Work on the event
itself, such as `event.preventDefault()`, goes inside the handler method or
through the `:prevent` modifier.

A literal brace is escaped with a backslash — `\{` and `\}` — anywhere an
expression could appear, attribute values included:

```html
<input pattern="[0-9]\{5\}" />
<p>Use \{ name \} to interpolate.</p>
```

For a whole block of literal braces (JSON, CSS, a syntax example) use
`{#raw}…{/raw}` instead — but `{#raw}` is not allowed inside an attribute
value, so the escape is the only way out there.

### Comments

```html
{## Single-line hash comments ##} {## Multi-line hash comments work too These
are useful for documentation ##}

<div class="user-card">
  {## TODO: Add user avatar ##}
  <h2>{ user.name }</h2>

  {#comment}
  <div class="temporarily-disabled">
    <p>{ user.bio }</p>
  </div>
  {/comment}
</div>
```

### Control Flow

```html
<!-- Conditionals with {:else if} chaining -->
{#if loggedIn}
  <p>Welcome back!</p>
{:else if loading}
  <p>Loading...</p>
{:else}
  <p>Please log in</p>
{/if}

<!-- Loops -->
{#for item in items}
  <li>{ item.name }</li>
{/for}

<!-- Multi-branch; a {:when} takes comma-separated values, matching any of them -->
{#case status}
  {:when 'loading', 'paused'}
    <LoadingSpinner />
  {:when 'error', 'no-connection'}
    <ErrorMessage />
  {:else}
    <SuccessContent />
{/case}

<!-- Inverted conditional -->
{#unless user.isAdmin}
  <p>Access denied</p>
{/unless}
```

See [constellation/doc/DOC-TEMPLATE-SYNTAX.md](constellation/doc/DOC-TEMPLATE-SYNTAX.md) for the full grammar.

### Events & Binding

```html
<!-- Event handlers -->
<button @click={ handleClick }>Click me</button>
<form @submit={ handleForm(event) }>
  <!-- Two-way: reads searchQuery AND writes the user's edit back. No handler. -->
  <input value={ searchQuery } />
  <select value={ selectedOption }></select>
</form>

<!-- A record's field writes the record itself, through validated update() -->
<input type="checkbox" checked={ todo.completed } />

<!-- Event modifiers: prevent / stop / once / passive / capture + key filters, and they stack -->
<input @keydown:enter={ handleSubmit } @keydown:escape:prevent={ cancelEdit } />
<button @click:once={ claimReward }>Claim</button>
<div @wheel:passive={ onScroll }>…</div>
```

**Two-way binding** (D147): `value=` and `checked=` on a plain `<input>`, `<textarea>`, or `<select>` bind in both directions when the expression is a bare identifier or a path of plain `.name` steps (`todo.completed`, `form.values.title`) — the compiler synthesizes the write-back handler. A bare identifier writes local state. A path writes its last field on the object the rest of the path names: a store record through validated `update()`, a plain object in place. Opt out with your own `@input`/`@change`, a non-path expression (`value={ x ?? '' }`), or a static `readonly`. Handlers on other events (`@blur`, `@keydown:enter`) coexist with the bind.

**Event modifiers** (`prevent`, `stop`, `once`, and key filters like `:enter`/`:escape`) stack; the canonical order is key-gate → once-spend → preventDefault → stopPropagation → handler. `passive` and `capture` set the native listener options (D187); `passive` with `prevent` is a compile error.

**Dynamic URL attributes** (`href={ url }`, `src="{ path }"`, …) never carry `javascript:` or `vbscript:`, and `data:` only in image positions: a blocked value leaves the attribute off, in the browser and in prerendered HTML alike, with a warning in development (D186). Static attributes you write yourself are left as written. See [constellation/doc/DOC-SPEC.md](constellation/doc/DOC-SPEC.md) §6.

### Slots & Nested Routing

```html
<!-- Layout outlet: the routed view renders at <Outlet/> -->
<div class="user-layout">
  <nav><!-- user navigation --></nav>
  <Outlet />
  <!-- routed view renders here -->
</div>

<!-- Named component slots: static slot="name" on a direct child -->
<Card>
  <h2 slot="header">Card Title</h2>
  <p>Card content</p>
  <!-- no slot attr → default slot -->
</Card>
```

**Named slots.** The child declares regions with `<Slot name="header"/>`, and the call site routes a direct child into one with a static `slot="header"` attribute (stripped from the rendered output). An unfilled marker renders its fallback body — the content between paired marker tags — or nothing when self-closing; routed views fill the default marker only. See [constellation/doc/DOC-SPEC.md](constellation/doc/DOC-SPEC.md) §24.

Reusable components declare default child content with `<Children/>`, and a paired marker's body is the fallback shown when the caller supplies nothing:

```html
<article class="card">
  <Children/>
  <footer><Slot name="footer"><button>OK</button></Slot></footer>
</article>
```

## Display Functions

A display function transforms a value for display without modifying the
underlying data. It is called like any function, and calls nest:

```html
{ truncate(capitalize(post.body.trim()), 140) }
<!-- trim, capitalize, then cut to 140 characters -->
{ date(post.publishedAt, 'long') }
<!-- September 24, 2026 -->
```

What a JavaScript method or `Math` global already says is not a function: use
`.toUpperCase()`, `.toLowerCase()`, `.trim()`, `.replaceAll(a, b)`,
`.join(', ')`, `Math.floor()`, `Math.ceil()` and `Math.abs()`. Lists are
shaped with array methods (`items.filter(…)`, `.toSorted(…)`, `.at(-1)`) or in
`data()`; counting, arithmetic and fallbacks are `.length`, the operators and
`??`.

The library is the **standard set** — the same names, arguments and meaning
in PuzzleKit and in Sites — plus the browser-only `link` and `timeago`. An
app registers its own through the `functions` config map and calls them the
same way (`{ specialFormat(product.title) }`); one that reuses a standard name
wins, with a development warning. An unregistered name never crashes a render —
the value passes through unchanged and a single `console.error` names the
offender (and, for a name JavaScript covers, the method to write instead).

### Text

```html
{ capitalize(name) }
<!-- First character uppercase, the rest untouched: iPhone → IPhone -->
{ truncate(content, 100) }
<!-- At most 100 characters, the … included -->
{ pluralize(count, 'comment') }
<!-- 1 comment / 3 comments; irregular: pluralize(n, 'person', 'people') -->
{ strip_html(post.excerpt) }
<!-- Tags removed -->
```

### Numbers

```html
{ currency(price, '$', 2) }
<!-- $1,219.99 -->
{ percentage(progress) }
<!-- 75.4 → 75% (the number as written) -->
{ number_with_delimiter(count) }
<!-- 1,234,567 in the viewer's locale; number_with_delimiter(n, ',') forces one -->
{ compact_number(followers) }
<!-- 1.2K, 45K, 3.4M -->
{ round(rating, 1) }
<!-- 4.3 — half away from zero, a number -->
```

### Values

```html
{ json(obj) }
<!-- JSON with sorted keys -->
```

### Markup Functions

Every interpolation is text unless its outermost call is one of these two, and
both are safe by construction:

```html
{ raw(post.bodyHtml) }
<!-- Real HTML, always through an allowlist sanitizer -->
{ newline_to_br(comment.text) }
<!-- Escaped text with a real <br> per line break -->
```

`raw` keeps document markup, links and images, `class` and `id` (DOMPurify's
defaults; no `id` on `<img>` and none starting with `__`), and
`target="_blank"` on links (always with `rel="noopener noreferrer"`; any other
target is dropped). It removes `<script>` (with its contents), `<style>`,
`<iframe>`, `<object>`, `<embed>`, `<svg>`, forms, every `on*` handler,
`style`, `name`, and any URL that is not relative or `http(s)` (links also keep
`mailto:` and `tel:`). Because `class` and `id` survive, sanitized content can
use your app's CSS and name its elements — for untrusted user HTML that is a
UI-overlay and naming risk (a `fixed inset-0` block over your page, an `id`
that shadows an undefined global), not code execution. A markup function must
be the outermost call of a text interpolation — inside another call, in an
attribute or a prop it is a compile error — so an app function can never
inject markup. Apps that never use either function ship none of this code.

### Dates

`date`, `time` and `datetime` take the presets `short`, `medium`, `long` and
`iso`, in the viewer's locale and time zone. With no preset, `date` is medium,
`time` is short, and `datetime` is the medium date with the short time. A
literal preset the standard functions do not know (`time(at, 'shrot')`) is a
compile-time warning (an app may register its own `time`), and at run time
an unknown preset renders the default.

```html
{ date(createdAt) }
<!-- Sep 24, 2026 -->
{ date(createdAt, 'long') }
<!-- September 24, 2026 -->
{ time(createdAt) }
<!-- 3:04 PM -->
{ datetime(updatedAt) }
<!-- Sep 24, 2026, 3:04 PM -->
{ datetime(updatedAt, 'iso') }
<!-- 2026-09-24T15:04:05-04:00 -->
{ timeago(publishedAt) }
<!-- 2 hours ago -->
```

### Translations

With `"i18n": { "locales": ["en", "es"], "defaultLocale": "en" }` in
`puzzle.json` and one `app/locales/<tag>.json` per locale:

```json
{
  "cart": {
    "title": "Your cart",
    "items": { "one": "{count} item", "other": "{count} items" }
  },
  "greeting": "Hello, {name}!"
}
```

```html
{ t('cart.title') }
<!-- Your cart -->
{ t('greeting', { name: user.name }) }
<!-- Hello, Ada! — fills {name} -->
{ t('cart.items', { count: cart.count }) }
<!-- 3 items — a numeric `count` picks the plural form -->
```

A missing key prints the key itself. Dates and numbers (`date`,
`number_with_delimiter`, `compact_number`, …) follow the active locale. Switch
languages with
`this.ctx.i18n.setLocale('es')`: the new file loads first, then the page
rebuilds in place and the choice is remembered. See `examples/i18n`.

Add `"routing": "prefix"` to the `i18n` block and every non-default locale gets
its own URLs under its tag (`/es/about`; the default stays unprefixed), with one
prerendered page per locale in static and hybrid output. `link()` adds the
active prefix for you, and `this.ctx.i18n.locales` is a list of
`{ locale, label, href, active }` entries a language switcher can render as is
(the `language-switcher` and `language-menu` pieces do).

## Single-File Components

```html
<!-- Button.pzl -->
<puzzle-view>
  <button
    class="btn { variantClass } { sizeClass }"
    @click={ handleClick }
    disabled={ disabled }>
    {#if icon}
    <Icon name={ icon } />
    {/if}
    <Children />
  </button>
</puzzle-view>

<script>
  import { PuzzleView } from '@magic-spells/puzzle';
  import Icon from './Icon.pzl';

  export default class Button extends PuzzleView {
    data({ props }) {
      const variant = props.variant || 'default'
      const size = props.size || 'medium'
      const icon = props.icon || null
      const disabled = !!props.disabled

      return {
        variant,
        size,
        icon,
        disabled,
        variantClass: `btn--${variant}`,
        sizeClass: `btn--${size}`
      }
    }

    // `click` is a callback prop: a parent writes <Button @click={ handler }>
    // and the compiler hands the child a function on this.props.click. There is
    // no this.$emit — the child gates the event, the parent's function does the work.
    events = {
      handleClick: (event) => {
        const { disabled } = this.getData()
        const { click } = this.props
        if (!disabled && typeof click === 'function') {
          click(event)
        }
      }
    }
  }
</script>

<style>
  .btn { padding: 0.75rem 1.5rem; border: 1px solid transparent; border-radius:
  0.5rem; cursor: pointer; transition: all 0.2s; } .btn--primary { background:
  var(--primary-color); color: white; } .btn--medium { font-size: 1rem; }
</style>
```

### Waiting for a render

`await this.renderTick()` resolves once every pending store flush and scheduled render has landed, including renders those schedule (D188):

```js
this.setState({ editing: true });
await this.renderTick();
this.refs.editor.focus();
```

It forces nothing and does not wait for async `data()`, requests or navigation; `app.idle()` waits for the whole app to go quiet.

### Imports

Component imports live in `<script>` and can be relative or use `@`, the
built-in alias for your `app/` directory — no configuration, works from any
depth:

```js
import Icon from './Icon.pzl';              // relative
import Icon from '@/components/Icon.pzl';   // app/components/Icon.pzl
```

### Component families

Related components can import as one unit and invoke with dot notation. Group
them in a directory with a plain JS barrel — `.pzl` stays one class per file:

```
app/components/Frame/
  Frame.pzl  Wrapper.pzl  Content.pzl  index.js
```

```js
// index.js
import Frame from './Frame.pzl';
import Wrapper from './Wrapper.pzl';
import Content from './Content.pzl';

export { Frame, Wrapper, Content };
export default Object.assign(Frame, { Wrapper, Content });
```

```html
<puzzle-view>
  <Frame>
    <Frame.Wrapper>
      <Frame.Content>…</Frame.Content>
    </Frame.Wrapper>
  </Frame>
</puzzle-view>

<script>
  import { PuzzleView } from '@magic-spells/puzzle';
  import Frame from '@/components/Frame';

  export default class Page extends PuzzleView {}
</script>
```

A dotted tag is an ordinary member expression resolved against module scope —
no registry, no compiler magic. `puzzle generate component Frame --family
Wrapper,Content` scaffolds the whole directory, barrel included.

## Monorepo

The framework lives at `packages/puzzle` in the `magic-spells/puzzle`
repository; the repo root is a private shell whose scripts delegate here.
`packages/` holds everything that releases in lockstep with it:

- [`packages/puzzle-lang`](../puzzle-lang) — the Puzzle template language
  (lexer, section splitter, AST, expression parser, positioned errors) as its
  own Go module, which the compiler imports
- [`packages/puzzle-pieces`](../puzzle-pieces) — the official component
  library (published to npm as `@magic-spells/puzzle-pieces`)
- [`packages/puzzle-devtools`](../puzzle-devtools) — the Chrome DevTools
  extension (ships as an extension zip, not npm)
- [`packages/puzzle-eslint`](../puzzle-eslint) and
  [`packages/puzzle-prettier`](../puzzle-prettier) — the `.pzl` lint and format
  plugins

Editor grammars live in their own repos — see Syntax Highlighting below.

## Puzzle Pieces

[Puzzle Pieces](../puzzle-pieces) is the official component library for
Puzzle — ready-made `.pzl` components (and their styles) you can drop into any
app. It lives in this monorepo and releases in lockstep with the framework:

```bash
npx puzzle add piece <name>
```

Pieces are fetched from the `@magic-spells/puzzle-pieces` npm package,
version-matched to your CLI — puzzle 0.10.x pulls the newest pieces 0.10.x — so a
piece is always authored for the compiler installing it. `--pieces-version`
pins an exact release; `--registry` accepts `npm:pkg[@version]`, a local
directory, or an http(s) URL.

A piece that is a component family installs path-preserving: its members land in
their own directory under the manifest's target
(`app/components/ui/NavigationMenu/Item.pzl`), barrel included, and
`pieces.lock` records each member by its full app-relative path.

Preview every piece in the live catalog at
[magicspells.io/puzzle-pieces](https://magicspells.io/puzzle-pieces).

## Syntax Highlighting

Editor extensions provide full `.pzl` highlighting — native HTML, JavaScript/TypeScript, and CSS per section, plus Puzzle's template expressions, directives, and event bindings:

- **[puzzle-vscode](https://github.com/magic-spells/puzzle-vscode)** - Visual Studio Code extension with snippets and completions
- **[puzzle-sublime](https://github.com/magic-spells/puzzle-sublime)** - Sublime Text 4 syntax package
- **[puzzle-zed](https://github.com/magic-spells/puzzle-zed)** - Zed extension (tree-sitter grammar)

Install instructions are in each repository's README.

## Documentation

- **[User Guide](constellation/doc/DOC-USER-GUIDE.md)** - Complete guide to building Puzzle applications
- **[Component Reference](constellation/doc/DOC-PUZZLE-FILE.md)** - Complete .pzl component documentation
- **[Data Layer](constellation/doc/DOC-DATASTORE.md)** - Models, adapters, and store management
- **[Build Process](constellation/doc/DOC-COMPILER-DESIGN.md)** - Compiler and build system details
- **[Deploying](deploy/README.md)** - Host configs for Vercel, Netlify, Cloudflare Pages, nginx and Apache (`puzzle add deploy <host>`)

### AI project memory

This repository uses [Constellation MCP](https://github.com/magic-spells/constellation)
as long-term project memory for AI-assisted development. The cards in
`constellation/` preserve decisions, features, data structures, component and
file relationships, flows, and plans so future AI conversations can recover the
full project context and build better plans without re-deriving earlier work.

## CLI Commands

Inside a project, type these as `npx puzzle <command>` (or use the npm
scripts) so the project's own CLI runs: it always matches the project's
installed Puzzle. A CLI 0.10 or later from another 0.x minor stops `build`,
`dev`, `check`, `generate` and `add piece` and names both versions
(`puzzle doctor` reports the same); an older one builds against the wrong
runtime without a word.

```bash
# Development server with hot updates (-p is --port; --host exposes it on the LAN)
puzzle dev --port 3000
puzzle dev -p 3000 --host --open

# Production build (default); -m development for readable output, -q skips the summary, the page report and the update notice
puzzle build
puzzle build -m development -q

# True static pages (no router, no app.js; per-page mount module)
puzzle build --static

# Prerendered pages plus the SPA bundle the router takes over
puzzle build --hybrid

# Type-check .pzl scripts and template expressions with the app's own TypeScript
puzzle check

# Serve an existing build the way a production host will
puzzle preview
puzzle preview ./my-app --port 4000

# Per-phase timing tables for builds and dev rebuilds
puzzle build --profile-build
puzzle dev --profile-build

# Upgrade the global CLI and this project, or only check what is available
puzzle upgrade
puzzle upgrade --check

# Print the CLI version (same as --version / -v)
puzzle version

# Install the Puzzle agent skill for your coding tools, or refresh it later
puzzle add skills
puzzle upgrade skills
```

Every command above is built and verified today. `puzzle build` compiles `.pzl` files and produces a working bundle; `puzzle dev` watches `app/`, rebuilds on change, and updates the open page: template and style edits swap in place, and other edits reload it with its state kept (the client is injected into `index.html` at serve time). Both run the declared style pipeline automatically — `"styles": { "use": ["tailwindcss"] }` in `puzzle.json` (tailwindcss-only in v1) — so Tailwind output is included in the served/built stylesheet.

### Build configuration

Settings live in `puzzle.json`. It is JSON, and it may hold `//` and `/* */`
comments; a trailing comma is an error. A key Puzzle does not know is an error
that names its line and the key you probably meant. `puzzle init` and
`puzzle add tailwind` write a `$schema` line, so an editor that reads JSON schemas
(VS Code does) completes the keys and marks mistakes as you type. VS Code also
needs that line to accept comments in the file. To add it to an existing file:

```json
{
  "$schema": "./node_modules/@magic-spells/puzzle/puzzle.schema.json"
}
```

Saving `puzzle.json` while `puzzle dev` runs restarts it with the new settings, on
the same port, and reloads the open page. A file with a mistake in it is reported
and the old settings stay.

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
built-in keys. Changing a variable in your shell needs a new `puzzle dev`.

For TypeScript, reference `@magic-spells/puzzle/puzzle-env` and augment the global
`ImportMetaEnv` interface with exact keys, for example
`interface ImportMetaEnv { readonly API_URL: string; readonly BETA: boolean; }`.
A view test under Vitest sees Vitest's own `import.meta.env`, not the values in
`puzzle.json`; supply test values through Vitest's configuration.

By default a build emits one entry bundle (`dist/app-<hash>.js` in production,
see below), and a dynamic `import()` is inlined into it. Set `"build": { "splitting": true }` in `puzzle.json` and each dynamic
`import()` becomes a lazy chunk under `dist/chunks/` that the browser fetches
only when that code path runs — the way to keep a heavy on-demand dependency (a
chart library, a diagram renderer, an editor) off the first page load.
Lazy chunks are content-hashed, and the build adds `modulepreload` links to the
shell for the entry's transitive static-import chunks; lazy chunks stay on
demand. esbuild's ESM splitting has no chunk-loader runtime, so it adds no
runtime bytes. The build's size banner also names your largest dependencies
and, in production builds, flags any single one over 200 KB (the threshold
assumes minified bytes, so dev builds never warn).

An app with many lazy pages gets many small files: one per page, one per
on-demand import, and one for each piece of code that some of them share. Add
`"pageFiles": 3` beside `"splitting": true` to merge the pages into three files in
production. Startup code becomes two files, shared page code one, small
on-demand imports one, and an on-demand import of 50 KB or more keeps its own.
Opening a page then downloads the pages it is merged with, guarded pages
included, so don't treat a route guard as a way to keep page code private.

Production builds content-hash their output names, split or not: the entry is
`app-<hash>.js`, the stylesheet `styles-<hash>.css`, and any CSS imported by the
entry `app-<hash>.css`. The build rewrites the shell's references to follow
them, so a deploy never leaves a browser holding a stale stylesheet or bundle.
Set `"build": { "hashNames": false }` to keep the fixed `app.js` and `styles.css`
(preloads stay on when splitting). Development builds always keep fixed names
and add no preloads. Files copied from `public/` are never renamed.

Hashing needs the shell to reference `app.js` as `/app.js`, `./app.js` or
`app.js`, and `styles.css` the same way. With `hashNames` unset, a file the
shell does not reference keeps its fixed name and the build prints one warning
for it; a missing `public/index.html` falls back for both files. The same holds
when another HTML page in `public/` (a hand-written `404.html`, an
`embed.html`) names `app.js`, `app.css` or `styles.css`: that file keeps its
fixed name, and the warning names the page. An app with no CSS gets no
stylesheet warning. An explicit `"hashNames": true` is strict instead: a shell
with no entry reference, or one naming an output the build did not emit, fails
the build; other public HTML pages are rewritten to the hashed names; and a
stylesheet nothing links still ships as `styles-<hash>.css`. Use
`"hashNames": false` when a host rule or another site needs the fixed URL.

`"output": "hybrid"` uses the same entry and stylesheet names as the SPA, with
prerendered HTML under `dist/<path>/index.html`. `"output": "static"` ships no
app entry: each page loads `dist/_puzzle/<slug>-<hash>.js` (or
`dist/_puzzle/<slug>.js` with `"hashNames": false`) and, in production, preloads
its shared `dist/_puzzle/chunks/`.

Splitting adds one deployment rule: chunk filenames are content-hashed, so a
new deploy writes new ones, and a tab still holding the previous entry will
ask for the chunk names that entry graph was built with. Keep the previous
`dist/chunks/` files available for a support window after a deploy, or deploy
immutably (each build to its own directory, with the old one still served). If a
lazy chunk is gone anyway (a 404, or an index.html fallback the import refuses),
the router reports the failure through `onError` as the `navigation` phase and
fails in place as any pre-commit failure does. It also checks whether a new
build replaced the open one, and when it has, writes the target URL and reloads
it, so the tab lands on the page it asked for in the current build.

That check is the build file. An SPA or hybrid build writes
`dist/puzzle-build.json`, `{ "id": "…", "builtAt": "<ISO 8601 UTC>" }`, and the
same id into the shell as `<meta name="puzzle-build" content="…">`; the id is a
hash of the emitted files. After a failed lazy load the router fetches the file
from the app's base, bypassing the HTTP cache, and reloads only when its id
differs from the page's. The same build (a chunk this deploy is itself
missing, or an error in the app), a failed request, a response that is not the
file and a page with no meta all stay put. A tab never reloads a document whose
build id is the one it just reloaded away from (kept in `sessionStorage`), so a
host serving a stale cached shell costs one wasted reload, not a loop. A rolling
deploy that serves two builds by turns can still bounce a tab between them. The fix
depends on the host serving a fresh `index.html` after a deploy: a tab that
reloads into a stale shell stays on the old build until the user reloads.
**Hosts must serve `puzzle-build.json` uncached, like `index.html`**:
`no-cache` or a revalidating default, never a long `max-age`, or a cached copy
hides the deploy from open tabs. The `puzzle add deploy` templates and `puzzle
preview` already do; a hand-written host config must keep the file out of its
long-lived cache rules. Static output writes no build file, `puzzle dev` relies
on its live reload instead, and `public/puzzle-build.json` is a reserved name.
A rejected import is never cached, so the next attempt loads again.

On an interactive terminal, `build` and `dev` also mention newer Puzzle releases.
The notice is printed from a cached answer and **never waits on the network** —
no build pays registry latency, ever. When that answer is more than an hour old
the command starts a detached background process to refresh it and exits without
waiting, so a release published since your last check is mentioned on the run
after the refresh lands rather than on the run that fetched it. A failed refresh
is not retried for fifteen minutes, so an unreachable registry costs one
short-lived process every quarter hour rather than one per command. Set
`PUZZLE_NO_UPDATE_CHECK=1` to disable it; the check is skipped automatically
when `CI` is set or output is not a terminal.

`puzzle preview` serves a build you already produced, with no watcher, no live
reload, and no `dev.proxy` — the artifact is checked exactly as it sits on disk.
Its optional argument is the **project** directory (its `dist/` is found for
you), not the output directory.
It serves per the resolved output mode: an SPA gets history-API fallback, hybrid
serves the prerendered page first and the shell otherwise, and static gets clean
URLs and a real `404.html` rather than the shell — a folder's own `404.html`
first, so a miss under `/es/` gets `dist/es/404.html`. It defaults to port 4000 so it
runs alongside `puzzle dev`.

`puzzle upgrade` covers both places Puzzle lives: the global CLI, if you have
one, and this project: the nearest `package.json` at or above the current
folder (no higher than your home folder), when it declares
`@magic-spells/puzzle`. It lists both with their versions before changing
anything, then asks about each one that is behind:

```
  the global CLI  0.9.0 → 0.10.0  (npm)
  this project    0.9.0 → 0.10.0  /Users/you/my-app (npm)
```

The row and the question name the project's folder, so you see where the
package manager will run before it does.

A project upgrade runs the package manager its lockfile names (in a workspace,
the root's), so `package.json` and the lockfile both move. When the new
version may have breaking changes (a new minor before 1.0), the question says
so, and afterwards it points at "Upgrading across versions" in the installed
CHANGELOG and at `npx puzzle check --fix`.
`puzzle upgrade --check` only lists; `--yes` upgrades everything that is behind
without asking. Without a terminal, only the install the command runs from is
upgraded, and the other is printed as the command to run.

### Agent skill

`puzzle add skills` installs the Puzzle agent skill — how to write `.pzl` files,
routing, the data layer, static output — into every Claude Code, Codex, and
Cursor config directory it finds (`~/.claude`, `~/.codex`, `~/.cursor`). On an
interactive terminal you pick the targets from a checklist; scripts install to
all of them.

The skill is compiled into the CLI binary, so it always matches the version that
wrote it. Each install records which version that was, so re-running the command
is how you refresh it:

- An install matching your current CLI is skipped as up to date.
- An older one asks before it is replaced. Declining leaves it alone but still
  installs anywhere that has no skill yet.
- On a non-interactive terminal an older install is refused rather than asked
  about, and needs `--force` (or `--yes` to accept the update).
- A symlinked install (a dev checkout linked into your config dir) is reported
  and left alone unless you pass `--force`.

`puzzle upgrade skills` refreshes only the installs you already have, and
`puzzle upgrade` offers the same refresh automatically after it installs a new
version.

`puzzle check` type-checks every `.pzl` file with the TypeScript the app itself
has installed (7 or later) — Puzzle never installs one for you — and reports each
error at its real `.pzl` line and column. A `lang="ts"` script is checked as
written. Every template expression is re-emitted as typed statements, but a value
the template reads from `data()` is typed `any`: the template check catches an
event handler missing from `events`, and a `lang="ts"` handler or a standard
function called with the wrong number of arguments or an argument of a known type
that does not fit — not a misspelled data field such as `{ user.nmae }`. A plain-JavaScript component
gets its template expressions checked and its script body left alone.

In a TypeScript app `puzzle dev` runs the same check after each save and prints the
errors in the terminal. Set `"dev": { "check": false }` in `puzzle.json` to turn that
off, or `true` to have it in a JavaScript app.

Before it type-checks, `puzzle check` looks for spellings Puzzle has renamed:
`this.setData(` (now `setState(`), `data(params, props)` (now
`data({ params, props })`), an unnamed `<Slot/>` (now `<Outlet/>` in a
layout or view, `<Children/>` in a component), and the `formatters` config key
and `app/formatters.js` (now `functions` and `app/functions.js`). It lists each
one and stops with an error. `puzzle check --fix` rewrites them in `app/` and
`tests/`, then type-checks. A site it cannot rewrite safely is listed for you
to finish by hand.

The full CLI surface (see [constellation/doc/DOC-SPEC.md](constellation/doc/DOC-SPEC.md) §13): `init`, `generate`, `add`, `check`, `preview`, `upgrade`, `version`, `doctor`, and `info` join `dev` and `build`.

```bash
# Scaffold a project; omitting the name prompts only in an interactive terminal.
# The argument may be a path: ../apps/my-app creates my-app inside ../apps.
puzzle init my-site --template static
puzzle init my-site -t static --typescript
puzzle init ../apps/my-app -y

# Generate a stub (component, view, layout, or model) — TypeScript stubs in an
# app with a tsconfig.json
puzzle generate component UserCard --path app/components/ui/

# Wire up Tailwind, install a piece or a palette (see Puzzle Pieces above), or run diagnostics
puzzle add tailwind
puzzle add piece <name>
puzzle add theme <name>
puzzle add skills

# Write a host config (vercel, netlify, cloudflare, nginx or apache) — see deploy/README.md
puzzle add deploy netlify
puzzle doctor

# Machine-readable environment and health reports
puzzle info --json
puzzle doctor --json
```

### Flag reference

Every command takes `-h` / `--help` and the global `--no-color` (the same
switch as `NO_COLOR=1`). Renamed spellings stay accepted: `add --overwrite`
and `init --dir` still work as hidden compatibility aliases (no notice in
0.10.x; they will be deprecated in a later release).

| Command | Flags |
| --- | --- |
| `puzzle` | `-v, --version`, `--no-color` |
| `version` | (none) |
| `init [app-name]` (alias `create`) | `-t, --template <default\|static>`, `--typescript`, `-y, --yes` |
| `dev [dir]` | `-p, --port <n>` (3000), `--strict-port`, `--host [ip]` / `--host=<addr>`, `-o, --open`, `--fixtures`, `--profile-build` |
| `build [dir]` | `-m, --mode <production\|development>`, `--static`, `--hybrid`, `--fixtures`, `-q, --quiet`, `--profile-build` |
| `preview [dir]` | `-p, --port <n>` (4000), `--strict-port`, `--host [ip]` / `--host=<addr>` |
| `check [dir]` | `--fix` |
| `generate <type> <Name>` (alias `g`) | `--path <dir>`, `--family <A,B>`, `-f, --force`, `--dir <app-root>` |
| `add <integration\|piece\|theme\|deploy\|skills> [name…]` | `-f, --force`, `-y, --yes`, `--dir <app-root>`, `--registry <source>`, `--pieces-version <v>`, `--skill-root <dir>`, `--static`, `--hybrid` (deploy) |
| `upgrade` | `--check`, `-y, --yes` |
| `upgrade skills` | `-y, --yes` |
| `doctor [dir]` | `--json` |
| `info [dir]` | `--json` |

`--host` alone listens on every interface and the banner adds a `Network:` URL
per LAN address. `--host <ip>` (an IPv4 or IPv6 literal, or `localhost`, right
after the flag) or `--host=<addr>` binds that address. Hostnames need the `=`
form: `--host=my.lan`.
`-y` takes every prompt's default without asking. `--json` keys are stable:
`info` prints `puzzle`, `platform`, `node` (null when node is missing),
`projectRoot`, `sourceDir`, `outputDir` and `styles`; `doctor` prints `dir`,
`ok`, `failures` and `checks` (each `{name, status, detail}`, status `pass`,
`fail` or `warn`).

## License

Puzzle is released under the [MIT License](LICENSE.txt).

---

<p align="center">
  Made by <a href="https://github.com/coryschulz">Cory Schulz</a>
</p>
