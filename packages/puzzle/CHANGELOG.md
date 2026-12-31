# Changelog

All notable changes to `@magic-spells/puzzle`. Dates are npm publish dates (UTC).

This project is pre-1.0. Per semver, **0.x minor bumps may contain breaking
changes** — and several have. Caret ranges do not cross 0.x minors, so
`^0.4.0` will not install `0.5.0`; upgrade the range explicitly.

Rationale for individual decisions lives in `constellation/decision/` as
numbered `Dnn` cards, referenced below.

## Upgrading across versions

Seventeen breaking changes are easy to miss on a multi-version jump. Most fail
loudly — a compile error, a constructor throw, an unresolvable import. Seven are
quiet: hashed production filenames (0.10.0) break only what names the old
files outside the build; the 0.8.0 template semantics change output without an error;
`i18n.locales` (reshaped, 0.9.0), `output: 'static'` (renamed, 0.2.0) and
`errorContent()` (removed, 0.6.0) are greppable; the stricter write-response
guard (0.6.0) is not — it depends on what your server returns, so it surfaces
at runtime on the first save — and neither is the behavior change under
auto-fetching finds (0.7.0), which turns some reads that used to be local into
requests.

**The config file is `puzzle.json` (0.12.0, D26).** This is loud: a project
with a `puzzle.config.js` and no `puzzle.json` stops with a message
(`puzzle dev` warns and runs on defaults). Move the object to `puzzle.json` as
JSON: double quotes, no trailing commas. Comments can stay. Then delete the old
file. `process.env.API_URL ?? 'http://localhost:3000'` becomes
`"${API_URL:-http://localhost:3000}"`.

**Puzzle needs Node 24 or later (0.10.0, D200).** Move your machine, CI and
your deploy host's build to Node 24 or later first. On an older Node, npm warns
`EBADENGINE` when it installs the packages (an error under `engine-strict`).

**Upgrade a global `puzzle` CLI with the project (0.10.0, D202).** A 0.9 CLI
cannot tell it is building a 0.10 app: the build exits 0 and the page is
blank. A 0.9 `puzzle upgrade` moves only the CLI it runs from, so run it once,
then run `puzzle upgrade` again: the 0.10 CLI offers the project too. Or skip
the global CLI: `npm run dev`, `npm run build` and `npx puzzle <command>` use
the project's own. From 0.10.0 on, a CLI across a breaking release from the
project stops with a message instead.

**Views write state with `setState()`, and `data()` takes one object (0.10.0,
D191, D197).** Both are loud. `this.setData()` is gone: rename it to
`this.setState()`, including in pieces copied before 0.10 (re-add them with
`--force`); a leftover call throws `this.setData is not a function`.
`data(params, props)` is `data({ params, props, shared })`, and a declaration
written `data(params, props)` or `data(params)` draws a compiler warning. Heed
it: at runtime the whole object arrives as the first argument, so
`data(params, props)` throws at its first prop read and `data(params)` reads
`params.id` as `undefined`. Write
`data({ props })`, `data({ params })` or plain `data()` for what the method
uses. One declaration is quiet: a single parameter that is destructured or has
another name (`data({ id })`, `data(p)`) looks like the new form, so it draws
no warning and `--fix` leaves it alone. Change it by hand to
`data({ params: { id } })` or `data({ params: p })`. One more change needs no edit:
`setState()` now re-runs `data()` when `data()` read the key (D23), so the
`refresh()` that followed it can go. In an async `data()`, only a
`getData()`/`getState()` call made before the first `await` is tracked, so
move it above the `await` or keep the `refresh()`.

**The router outlet is `<Outlet/>`, and the config key is `functions` (0.10.0,
D134, D7).** Both are loud. A bare `<Slot/>` is a compile error: write
`<Outlet/>` where a layout or view receives its child route and `<Children/>`
where a component receives call-site content. Named `<Slot name="…"/>` is
unchanged. `new PuzzleApp({ formatters })` throws: the key is `functions`, and
a static build's `app/formatters.js` is `app/functions.js`.

**`npx puzzle check --fix` does all four 0.10 renames (D199).** Upgrade a
global `puzzle` first (above). Then `npx puzzle check` lists every `setData(`,
positional `data(params, props)`, bare `<Slot/>` and `formatters` key with its
position and fails, and `--fix` rewrites them in place and type-checks. Sites
it cannot judge (a config passed by name, a `setData` on another receiver) are
listed for you to edit by hand.

**Production builds hash their output names (0.10.0, D181).** With no
`build.hashNames` key, a production build now writes `app-<hash>.js`,
`styles-<hash>.css` and, in `output: 'static'`, `_puzzle/<slug>-<hash>.js`
instead of the fixed names. The build rewrites `public/index.html` and every
prerendered page, so the app itself keeps working; what breaks is anything
outside the build that names the old files: a host rule, cache header, CDN
purge, service worker list or deploy script. Point those at the new names (or
patterns such as `styles-*.css`), or set `build: { hashNames: false }` to keep
the old ones.

**`i18n.locales` lists entries, not tags (0.9.0, D177).** Only apps that
configure `i18n` are affected. `ctx.i18n.locales` was a `string[]`; it is now
one `{ locale, label, href, active }` per configured locale, in config order.
Nothing fails at build time: a switcher built on the old list prints nothing
where a tag was, and handing an entry to `setLocale` throws a `RangeError`.
Where code wants the tags, write `i18n.locales.map((l) => l.locale)`.

**Template expressions change syntax, and templates print differently (0.8.0,
D176, D168, D173, D174).** The syntax half is loud: a formatter pipe is a
compile error (`{ price | currency }` is `{ currency(price) }` now), and so is
`this` or anything outside the expression table, each with a message that
names the fix. The printing half is quiet: templates keep compiling and render
something different — built-in functions changed output, `raw` renders
sanitized HTML, bare objects print nothing, and whitespace next to inline
elements renders. The 0.8.0 entry opens with an **Upgrading from 0.7**
checklist; work through it item by item.

**Tracked `findOne`/`findMany` fetch what is missing (0.7.0, D161).** The
rename half is loud: `store.loadAll` and the `loadAll` adapter verb are
`loadMany` now, and every old spelling throws (see the 0.7.0 entry). The
behavior half is quiet, and only affects apps that pass the `/adapter`
capability:

- **A mount-time seed keeps working but is now redundant.** An eager
  `loadMany` in `beforeMount` still loads and still marks the type complete, so
  the views that follow read a warm store and issue nothing. Delete the seed
  and its "never load inside `data()`" comment when convenient; keep it only if
  something at boot (a persisted-state restore, say) needs the records present
  before the first navigation.
- **A find that used to return `null` forever may now issue a request.** If a
  view called `findOne('post', id)` on an adapter-backed model for an id the
  store did not hold and treated the `null` as an answer, that read now fetches
  and the view waits for it. The result is the same `null` only when the server
  404s. Reads outside `data()` — event handlers, model methods — are unchanged
  and still never fetch.
- **`data()` runs more than once per navigation.** It always could, under store
  notifications; the settle loop guarantees it. A `data()` with a side effect
  or a one-shot gate in it was already wrong and now fails visibly.
- **A prerendered app fetches at BUILD time, so its endpoints must be
  reachable from the build machine.** `output: 'hybrid'` and `output: 'static'`
  run the same settle loop in Node, where there is no page to resolve an
  app-relative URL against — so a prerender read has exactly two answerable
  shapes. Have an API: give the app an absolute `apiURL`
  (`https://api.example.com`) the build machine can reach, and the build fetches
  it for real. Have no API: declare no `endpoint` and no read verb on the model
  — such a model never fetches — and seed the store in `beforeMount({ store })`.
  An app-relative read is neither, and fails the build with a diagnostic naming
  the route, the URL, and both fixes instead of
  `TypeError: Failed to parse URL`. A build-time read also means a private API
  needs its credentials available to the build — `beforeRequest` still runs, and
  a 404 settles as absence exactly as it does at runtime.

**Capitalized tag names are validated (0.7.0, D167).** A capitalized tag is a
component, and its name must now be `Ident('.'Ident)*` — `<Card>` or the new
dotted family form `<Frame.Wrapper>`. A capitalized name carrying a `-`, a `:`,
or an empty segment (`<Frame-x>`, `<Frame:Wrapper>`, `<Frame.>`) is a positioned
compile error, as is a dotted name rooted at a composition marker
(`<Slot.Foo>`). This fails loudly, and a build it fails was already broken:
the tag text is emitted verbatim as the ViewNode tag expression, so those names
compiled silently into syntactically invalid JavaScript. Lowercase tags are
untouched — custom elements with dashes and namespaced SVG keep working, so the
fix for a capitalized `<My-Widget>` is usually to lowercase it.

**`routerMode` takes a factory, not a string (0.6.0, D159).** Path routing is
the zero-config default — omit `routerMode` entirely. Hash and memory routing
are imports:

```js
import { hashRouter, memoryRouter } from '@magic-spells/puzzle/router-modes';

routerMode: hashRouter(),
routerMode: memoryRouter({ initialPath: '/x' }),  // replaces routerInitialPath
```

A leftover `'hash'` or `'memory'` string throws at `new PuzzleApp(...)` naming
the import — a runtime throw, not a compile error: the build succeeds but the
app does not boot.

**Per-view `errorContent()` is removed (0.6.0, D145 amended).** Register one
app-level view instead — `new PuzzleApp({ errorView: AppErrorView })` — which
receives `{ error, info, retry }` when a view or component fails to render. A
leftover `errorContent()` is silently ignored (nothing reads or reports it), so
grep for the name before upgrading.

**Server sync is opt-in (0.6.0, D157).** The adapter runtime lives at
`@magic-spells/puzzle/adapter` and is enabled once, by value:

```js
import { adapter } from '@magic-spells/puzzle/adapter';

const app = new PuzzleApp({ target: '#app', routes, models, adapter });
```

Model `static adapter = { endpoint }` declarations are unchanged.
`PuzzleAdapterError` moved to the subpath. Without the capability,
`record.save()` is a plain `TypeError` at call time.

**Write responses are shape-checked (0.6.0, D158).** `create`/`update` must
resolve to an object carrying the primary key, or to nothing. A 2xx body that
is neither — `"OK"`, `true`, `[]`, `{}`, or an object with no primary key —
now throws where 0.5.0 marked the record synced, and the un-synced record means
a retried `save()` re-POSTs. If your server acknowledges writes without echoing
the record, write a `create`/`update` function that returns nothing (or unwraps
the envelope); see the 0.6.0 entry for both shapes.

**Composition markers are capitalized (0.4.0, D134).** Lowercase `<children/>`
and `<slot>` are no longer valid in any position:

| Before | After |
|---|---|
| `<children/>` | `<Children/>` |
| `<slot/>` in a component | `<Children/>` |
| `<slot/>` in a routed view or layout | `<Slot/>` (`<Outlet/>` since 0.10) |
| `<slot name="x"/>` | `<Slot name="x"/>` |

The call-site `slot="x"` **attribute** is unchanged — only the tags moved. Two
of the three errors name their replacement outright:

```
the default marker is spelled <Children/> (D134)
named slots are spelled <Slot name="…"/> (D134)
```

A bare `<slot>` is the one case the compiler cannot decide for you, because the
old spelling meant two different things depending on where it sat, so the error
offers both:

```
bare <slot> is not a marker — use <Children/> for call-site content
or <Outlet/> for the router outlet (D134/D199)
```

Pick `<Children/>` if that position received content from the call site, or
`<Outlet/>` if it received a child route. `puzzle check --fix` rewrites only
the capitalized `<Slot/>`, so change a lowercase `<slot>` by hand.

**`output: 'static'` changed meaning (0.2.0, D81).** If you set it before
0.2.0, rename it to `output: 'hybrid'` to keep the behavior you had. The name
`'static'` now produces a genuinely static site — no router, no `app.js`. This
one is *not* a compile error; it silently builds a different product.

## 0.12.0 — unreleased

### Changed

- **BREAKING: the config file is `puzzle.json`, not `puzzle.config.js` (D26).**
  The compiler reads it directly, so no command starts Node just to load
  settings. The keys and their meaning are the same, and `//` and `/* */`
  comments are allowed. A syntax error names its line and column.
- **Environment values are placeholders (D190).** `"${NAME}"` and
  `"${NAME:-default}"` work in `env` values, `site` and `dev.proxy` targets. A
  variable that is not set and has no default is an error, except in a
  `dev.proxy` target, where it leaves that prefix unproxied.
- **BREAKING: an unknown key in `puzzle.json` is an error (D26).** A misspelled
  `"style"` used to build the app with an empty stylesheet and report success. The
  message names the line and the key you probably meant.
- **`puzzle dev` restarts itself when `puzzle.json` changes (D27).** The port stays
  and the open page reloads with its state. A file with a mistake in it is reported
  and the old settings stay.
- **`puzzle check` no longer needs Node (D165).** It runs TypeScript 7's native
  program directly.

### Added

- **A JSON schema for `puzzle.json`**, so editors complete its keys and mark
  mistakes. New apps link it with `"$schema"`.
- **`build.pageFiles` merges lazy pages into a few files (D210).** With
  `"splitting": true, "pageFiles": 3`, an app with 32 lazy pages went from 125
  JavaScript files to 11, and from 59 requests to 5 on one page. It is about file
  count, not speed: loading took about as long, and a page also downloads the pages
  it is merged with. Production builds only.
- **`puzzle dev` puts template and style edits into the open page without a
  reload (D209).** Scroll, focus, typed text and every view's state stay. It
  covers `.pzl` markup, `<style>` blocks, Tailwind
  classes and `public/*.css`. A `<script>` or module edit still reloads with
  state restored, as before.
- **Static sites get the same swaps.** The open page takes a template edit at once and
  its HTML is rebuilt behind it. Script edits and `public/*.css`
  rebuild and reload as before.
- **Typed text survives more edits.** When a swap has to make an input again, its text
  and focus come back, and a reload keeps the text in form fields too (never passwords,
  card details or one-time codes).
- **Type errors after each save.** In a TypeScript app `puzzle dev` runs
  `puzzle check` behind every save and prints the errors in the terminal. It never holds
  up the page. `"dev": { "check": false }` turns it off, and `true` turns it on in a
  JavaScript app.

### Faster

- **A template or style edit reaches the screen in about 35 ms**, in a
  10-component app (320 ms in 0.11.1) and in a 1,000-component one (727 ms). An
  edit that adds a new Tailwind class takes 28 ms (329) and 176 ms (773); a
  script edit, which reloads, 85 ms (327) and 516 ms (734). Medians of 9 and 7
  saves in Chromium on a 4-core 2.1 GHz Xeon Linux machine. The page gets the edited component before the bundle is rebuilt, a save is
  picked up after 15 ms instead of 150, and Tailwind's output is watched instead
  of polled. On a static site a template edit takes about 33 ms, with 10 pages (253
  before swaps) or 200 (319).
- **A first test run is more than twice as fast.** The Vitest plugin runs the
  compiler itself instead of starting Node for each `.pzl` file: 7.7 s to 3.3 s for
  110 components. Later runs read Vitest's cache, as before.
- **`puzzle check` on a new TypeScript app takes 58 ms instead of 129.** Both are
  medians on a 4-core 2.1 GHz Xeon Linux machine.

### Fixed

- **A tab no longer misses a dev reload** that lands while it is loading or while
  the tab holding the live connection closes.
- **`puzzle dev` no longer reads a `.pzl` file halfway through a save.** During
  quick saves it could find the file empty, show a build error and reload.

## 0.11.1 — 2026-12-29

Production sizes: hello-world **24.1 KB gzip** (24.0 in 0.11.0), todos
**27.8 KB gzip** (27.7).

### Faster

- **`puzzle dev` on a static site is ready sooner.** On a 245-page site the
  first start goes from 5.1 s to 2.8 s (medians of 10 starts each on a 4-core
  2.8 GHz Xeon Linux machine), with background page rendering (D208) included.
  The usage scan reads files in parallel; startup no longer waits for Tailwind
  before it builds; the browser and prerender bundles build at the same time;
  and the prerender bundle's source map is a separate file, so Node loads a much
  smaller bundle. HTML escaping is quicker too. `puzzle build` gets the faster
  scan and page rendering as well.

- **`puzzle dev` on a static site no longer renders every page before it is
  ready.** Startup compiles everything and renders the home and 404 pages. Any
  other page renders when you first open it, and the rest render in the
  background right after the ready line, so an error in a page you never open
  still shows in the terminal and the overlay. On a 222-page site ready goes
  from 2.5 s to 1.7 s. `puzzle build` still renders every page. If you quit
  `puzzle dev` in the first second or two, `dist/` can be missing pages (D208).

### Fixed

- **The usage scan skips other projects kept inside the project.** An
  `app/` folder outside the project's own `app/` (a set of tutorial or
  example projects beside the app) is no longer read for template usage. Its
  `t()` calls printed the "templates use the t function" i18n warning in an
  app that never calls `t`, and its functions were kept in the app's bundle.
  A `.pzl` the app imports from such a folder is still checked: the build
  fails naming the file if it needs something this build left out.
- **The Slider thumb shows in dark mode (puzzle-pieces).** The thumb was
  `bg-surface`, the same dark tone as the track in dark mode, so it
  disappeared. It now has a 2 px ring in the brand color around a
  `bg-brand-ink` fill, so it stands out from the page and the track in every
  palette, light and dark. Re-copy the piece with
  `puzzle add piece slider --force`, or change the class by hand.
- **A bound `style` works under a strict `style-src` policy.** It is written
  through the element's style object, so a page served with `style-src 'self'`
  no longer drops it.
- **A handler reads the current route while a navigation loads, wherever it is
  rendered.** During a params-only navigation (`/item/1` to `/item/2`), a
  handler written in the view but rendered by a component (slot content, a
  snippet, or a callback prop such as `<Button @press={ save }>`) read the
  destination's `this.params` and `this.route` before the navigation
  committed. A click in that window could save against the wrong id.

## 0.11.0 — 2026-12-05

Production sizes: hello-world **24.0 KB gzip** (23.8 in 0.10.1), todos
**27.7 KB gzip** (27.7).

Updates in long lists rebuild only the rows that changed. The compiler lists,
for each `{#for}`, the values a row shows and the values it hands on to a
component, and a row is drawn again only when one of them changed (D170).
Selecting a row in a list of 1,000 plain objects draws two rows, and an
unrelated `setState()` draws none, where every row used to be drawn.

A list drawn through a snippet gets the same benefit. A slot marker that hands
over arguments keeps what its `<Snippet>` drew last, and the snippet is drawn
again only when a value it shows or hands on changed (D166). In a list of
1,000 rows drawn through a snippet, selecting a row draws two rows, updating
one draws one, and an unrelated `setState()` draws none, where all 1,000 used
to be drawn.

Templates compiled by 0.11 need the 0.11 runtime: the compiled list call
changed shape. Build with the CLI and the `@magic-spells/puzzle` package of
the same version.

### Changed

- **Rows of plain objects are reused.** A row is compared by the values it
  shows, not by the object behind it, so a list rebuilt from copies with the
  same values draws nothing, unless a row hands its item to a component or a
  bound control: a copy is a different object, so that row is drawn. A field
  changed in place on a plain object *is* drawn on the next render when the
  row shows it. Rows of plain objects used to be drawn on every render.
- **Rows that show a relation, a getter or a deep path are reused too.**
  `{ post.author.name }`, or a getter such as `{ todo.label }`, is compared as
  the value it shows, so the row is drawn on the next render of the list's
  view when that value changed, and left alone when it did not.
- **A field assigned straight onto a record shows on the next render.**
  `todo.title = 'x'` still notifies nobody, so nothing asks for a render, but
  the next render of the list's view draws that row. Change records through
  `update()` so the view renders on its own.
- **A component in a row of plain objects renders less often.** Such rows
  used to be drawn on every render of the list's view, so a child given slot
  content, or a prop that is new on every build (an array literal, the result
  of a function call, `NaN`), rendered every time. It now renders only when
  its row is drawn again. A child given the same plain object still
  does not see a field changed in place on it: pass a new object, or pass the
  field itself as a prop.
- **A snippet is drawn again only when a value it shows or hands on
  changed.** A marker with arguments (`<Children user={ user }/>`) keeps the
  nodes its snippet drew, so a row component under it renders only when its
  row changed. A snippet is still drawn on every stamp when its marker has no
  arguments or sits inside a range `{#for}`, when the marker or the snippet is
  in a `{#for}` row whose key is null, when its body loops over an array, or
  when its body holds anything that keeps a row drawn on every render ("Some
  rows are still drawn on every render", below). A child in a snippet body
  given the same plain object does not see a field changed in place on it, as
  in a row.
- **Components in a kept snippet survive a change before the marker.** When
  an unkeyed list before a marker changes length, a snippet the marker keeps
  keeps its components, the text typed into an uncontrolled input in its body,
  and the order of its portal content.
- **Functions called in a row or a snippet are taken as pure.** A reused row,
  or a snippet that is not drawn again, does not call them again, so an app
  function that reads the clock, a module variable or the store shows a stale
  value. Compute such a value in `data()` and pass it in.
  `timeago` is known to read the clock: a row or a snippet that calls it is
  drawn every time.
- **Some rows are still drawn on every render.** A row that holds another
  `{#for}` (its inner rows are reused), declares a `<Snippet>`, holds a handler
  that reads view data, calls a function, uses a range `{#for}` variable or
  picks its handler with `? :`, holds slot fallback content that reads view
  data, passes an arrow to an app function, calls `timeago`, selects a
  `<Component>` from a module `let`, or holds an `island` whose content is not
  fixed is drawn every time.
- **An unchanged row costs almost nothing to patch.** The patcher hands a
  reused row back without walking it, and skips the move pass when no row
  moved, was added or was removed.
- **Development: the `list-rows` event has no `conservative` field**, and the
  dev counters no longer count conservative list sites.
- **Creating records is faster.** Creating 10,000 three-field records takes
  6.6 ms, where 0.10.1 took 16.1 (D206, D207). A record keeps its store, type
  name, synced and removed flags, and render revision in private fields.
  `record._store`, `_type`, `_synced` and `_deleted` read as before. A clone
  that keeps a record's prototype (lodash `cloneDeep` or `clone`, Ramda
  `clone`) still works as a copy outside the store: those names read
  `undefined` on it. A `Proxy` around a record and `Object.create(record)` now
  read them as `undefined` too, so they no longer reach the store: a proxy's
  `update()` changes the record but tells no view. Copy a record with
  `{ ...record }` or `record.toJSON()`, or edit it through `/forms`.
  `new Model({ _type })` outside a store drops `_type`, as a record in a store
  always did.
- **Changing many records in one frame is faster.** The store no longer
  builds a key string for every changed record; in a large batch it skips the
  records of types nothing watches by id (D207). For 10,000 three-field
  records, updating every 10th takes 0.48 ms, where 0.10.1 took 0.78, and
  destroying all takes 1.9 ms, where it took 4.7. A flush that carries one
  change costs the same as in 0.10.1 (about 460 ns). When a record's first
  save moves it to a new id before the flush, the views and observers watching
  the new id are called before those watching the old id, the reverse of
  before.

### Fixed

- **A form control beside a slot marker in a store-record row kept a state it
  was given with no model change.** A row holding a slot marker is copied on
  every render, and the copy dropped the row's list of form controls, so a
  checkbox the user toggled was not put back to the model value. The copy keeps
  the list, and every element patch ends by putting the row's controls back.
- **Rows and refs of a new component were torn down when the component it
  replaced finished its leave.** When a component left with an out animation or
  hide hooks and a new one took its place, the leaving tree's teardown reached
  vnodes the new one had mounted: its list rows, refs, portals and slot content
  could vanish when the animation ended. A leaving component and every view
  inside it now hold their own copies of their tree (D205). A layout that swaps
  the element around `<Outlet/>` while the old one leaves still loses the routed
  page (D30).
- **A child whose `data()` failed on an update was not mounted again.** With
  no `errorView`, a child that failed inside a list row that was not drawn
  again stayed gone, because the next render of its parent skipped the reused
  nodes above it. A view that fails now marks the views above it to walk their
  tree on their next render, so that render mounts the child again, under a
  reused row or a kept snippet.

## 0.10.1 — 2026-11-30

Production sizes: hello-world **23.8 KB gzip** (23.9 in 0.10.0), todos
**27.7 KB gzip** (27.8).

### Changed

- **A keyed reorder moves only the rows that changed position.** A keyed
  `{#for}` keeps the longest run of rows that are still in their old order and
  re-inserts only the others, so a swap of two distant rows re-inserts 2 rows
  and a row lifted any distance re-inserts 1, where every row in between used
  to be re-inserted. A one-place move, a drop and a full reverse re-insert the
  same row as before. On a lift of more than one place, a distant swap or a
  shuffle, the row that moved is now the one re-inserted: it loses focus, its
  running CSS transitions stop and its keyframe animations restart, so a "move
  to top" button inside the row loses its own focus. Every other row now keeps
  its focus, transitions and scroll position, which it used to lose. Rows that
  outside code reordered in the DOM without updating app state are no longer
  put back on the next render, and a node injected among keyed rows stays
  where it is instead of moving to the front; code that rearranges a view's
  DOM needs `island`.
- **A keyed re-render matches rows by position first.** Each keyed row is
  first checked against the old row in its place, and the key maps are built
  only when that check misses, so updating, selecting or swapping rows in a
  long keyed list does less work. With unique keys the DOM operations are the
  same as before.
- **Each model schema is normalized once.** A model's fields, relationships,
  primary key and `date()` fields are worked out the first time they are asked
  for and shared after that, so default-keyed lists and record
  create/update/destroy do less work per row.
- **Form-control syncing is decided from the template's tag.** Whether an
  element's `value` or `checked` is kept in step with the live DOM now follows
  the tag the template wrote (`input`, `textarea`, `select`) instead of reading
  the element's `nodeName` back from the DOM.
- **Smaller compiled templates.** A library call compiles to
  `__f.get("name")(…)` on the registry, a conditional whose branches are each
  one node emits that node instead of a one-item list, and a lone list-valued
  child is the children list itself. Across 341 templates the compiled output
  is about half a percent smaller (−0.52% min+gzip).
- **A row cell that holds a row-cached handler is cached with the row.** In a
  `{#for}` row, a cell such as
  `<td><a @click={ remove(row.id) }>…</a></td>`, whose handler reads only
  loop variables, is now built once for the row and skipped on later renders,
  as a cell with a view-level handler already was. A handler that also reads
  render data keeps its cell dynamic. In a row with an unkeyed inner loop
  (which warns in development), the cell beside that loop is now kept when the
  inner list grows, where it used to be recreated.
- **Internal simplifications** in the router (one record for the navigation in
  flight), the model, the store, views and the view manager, with no behavior
  change beyond the fixes below.
- **Fewer allocations when a record validates, a component mounts and a view
  is destroyed.** Field errors collect into one array, a component's enter
  animation no longer feeds an unread `.then`, and `destroy()` clears refs
  without first copying their keys.
- **Testing: a hand-built `ctx.formatters` needs `get(name)`.** Compiled render
  code now calls the registry's `get(name)` instead of reading `getAll()`. The
  `/testing` context builds a real registry, so tests that use it are
  unaffected; a test that passes its own `ctx.formatters` double must give it
  a `get(name)` method.

### Fixed

- **A tab opened before a deploy can still navigate to a lazy route.** The
  deploy removed the chunk files the old tab's route table names, so the
  host answered 404 (or index.html, which the import refuses), the router
  reported `onError` and the click did nothing. Every SPA and hybrid build now
  writes `puzzle-build.json` (`{ "id", "builtAt" }`) beside `index.html` and
  the same id into the shell as `<meta name="puzzle-build">`. The id is a hash
  of the emitted files, so the same output gives the same id. When a
  `lazy()` view or layout fails to load, the navigation still fails as before
  (`onError` hears it, `push()` and `replace()` resolve `'error'` at the same
  moment), and the router also fetches `puzzle-build.json`, bypassing the HTTP
  cache. If the file names another build and nothing has navigated since, the
  router writes the target URL as the navigation would have (a push adds an
  entry, a replace or a pop rewrites the current one, and a guard redirect
  does as its navigation does) and reloads it, which loads the new build at
  that page. Everything else stays on the page as before: the same build (a
  chunk missing from this deploy, or a mistake in the app), offline, a failed
  request, a response that is not the build file, a shell without the meta.
  A tab never reloads a document whose build id is the one it just reloaded
  away from (it keeps that id in `sessionStorage`), so a host serving a stale
  cached shell costs one wasted reload, not a loop. Memory mode, prefetch,
  `output: 'static'` and `puzzle dev` (whose live reload already reloads open
  tabs) are unchanged. The fix depends on the host serving a fresh
  `index.html` after a deploy, and on it not caching `puzzle-build.json` any
  more than `index.html`; the `puzzle add deploy` templates and `puzzle
  preview` do both. A tab that reloads into a stale shell stays on the old
  build until the user reloads. A root-level `public/puzzle-build.json` now
  fails the build, as `public/app.js` does. Apps that use `lazy()` grow 183
  bytes of JS gzip (`examples/blog`); apps that do not are unchanged in JS,
  but every SPA and hybrid shell gains the build meta (46 bytes raw;
  `index.html` +21 to +24 B gzip in the examples).
- **A `data()` key named like an `Object.prototype` member is dropped when
  `data()` stops returning it.** A key such as `toString` or `constructor`
  stayed visible to the template after a later `data()` run left it out.
- **`router.stop()` clears the navigation in flight.** Under locale prefix
  routing, a locale switch after `stop()` interrupted a navigation reloads the
  page in the address bar, not the stopped navigation's destination.
- **A moved or replaced keyed row carries its live DOM.** When a row's root is
  a component that later swaps its own root element (a nested view that
  finishes async data, leaves its skeleton or shows an error view), the row
  kept pointing at the old, detached node: a later reorder could put that node
  back in the list or leave the live one behind, and a prepend or a same-order
  render could throw and empty the list. A row showing the app's `errorView`
  also ended its range before its recovery marker, so a move left the marker
  at the old position. A row now moves, recovers and is replaced as its whole
  live range, error view and marker included.
- **Two `{#for}` loops side by side in one element render the right rows**
  (broken in 0.9.0 and 0.10.0). Keyed children of one element share one key
  space, so when the two loops' rows share a tag and a key (a star rating made
  of two range loops of `<span>`, whose rows both key 1, 2, 3…), one element
  was patched into two rows: the list showed the wrong rows, then threw
  `NotFoundError`. Each old element now goes to at most one new row, and a
  repeat of a key mounts fresh. Rows that share a key can still trade
  elements, component state and focus, or be unmounted and mounted again
  (exit animation, `destroyed()`/`mounted()`, local state lost); the
  development warning says to give one loop its own keys or wrap each loop in
  its own element.
- **A focused, edited number field no longer destroys its view when a render
  removes it (Chromium).** Chromium commits the typed text with a
  `change` event as the field is removed, and the two-way bound field (D147)
  re-rendered its view inside the render that was removing it, which threw
  `NotFoundError` and left an empty spot where the view was. Ordinary paths hit
  it: an inline editor closed with Escape, a list row removed while its number
  field was focused, and a dialog closing over a field its parent owns (there
  the dialog was lost). A bound write made during a render now renders with the
  next frame, which also covers a render that moves or disables the field and a
  hook that calls `focus()` inside a render. Broken since 0.5.0.

## 0.10.0 — 2026-11-20

Production sizes: hello-world **23.9 KB gzip** (23.0 in 0.9.0), todos
**27.8 KB gzip** (27.0).

### Breaking

- **BREAKING: Puzzle needs Node 24 or later (D200).** Everything that runs on
  Node — the `puzzle` shim, `puzzle.config.js`, prerendering, `puzzle check`
  and the test helpers — needs 24 or later. `@magic-spells/puzzle`,
  `@magic-spells/puzzle-pieces` and the ESLint and Prettier plugins declare
  `"engines": { "node": ">=24" }`, so npm warns `EBADENGINE` when it installs
  them on an older Node. `puzzle doctor` fails below 24, and every
  `puzzle init` template declares the same `engines`, which deploy hosts such
  as Vercel and Render read to pick the build's Node. CI runs the framework's
  JavaScript suites on Node 24 and Node 26.
- **BREAKING: `setData()` is now `setState()`, and `getState()` is new (D191).**
  `this.setData(...)` is gone with no alias; rename every call to
  `this.setState(...)`, which takes the same `(key, value)` or object map.
  `getState()` returns a copy of the state layer alone (what `setState()`
  wrote), while `getData()` still returns the merged model the template reads.
  An old call throws `this.setData is not a function` the first time it runs,
  and `puzzle check` flags it (`puzzle check --fix` renames it, D199). Search for `setData(` to find them all, but
  leave DOM calls such as `event.dataTransfer.setData()` alone. Pieces you
  copied with `puzzle add piece` before 0.10 call `setData()` too: re-add them
  with `puzzle add piece <name> --force`, or rename the calls by hand.
- **`setState()` re-runs `data()` when `data()` read the written key (D23).**
  The `this.refresh()` that used to follow `setState()` is no longer needed:
  when the last `data()` run read a key through `this.getData()` or
  `this.getState()`, writing that key re-runs `data()` with the next render,
  once however many writes came before it, so `this.setState('filter', 'done')`
  alone narrows a list `data()` filters. A key `data()` never read still only
  re-renders. In an async `data()`, only `getData()`/`getState()` calls made
  before the first `await` are tracked, so read state above it. A leftover
  `setState()` + `refresh()` pair keeps working and
  still runs `data()` once; delete the `refresh()` when convenient. Keep
  `refresh()` where `data()` derives from something the runtime cannot see (an
  instance field, a module variable, the clock) or where the caller needs the
  new model rendered before its next line. What changes behavior: a `data()`
  that fetches or has side effects now re-runs after a `setState()` of a key it
  read, where before it ran only on `refresh()`.
- **BREAKING: `data()` takes one object, and `share()` is new (D197).**
  `data(params, props)` is now `data({ params, props, shared })`: destructure
  only what you use (`data({ props })`, `data({ params })`, or `data()`). A
  method left on the old form gets the whole object as its first argument and
  `undefined` as `props`, so it fails at the first prop read; the compiler
  warns on every `data(params, props)` / `data(params)` declaration. A single
  parameter that is destructured or has another name (`data({ id })`,
  `data(p)`) looks like the new form, so it draws no warning and reads
  `undefined`: change it by hand. The new
  optional `share()` method takes the same object and hands values and
  callbacks to every view its template mounts, at any depth and through slots,
  under `shared.<camelCaseClassName>` (`Tabs` → `shared.tabs`). `shared` is
  always an object, handlers read it as `this.shared`, and only nested views
  whose `data()` read a changed shared key re-run, after the sharer renders
  and before its `afterUpdate()`, so a view that render removes does not run
  again (`puzzle check --fix` rewrites old declarations, D199). A layout's
  `share()` does not reach its routed page. Components named `Params`,
  `Props` or `Shared` draw a compiler warning. In TypeScript, type the
  argument with the new `DataInput<Props>` export. The DevTools Views
  inspector shows the `shared` values a view receives, beside its params and
  props.
- **BREAKING: the router outlet is `<Outlet/>`; a bare `<Slot/>` is an error
  (D134).** Each marker now has one role: `<Outlet/>` is where a layout or
  view receives its child route, `<Children/>` is where a component receives
  call-site content, and `<Slot name="…"/>` is a named slot. A `<Slot>` with no
  name stops the build with a positioned error that names both replacements
  and `npx puzzle check --fix`. `<Outlet/>` emits the same code as `<Children/>`,
  so the rename changes no runtime bytes, takes no attributes, and may carry a
  fallback body (`<Outlet><p>Loading</p></Outlet>`). In a component it
  compiles with a warning steering to `<Children/>`, since the router never
  fills one. `Outlet` joins the reserved tag names (a component file named
  `Outlet.pzl` is an error) and lowercase `<outlet>` steers to it. Hosts with
  their own composition rules (Sites) skip the check through
  `parser.Options.SkipSlotCheck`, as before.
- **BREAKING: the `formatters` config key is `functions` (D7, D174).** Register
  template functions with `new PuzzleApp({ functions: { … } })`, and the same
  key on `createTestApp()` and `mountView()`. A config that still sets
  `formatters` throws at construction, in `prerender()` and in the testing
  helpers, naming the new key and `puzzle check --fix`. A static build reads
  `app/functions.js|ts`; a leftover `app/formatters.js|ts` draws a warning
  naming the rename. The prerender summary's `hasFormatters` field is
  `hasFunctions`. A registration error says `function` where it said
  `formatter`:
  `[puzzle] function "money" must be a function (got undefined)`. Internal
  names (`ctx.formatters`, the `@magic-spells/puzzle/formatters/manifest`
  alias) are unchanged.
- **BREAKING: production builds hash their output names by default (D181).**
  `build.hashNames` no longer follows `build.splitting`: with the key unset,
  every production build emits `app-<hash>.js` and `styles-<hash>.css`
  (`app-<hash>.css` for CSS the entry imports), and `output: 'static'` emits
  `_puzzle/<slug>-<hash>.js` page modules. The shell and every prerendered page
  are rewritten to the new names, so a normal deploy needs no change, and a
  deploy can never leave a browser holding a stale `styles.css` or page module
  again. Output filenames change on upgrade: a host rule, cache header, CDN
  purge, service worker or deploy script that names `styles.css`, `app.js` or
  `_puzzle/<slug>.js` must follow the hashed names (or match `styles-*.css`,
  `_puzzle/*.js`). Set `build: { hashNames: false }` to restore the old fixed
  names. Development builds keep fixed names, and files copied from `public/`
  are never renamed. When hashing is on by default and `public/index.html`
  cannot follow a name (no `<script src>` loading `app.js`, or no tag
  referencing `styles.css`), that file keeps its fixed name and the build
  prints one warning for it instead of failing (a missing `public/index.html`
  falls back for both files). The same applies when another `public/` HTML
  page (a hand-written `404.html`, `embed.html`, `offline.html`) names `app.js`,
  `app.css` or `styles.css` by its fixed name: that file keeps the fixed name and
  the warning names the page, so no copied page ships a dead link. An app with no
  CSS at all is not warned about its empty `styles.css`. An explicit
  `hashNames: true` is strict: it still fails on a shell with no entry
  reference or a reference to an output that was not emitted (such as a stale
  `/app.css`), rewrites other public HTML pages to the hashed names, and hashes
  an unlinked stylesheet. Apps with `splitting: true` and no `hashNames` key
  used to hard-fail on a shell the build could not rewrite; they now warn and
  fall back like everyone else.
- **BREAKING: `puzzle check` requires TypeScript 7 (D165).** An app with an
  older `typescript` installed fails up front with `puzzle check needs
  TypeScript 7 or later, found <version>: npm install -D typescript@latest`.
  The pre-7 config variant (`baseUrl` + `node` resolution, pinned `module` and
  `allowSyntheticDefaultImports`) and the version-gated lib references are
  gone. `build` and `dev` are unaffected: they never type-check. Apps scaffolded
  with `--typescript` since 0.8.0 already install `^7`.
- **Removed types: `StoreOptions` and `PuzzleValue`.** Neither was used by any
  other declaration; inline the shape or use `any` if you imported them.
  `Store` and `Router` also lose their `[key: string]: any` index signature,
  so a misspelt member such as `router.pushh()` is now a type error in
  `lang="ts"` views and `puzzle check`.
- **BREAKING: `injectShell` / `injectStaticShell` (`/ssg`) take no `title`.**
  Pass the resolved `head` (`prerender()` returns it on every page); without
  one the shell's head is left as it is.
- **BREAKING: other frameworks' spellings are compile errors (D147).** A
  template that carries React, Vue or Svelte syntax used to build and then do
  nothing, or fail with a message about SVG namespaces. Each spelling now stops
  the build with a positioned error that names the Puzzle form: `className` →
  `class`, `htmlFor` → `for`, `v-if` / `v-else-if` / `v-else` / `v-show` →
  `{#if}`, `v-for` → `{#for}`, `v-model` → `value={ expr }` (or
  `checked={ expr }`), `v-html` and `{@html expr}` → `{ raw(expr) }`,
  `v-bind:x` and `:x` → `x={ expr }`, `v-on:click` and `on:click` →
  `@click={ handler }`, `class:name` → an `{#if}` inside `class="…"`. The
  plain names are checked on DOM elements, the `<puzzle-view>` root included;
  on a component they stay ordinary props. The colon forms are errors on
  every tag. A brace-valued `on…` attribute on a standard element
  (`<button onclick={ save }>`, `onClick={ save }`) is an error too and
  steers to `@click={ save }`; it used to write the expression's text into an
  inline handler attribute. A static `onclick="…"` string still compiles, and
  a custom element (a tag with a hyphen) keeps its own `on…` attributes. A
  host of `packages/puzzle-lang` that has no `@event` syntax turns the checks
  off with `parser.Options.SkipForeignSyntaxCheck`.
- **BREAKING: the `todos` starter is gone.** `puzzle init` now offers
  `default` and `static` (see CLI). `puzzle init --template todos` (or
  `-t todos`) prints `invalid --template "todos" (available: default, static)`,
  exits 1 and writes nothing. Pass `-t default` or `-t static` instead. The
  full todo app is still in the Puzzle repo as `examples/todos`, to read or
  copy from.

### Added

- **Forms: `@magic-spells/puzzle/forms` (D192).** An opt-in subpath with one
  export, `createForm(view, Model, { from, fields, key, serverErrors })`. It
  keeps a draft in view state that binds directly
  (`value={ form.values.title }`), shows the model's validation errors once a
  field is touched (a submit attempt touches every field), tracks
  `changed`/`dirty`/`valid`, and its `submit(event, fn)` focuses the first
  invalid control, ignores a second submit while one runs, and maps a thrown
  `PuzzleValidationError` or a 4xx body's `errors` back onto fields. A
  successful submit clears touched and takes the values it sent as the saved
  values, so a field edited during the save stays dirty. An error that maps to
  no field becomes `form.error` and reaches `onError` with the new phase
  `submit`. Apps that don't import it ship none of it. The blog example's
  comment form uses it.
- **The Field piece takes `form` and `name` (puzzle-pieces).**
  `<Field form={ form } name="title" label="Title"/>` reads the value and
  error from the form, writes through it and marks the field touched on blur.
  An explicit `error` prop still wins; without `form`, Field is unchanged.
- **New apps come with a test suite, and app tests can import `.pzl` (D194).**
  `puzzle init` now writes `tests/` with a starter test (`default`: a
  component test that clicks the counter; `static`: a test that mounts the
  home page and clicks its counter; `.test.ts` under `--typescript`), a
  `vitest.config.js`, a `"test": "vitest run"` script and `vitest` + `jsdom`
  dev dependencies, so `npm test` passes on a fresh app. The config uses the
  new `@magic-spells/puzzle/vitest` subpath: `puzzle()` is a Vite plugin that
  compiles each `.pzl` a test imports with the installed CLI and resolves
  `@/` like the build. Before, an app's own Vitest could not import a `.pzl`
  file at all, so `/testing`'s `mountView` had nothing to mount. Existing
  apps can opt in by adding the same `vitest.config.js`:
  `plugins: [puzzle()]`, `test: { environment: 'jsdom' }`. The CLI command
  behind it, `puzzle compile <file.pzl>`, is hidden and not a stable surface.
- **Paginated server queries, invalidation and write status (D193).** With
  the `/adapter` capability, `findMany('post', { query: { page: 2 } })` reads
  one server query: the query goes to `loadMany` (the REST shorthand puts it in
  the URL), each query is its own cached entry kept in server order, and a
  tracked read fetches it once through the auto-fetch settle loop. An authored
  `loadMany` may return `{ records, meta }`; the array `findMany` returns
  carries `meta` (non-enumerable, frozen), so `posts.meta.nextPage` or a
  `nextCursor` drives the next page. `filter` stays local and can narrow a
  page. `store.invalidate('post')`, `invalidate('post', id)` and
  `invalidate('post', { query })` mark data stale and notify; nothing fetches
  until a view reads it again, and that view keeps its rows on screen until the
  refetch commits. `store.syncStatus(record)` returns
  `{ pending: 'save' | 'delete' | null, error }` reactively, and the promise
  from `save()`/`delete()` carries `pending` and `error`. The `--fixtures`
  mock paginates a collection GET carrying `page`, `limit` or `after`.
  Adapter apps grow about 1.4–1.5 KB gzip; apps without the adapter are
  unchanged. `examples/paginated-posts` shows all three. Behavior change: a
  `query` key passed to `findMany` used to be ignored silently; without the
  adapter it now warns in development, and with it the read is a server query.
- **Named routes (D196).** `link()`, `router.url()`, `router.push()`,
  `router.replace()`, `router.prefetch()` and a guard's redirect take
  `{ name, params, query?, hash? }` wherever they took a path, so
  `link({ name: 'album', params: { id: album.id } })` keeps working when the
  route's path moves. Path strings work exactly as before.
  Nested and index routes resolve by their full path, params are URI-encoded,
  and `{ locale }` composes as it does with a path. An unknown name or a missing
  param throws a `[puzzle]` error that names the route, and two routes with one
  name throw at startup in development. Static pages resolve names too: a page
  that renders a named link carries the route-name table in a small JSON
  island. Behavior change: a guard that returns any other object (a session
  record, say) is read as a named target and fails the navigation, so return
  `true` or nothing to allow.
- **Static pages link their own CSS.** In `output: 'static'`, a view, layout
  or component script that does `import './page.css'` now gets that CSS on its
  own page only: each page links `_puzzle/<slug>.css` (`<slug>-<hash>.css`
  when its module is hashed) after the global stylesheet, in `puzzle build`
  and `puzzle dev`. Before, esbuild wrote the file and no page linked it. CSS
  behind a dynamic `import()` loads with the importing page's sheet. The
  compiler's unused `dist/app.css` is no longer shipped unless a `public/`
  page links it, and a CSS import no page graph reaches (one in `app.js`) is
  named in a warning.
- **Production builds minify `<style>` blocks.** The collected component
  styles were appended to the stylesheet verbatim, comments included; they now
  go through esbuild's CSS minifier, which keeps vendor-prefixed duplicates
  such as `-webkit-backdrop-filter`. Development output stays readable.
- **`env` in `puzzle.config.js`, read as `import.meta.env.KEY` (D190).** A flat
  object of strings, numbers and booleans:
  `env: { API_URL: process.env.API_URL ?? 'http://localhost:3000' }`. Each
  entry is written into every bundle at build time (`build`, `dev`, and the
  hybrid and static prerender), so `fetch(import.meta.env.API_URL + '/users')`
  works in every output mode. `import.meta.env` is always an object, so a key
  the config does not declare reads `undefined` instead of throwing. The
  values ship in the public bundle; secrets do not belong in them.
  `puzzle-env.d.ts` declares `ImportMetaEnv` for an app to augment with its
  own keys. A key that is not a JavaScript identifier, or a value of another
  type (an unset `process.env` variable included), is a one-line config error.
  `puzzle dev` reads the config once; restart it after an edit.
- **`dev.proxy` takes Vite's `{ target, changeOrigin }` form (D201).** A
  hosted API behind a platform router, CDN or virtual host picks the site by
  the `Host` header, and the proxy sends the browser's (`localhost:<port>`), so
  it answered with an error page (404, 403 or 421) or the wrong site. Write
  `'/api': { target: 'https://api.example.com', changeOrigin: true }` and
  `puzzle dev` sends the target's host instead, for requests and WebSocket
  upgrades alike. As in Vite, `Origin` is left alone, so a backend that
  compares `Origin` with `Host` (Django's CSRF check, Rails, Go WebSocket
  servers) rejects POSTs and WebSocket connects unless it is set to accept
  the dev origin (Rails has no allowlist, so there only turning its origin
  check off helps). The string form is unchanged and keeps the browser's `Host` (in Vite
  it implies `changeOrigin: true`). Only `target` and `changeOrigin` are
  read: Vite's `rewrite` and other options are ignored, and a path in the
  target URL is dropped.
- **Lazy routes prefetch before the click (D195).** When a link points at a
  route whose view or layout is `lazy()`, its code starts loading as soon as
  the pointer rests on the link for 60 ms, a finger touches it, or keyboard
  focus reaches it, so the click usually finds it loaded. Only code loads: no
  guard, constructor or `data()` runs. It is on by default; set
  `prefetch: false` in the `PuzzleApp` config to turn it off app-wide, or use
  `data-prefetch` on one link: `"off"` never, `"visible"` also when the link
  scrolls into view, and a bare `data-prefetch` (or `"intent"`) to prefetch a
  route that has a `guard`, which the default skips. Nothing prefetches under
  Save-Data or on a 2g connection. `router.prefetch(path)` (or a named target)
  warms a route from code and resolves `true` once it is loaded. Apps without
  `lazy()` grow by about 60 B gzip; apps with it by about 0.75 KB.
- **`puzzle add deploy <host>` writes a tested host config (D198).** One
  file per host, from the templates in `deploy/`: `vercel` (`vercel.json`),
  `netlify` (`netlify.toml`), `cloudflare` (`app/public/_headers`), `nginx`
  (a `nginx.conf` server block) and `apache` (`app/public/.htaccess`). Each one
  sends client routes to the shell after real files (SPA and `hybrid`) or
  serves `404.html` with a 404 status and never the shell (`static`), and
  caches the hashed `app-`, `styles-`, `chunks/` and `locales/` files for a
  year while HTML revalidates. The template follows the config's `output`, or
  `--static` / `--hybrid`. An existing file is refused unless `--force`, and
  running it again changes nothing. `puzzle add deploy` with no host lists them;
  [`deploy/README.md`](deploy/README.md) explains each file, plus the
  `NODE_VERSION` that Cloudflare Pages needs.
- **`PuzzleView<Props>` types a component's props.**
  `class TodoItem extends PuzzleView<TodoItemProps>` types `this.props`,
  `data()`'s `props` and `afterUpdate`'s `prev.props`, and `mountView` /
  `setProps` in `/testing` take the same `Props`. Plain `extends PuzzleView`
  stays `any`. The TypeScript scaffolds, the `puzzle generate` stubs that take
  props and `examples/typed-todos` name the interface and no longer cast
  `this.props`. `PuzzleViewConstructor` is the type for any view class; a
  `typeof PuzzleView` annotation rejects a typed one. The `.pzl` module shim
  types an import as `typeof PuzzleView<any>`.
- **`examples/auth`, a reference app for sign-in, token refresh, a guarded
  route and logout.** A pattern to copy, not an auth library: one plain
  `app/auth.js` module holds the tokens, `beforeRequest` (D91) adds the bearer,
  a route `guard` (D87) refreshes an expiring token before a protected page
  loads, a timer refreshes ahead of expiry, the `errorView` (D145) renews and
  retries after a 401, and signing out revokes the refresh token and clears the
  user's records. The sign-in form uses `/forms` (D192) and every route is
  named (D196). It runs with `puzzle dev --fixtures` against a mock backend
  that checks the token. `tests/auth-example.test.js` runs the same flow.
- **A fixtures mock `handler` receives the request's `headers`.** The header
  set after `beforeRequest` ran, as a plain object with lower-case names, so a
  mock can answer 401 for a missing or expired token the way a real API does.
- **ESLint lints a `.pzl` file's `<style>` body as CSS, opt-in through
  `@eslint/css` (eslint-plugin-puzzle).** The processor now also hands the
  `<style>` body, plain or `scoped`, to ESLint as `*.pzl/*_styles.css`. With
  `@eslint/css` configured for `**/*.css`, its reports and autofixes land on
  the `.pzl` file's own lines; without it nothing changes. The README's CSS
  section has the setup: once CSS is linted, `js.configs.recommended` needs
  `files: ['**/*.js']`, or the JS rules crash on the CSS. A `<style>` block is
  plain CSS, so `css/no-invalid-at-rules` reports Tailwind's `@apply` and
  `@theme` there.

### Changed

- **Two-way binding reaches deeper paths (D147).** `value={ a.b.c }` (any
  number of plain `.name` steps) now binds both ways, as `a.b` already did; it
  writes `c` on the object `a.b` names. Paths with `[k]` or `?.` still don't
  bind. A handler-less `value=` on a deeper path that was meant for display
  only now writes back: write it as `value={ a.b.c ?? '' }` to keep it one-way.
- **Router focus keeps a view's own choice (D93).** After a client-side
  navigation the router used to focus the new view's root after `mounted()`
  ran, taking focus away from an input the view had just focused. Now focus
  already inside the new view stays put, an `autofocus` element is focused
  (browsers honour the attribute on first load only), and otherwise the root
  is focused as before (also when the `autofocus` element cannot take focus,
  such as a button in a closed `<dialog>`). A `mounted()` hook that only
  focused an `autofocus` input can be deleted.
- **A component reads its props without a `data()` (D173 V15).** The base
  `PuzzleView.data()` returns its props, so adding a `<script>` with no
  `data()` keeps `{ title }` reading the `title` prop.
- **Back then Forward during a slow load keeps URL and view together.** Pressing
  Back while the popped entry was still loading, then Forward, used to leave the
  URL on one page and the view tree on another. The router now recovers the
  in-flight pop, and a scroll position is saved only for an entry that was on
  screen.
- **`app.idle()` and `Router.navigating()` settle after a navigation that fails
  at its start.** A `replace()`, pop or first navigation whose start threw
  synchronously left the in-flight slot pointing at the wrong navigation, so
  `idle()` never resolved. The slot now latches a pending sentinel until the
  navigation pairs with its own promise (D182).
- **`.pzl` errors show the source line.** A template, codegen, `<style>`
  section, `{#svg}` asset or usage-check error used to print an empty code
  frame with the caret in column 0. The frame now shows the line, with the
  caret under the reported column, in `build`, `dev` and the browser overlay.
- **The `|` error names Sites.** In a template expression a `|` now fails
  with "`| name` pipes are Sites theme syntax — in a Puzzle app write
  `name(value)`". The 0.9.1 language module introduced the text; this is the
  first npm compiler to print it.
- **A warning when imported CSS is built but no page links it.** CSS imported
  from JavaScript is bundled to `app.css` (`app-<hash>.css` in production).
  When no page under `public/` references `app.css`, those rules never load;
  `puzzle build` (every output mode) and `puzzle dev` now say so, name the
  emitted file, and print the `<link href="/app.css" rel="stylesheet">` line to
  add to `app/public/index.html`. `dev` prints it once per session. In static
  output, `build` and `dev` instead name each CSS file that only `app.js`
  imports, and say to import it from a layout or view. It is a warning, so it
  also prints under `-q`.
- **`puzzle check`'s documentation matches what it checks.** The README and
  `puzzle check --help` claimed a misspelled data field such as
  `{ user.nmae }` is a type error. It is not: values from `data()` are
  untyped. `puzzle check` type-checks `lang="ts"` scripts, template event
  handlers (a handler that does not exist, the wrong number of arguments, or
  an argument of a known type that does not fit) and standard-function calls.
- **`puzzle check` no longer reports correct templates that read `data()`
  (D165).** It typed template reads against the view class's declared
  members, but a template reads what `data()` returns, so it reported a
  `private` field mirrored in `data()`, a nullable field `data()` normalises,
  a data key named like a view member (`events`, `props`, `route`), a dotted
  read of a `data()`-only key under `noPropertyAccessFromIndexSignature`, and
  a loop over `Object.values()` or `Object.entries()` of untyped data.
  Template data is now untyped, so a mistake made through a typed class field
  (a misspelt member of a declared field, or a declared field passed as the
  wrong argument) is no longer reported either. Handler names, `lang="ts"`
  handler calls, standard-function calls, and members of literals, function
  results and `Object.keys()` results are still checked.
- **The documented `<Component is={ cards[embed.type] }>` passes
  `puzzle check` under `strict`.** The check typed the script's `cards` map
  and indexed it with untyped data, which `noImplicitAny` rejects ("Element
  implicitly has an 'any' type"). A selector is now checked like other
  template data; a typed sub-expression inside it still is.
- **`puzzle add tailwind` writes only `@import "tailwindcss";`.** The three
  `@source` lines it used to add after it (which 0.9's `puzzle init`
  stylesheets also had, and 0.10's do not) made Tailwind also read files under
  `app/` that the project's `.gitignore` excludes. Nothing else changes:
  Tailwind already scans the app root.
- **The selected DevTools row has no left-edge bar (puzzle-devtools).** In the
  Views, Subscriptions and Store panels the selected row is marked by its tint
  and an accent, semibold name (in the Store table, the record's primary-key
  cell). The re-render pulse now ends on the row's own background, so a
  selected row shows none.
- **Buttons are quiet: no brand fill (puzzle-pieces).** A screen with many
  buttons no longer reads as a wall of indigo. `button` `primary` is solid ink
  with the page colour as its text
  (`bg-ink text-page not-disabled:hover:bg-ink/85`): near-black on light,
  white on dark. `secondary` is an ink tint
  (`bg-ink/6 text-ink not-disabled:hover:bg-ink/10`), a small visible step off
  any ground in every style, where `bg-surface-sunken` nearly vanished in dark.
  `outline` is transparent with a `border-border-strong` hairline and the same
  tint on hover, and `ghost` hovers on that tint too. `destructive` and the
  variant names are unchanged. The same recipes now paint `split-button`,
  `button-group`, `copy-button`, the `alert-dialog` and `popconfirm` confirm
  buttons, the `dropdown-menu` button trigger and the `pagination` current
  page. Brand stays on focus rings, selection, links and active indicators.
  `contrast.test` holds the new pairs in all 16 cells.
  In the `mixed` style, a button placed on the dark frame now paints dark on
  dark; use a frame-specific look there.
- **The `select` trigger is 36px, the height of every other field and of a
  `md` button (puzzle-pieces).** It was 38px, so it sat 2px taller than a
  button beside it.
- **A disabled button shows its `title` tooltip and a not-allowed cursor
  (puzzle-pieces).** The button family (`button`, `button-group`,
  `split-button`'s action, `copy-button`, the `alert-dialog` and `popconfirm`
  buttons, `pagination`'s prev/next, `toggle`, `toggle-group`, `toolbar`'s
  buttons) drops `disabled:pointer-events-none` for
  `disabled:cursor-not-allowed`, so a hint no longer needs a wrapping
  `<span title>`. Every hover is written `not-disabled:hover:…`, so a disabled
  button stays flat; it still fires no click.
- **`calendar` drops `@monthChange` and gains an optional `month` prop
  (puzzle-pieces).** `@monthChange` missed same-month year jumps and nothing
  called it, so it is gone. `month` (an ISO date) picks the shown month without
  painting a selection disc; without it `value` anchors the grid as before.
- **`date-range-picker` two-month view and phone layout fixes
  (puzzle-pieces).** With `months={ 2 }` the grids show the start month and the
  month after it, instead of the same month twice or a jump back to today when
  a new range starts. The shown months stay put while the panel is open, so
  picking a day in the right grid no longer moves both grids or drops focus;
  each open lands on the start month. Under `sm` the presets rail stacks above
  the grids, so the panel fits a 375px screen.
- **Piece callbacks pass one value (puzzle-pieces).** A component callback
  forwards only the first value the child passes, so the pieces now pass only
  that value and their headers show one. The DOM event is gone (`hamburger`'s
  `@change` included), as are `calendar`'s and `date-picker`'s `Date`, and
  `slider`'s range callback is `({ valueMin, valueMax })` with no `thumb`. Only
  a parent that passed a callback as a prop (`change={ fn }`) or mounted a
  piece from JavaScript sees the difference. `rich-text`'s and
  `rich-text-editor`'s `resolveImage(ref, node)` keeps both.
- **`sheet`, `bottom-sheet`, `dialog`, `alert-dialog` and `command` overlays
  use `--color-scrim` (puzzle-pieces).** In light mode the scrim is the
  palette's slate at 0.4 instead of black at 0.5, so it reads lighter and
  tinted.
- **Every piece writes state with `setState()` (puzzle-pieces).** The pieces
  moved off `setData()` (D191) and dropped the `refresh()` calls D23 made
  redundant. State that feeds a render now lives in state keys rather than
  instance fields (Hamburger, Tree, Sidebar, VirtualList, Select); the
  `refresh()` calls left are deliberate and commented. A piece copied before
  0.10 still calls `setData()` and throws on 0.10 until it is re-added.
- **`panel-stack` hands `@push`, `@pop` and `@reset` the event
  (puzzle-pieces).** They received the event's `detail`. Read
  `event.detail.toHandle` where you read `detail.toHandle`;
  `event.preventDefault()` in `@push` now cancels the push.
- **`KanbanCard` is content only (puzzle-pieces).** `Kanban` owns the card
  surface. The `variant`, `grabbed`, `disabled` and `class` props and the
  `@pointerdown` / `@keydown` callbacks are gone.
- **`tooltip` shows on keyboard focus, not on a click (puzzle-pieces).** A
  clicked trigger no longer pins the hint, and Escape hides a hint that hover
  opened.
- **`rich-text-editor` links no longer open in a new tab (puzzle-pieces).**
  The editor added `target="_blank"` to every link in the text; it adds no
  `target` now.
- **`sidebar` drops the brand stripe beside the active submenu row
  (puzzle-pieces).** The row keeps its tint and weight.
- **`carousel` with one slide shows no dots and no arrows (puzzle-pieces).**
  While autoplay rotates, its live region stays quiet.
- **Pieces use two new theme tokens (puzzle-pieces).** `--shadow-kbd` (the
  keycap seam in `kbd` and the menu `Shortcut`s) and `--text-code` (13px code
  text in `code`, `markdown`, `markdown-editor`, `rich-text` and
  `rich-text-editor`) are new in `pieces.css`. A theme copied before 0.10 lacks
  them, and those pieces lose that styling with no error.

Re-add a piece with `puzzle add piece <name> --force` to pick up these
changes. If you copied the theme, refresh it first with
`puzzle add theme default` (plus each palette you copied; add `--force` if
you edited the files).

### Fixed

- **A failed `app.mount()` or `i18n.setLocale()` that nothing awaits is
  reported again.** A bare `app.mount()`, as every scaffolded `app.js` has,
  failed with a blank page and an empty console (since 0.7.0), and a failed
  in-place locale switch that nothing awaited, such as a language button's,
  reported nothing (since 0.9.0). Both now reach the console as an unhandled
  rejection. A failed `record.save()` or `.delete()` that nothing awaits is
  now reported the same way.
- **A save whose response body breaks off fails (`/adapter`).** When the
  connection dropped after a 2xx status line, the body read failed quietly and
  the record was marked synced, as if the server had sent no body. The save now
  rejects and the record stays unsynced, so a retry sends it again. A 4xx or
  5xx keeps its `PuzzleAdapterError` status.
- **A first page load whose `data()` fails shows the app's `errorView`.** On a
  cold load, refresh or deep link whose routed `data()` threw or rejected, the
  router stayed put on a page that was not there yet, so `#app` stayed empty
  and only `onError` heard about it (since 0.6.0). The failed route now
  commits with the `errorView` in its place, and `retry` loads it again. An
  app needs an `errorView` for this; without one the page stays blank. The
  route counts as committed: `router.current` names it and its title is
  applied. A navigation started before anything has committed, such as a
  `push()` during a slow first load, lands on the error view the same way and
  resolves `ok`. A hybrid prerendered page whose `data()` fails at takeover
  keeps its prerendered content.
- **Back after a bare `#anchor` link returns to the reading position in
  Safari, Firefox and every iOS browser.** WebKit and Firefox jump to the
  anchor before they fire `popstate`, so the router saved the anchor's
  position for the entry the reader left, and Back landed on the anchor again.
  The router now saves the position from the last `scroll` event.
- **A link clicked while Back is still loading puts the URL back when it does
  not land.** Back moves the address bar at once, so when that link was
  blocked by a guard, failed to load or redirected to the page on screen, the
  address bar stayed on the page Back was loading while the view stayed put.
- **A range input keeps its `value` when `value` comes before `min`, `max` or
  `step`.** Attributes are written in authored order, and the browser clamps a
  range to the bounds it has at that moment, so the value was clamped at mount
  (to 0–100 by default) and when an update raised `value` and `max` together.
  The value is now applied again once every attribute is in.
- **A number input whose `@input` stores a number keeps what you type.** With
  a handler that stores `Number(event.target.value)`, typing `10.05` stored
  `105`: at `10.0` the field was rewritten to `10` under the caret. A field
  whose number already equals the bound value is now left alone.
- **A static `prerender: false` page shows its route's title.** In
  `output: 'static'` it kept the shell's `<title>` in the browser tab; it now
  takes the route's `meta.title`, as the SPA router does.
- **A static `prerender: false` page plays its view's enter animation.** In
  `output: 'static'` such a page paints into an empty target, but only its
  nested components animated in; the routed view skipped its enter. The view
  now plays in and the layout does not, as on an SPA's first navigation.
- **`output: 'static'` warns about an ignored `storage` even when the config
  guards `window`.** The build reads the config in Node, where
  `typeof window !== 'undefined' ? window.localStorage : undefined` is
  `undefined`, so that spelling never drew the warning. It now prints whenever
  the config has a `storage` key.
- **`output: 'static'` pages no longer ship the router.** A static page never
  runs the router, but its code came along with the path helpers every static
  page imports (since 0.9.0). The shared page code is about 7 KB gzip smaller.
- **Static `puzzle dev` serves `/app.css` when a public page links it.**
  `puzzle build` and `puzzle preview` shipped the compiled `app.css` for such
  a page, but the dev server answered 404. Dev now writes it too; your own
  `public/app.css` still takes its place, as in the build.
- **A static build run from a symlinked path loads its pages' scripts.** With
  `output: 'static'`, `puzzle build` run from a symlink with more path parts
  than its target wrote page script URLs that pointed into `.puzzle/tmp/`, so
  no page loaded its JavaScript.
- **An app that uses `{#svg}` gets the same hashed file names wherever it is
  built.** The svg file's full path on the build machine went into the hash
  of each hashed file that held the icon: a lazy chunk under
  `build.splitting` (since 0.6.0), the entry file (hashed since 0.9.0), and
  in `output: 'static'` a page module or a shared chunk. The same commit
  built in two folders, such as a laptop and CI, gave the same bytes
  different names.
- **A skipped route prints once in static and hybrid builds.** Each skip
  printed its `[puzzle] skipped …` warning and then a short
  `! skipped /path (reason)` line. Now only the warning prints, and a route
  whose `staticPaths` lists no pages gets one too.
- **A text node made only of non-breaking spaces keeps them.** A node holding
  only U+00A0, or another non-ASCII space such as U+3000, compiled to a plain
  space, so the line could break there; with a line break beside it, it was
  dropped. Template whitespace is ASCII space, tab, CR and LF only.
- **A dev reload keeps what `data()` derives from view state.** `puzzle dev`
  restores each view's state across a reload, but `data()` did not run again,
  so a derived value stayed stale (the todos example showed the restored
  filter tab over the whole list). It now runs once the state is back.
  Development only.
- **A view that reads a navigation result can be tested with `mountView`
  (`/testing`).** The default router's `push()` and `replace()` resolved
  `undefined` (since 0.9.0), so a handler that read
  `(await this.ctx.router.push(path)).ok` threw; with no routes, they now
  resolve `{ ok: true, route }` for the current path and
  `{ ok: false, reason: 'not-found' }` for any other, and `prefetch()`
  resolves `false`. To test a navigation that lands, pass a `router` or use
  `createTestApp`.
- **`puzzle check` reports a handler a JavaScript view never declared.**
  Without a strict `tsconfig.json`, as in the default JavaScript scaffold,
  `@click={ save }` on a view with no `events` field passed the check and
  threw on the first click.
- **`puzzle check` finds a TypeScript hoisted to a workspace root, and
  `puzzle doctor` a Tailwind CLI in a parent folder.** Both looked only in the
  app's own `node_modules`, so in an npm or Yarn 1 workspace, which hoists
  packages to its root, `check` said TypeScript was missing and `doctor`
  reported no local Tailwind install. Both now look in each parent folder's
  `node_modules` too.
- **`puzzle check` no longer fails on an editor lock file.** Emacs keeps a
  `.#Home.pzl` link beside a file it is editing, and `puzzle check` stopped
  with `no such file or directory` trying to read it. The type check now reads
  the same files as the upgrade pass, which skips dotted files and folders,
  `node_modules` and the public folder.
- **Pieces fixes (puzzle-pieces).** Re-add a piece to pick up its fix.
  - `multi-select`: a pick no longer blurs the input.
  - `multi-select` and `tags-input`: chip remove buttons are tab stops.
  - `tags-input` pastes at the caret.
  - `date-picker` and `date-range-picker` close when Tab leaves them.
  - `select`: a preselected value no longer shows in placeholder grey.
  - `toast`: a toast that arrives while you hover starts paused.
  - `time-picker`: one Escape fires `@hide` once.
  - `slider` and `fader`: a press with a little vertical movement no longer
    drops.
  - `rich-text-editor` and `markdown-editor`: undo after a new `value` no
    longer brings the old document back, and Link at a bare caret inserts
    linked text.
  - `copy-button` with a label announces "Copied" once, not twice.
  - `number-field` steps without float noise (`0.1 + 0.2`).
  - `progress` shows no "0%" when indeterminate.
  - `meter` without `valueText` no longer warns about an undefined value in
    development.
  - `emoji-picker`: the search box has its height, border, padding and focus
    ring.
  - `emoji-picker` and `emoji-picker-simple` build their grid only while
    open, so a page with a picker on every row does not pay for every grid.
  - `badge` `outline` is the same height as the other variants.
  - `aspect-ratio` keeps its ratio under a max width or in a grid track.
  - `progress-ring`, `rating` and `sparkline` take a text colour from `class`.
  - `line-chart` and `area-chart` drop the label gutter when `showGrid` is
    off.
  - Submenu rows in `dropdown-menu` and `menubar` show their chevron.
  - `avatar` initials pass AA contrast.
  - The `split-button` and `dropdown-menu` examples wired a row's `@press`
    and the menu's `@select`, so one pick ran its action twice. Keep
    `@select` only.
- **The Store panel's History stays readable (puzzle-devtools).** After the
  first update, every later update quoted the earlier rows' values again and
  lost their times.
- **DevTools says why a static page shows no app (puzzle-devtools).** Pages
  built with `output: 'static'` never load the DevTools bridge, so the panels
  find no app even under `puzzle dev`. The "No Puzzle app detected" state now
  says so, where it only told you to run `puzzle dev`.
- **The DevTools panels stay connected on a quiet tab (puzzle-devtools).**
  Chrome restarts the extension's worker often, and the page relay gave up
  after 20 reconnects with no message between them, so after about ten minutes
  on an idle tab the panels stopped updating. It now reconnects every time.
- **The DevTools Views tree shows keyboard focus (puzzle-devtools).** The tree
  takes focus so the arrow keys can move the selection, but it drew no focus
  indicator. It now shows a focus ring when the keyboard reaches it; a click
  shows none.
- **`eslint --fix` no longer deletes a `.pzl` file's template
  (eslint-plugin-puzzle).** Whitespace and formatting rules (core
  `no-multiple-empty-lines`, `@stylistic`, `neostandard`,
  `@antfu/eslint-config`, `eslint-plugin-prettier`) saw the template, the
  `<script>` tags and the `<style>` section as blank lines and trailing
  spaces, and `--fix` removed them. A fix now never reaches outside the
  `<script>` body, and `recommended` and `typescript` no longer turn off
  `eol-last`, `no-trailing-spaces` and `unicode-bom`. Format `.pzl` files
  with `@magic-spells/prettier-plugin-puzzle` as its own step, and keep
  `eslint-plugin-prettier` off the `.pzl` blocks (the plugin README has the
  config line).

- **Pieces added to a new app are readable.** After `puzzle init`,
  `puzzle add piece` and the printed `@import './pieces.css';` step, the
  default starter's fixed `--color-surface` replaced the pieces' light/dark
  pair. With the OS in dark mode, typed text was white on a near-white input.
  The default starter is now dark only and sets `data-theme="dark"` on
  `<html>`, which holds pieces to their dark style. It no longer declares
  `--color-surface`. An app scaffolded earlier keeps its own files: delete
  `--color-surface` from `app/styles/styles.css` to fix it. Only add
  `data-theme="dark"` if the app also drops its light classes.

### CLI

The CLI now answers to the flags people type from npm, gh, vite and cargo
habit. Nothing existing breaks: renamed spellings stay accepted.

- **`puzzle version`** prints exactly what `--version` and `-v` print
  (`puzzle version <v>`).
- **Overwrite is `--force` / `-f` everywhere.** `add` gains it; `--overwrite`
  still works as a hidden compatibility alias (silent in 0.10.x, to be
  deprecated in a later release). `generate --force` gains `-f`.
- **Short flags:** `-p` for `--port` (`dev`, `preview`), `-t` for `--template`
  (`init`), `-m` for `--mode` (`build`), and `-o` for the new `dev --open`,
  which opens the browser once the server is ready.
- **`init` takes a path:** `puzzle init ../apps/my-app` creates `my-app` inside
  `../apps`, like create-vite. Usage reads `init [app-name]`. `--dir` still
  works as a hidden compatibility alias (to be deprecated later); given both,
  the path resolves against `--dir`.
- **`puzzle create` is `puzzle init`:** the same command under the name most
  JavaScript tools use, with the same flags, prompts and output.
- **The default starter is dark only and links to the docs.** Its home page
  ends with four boxes that link to the Puzzle docs, the tutorial, the Puzzle
  site and the Puzzle Pieces site, each opening in a new tab. Its muted text
  and hover colours are tuned for the dark page.
- **`puzzle init --template static`** writes a static site
  (`output: 'static'`): a header with Home and About that marks the current
  page, an About page, a 404 page, and a small counter that shows a static
  page still runs components. Its home page ends with the same four boxes.
  `--typescript` works with it. Its printed next steps add `npm run build`
  and `npm run preview`. The template prompt now shows one line about each
  starter.
- **Both starters have a `preview` script** (`npm run preview` runs
  `puzzle preview`). Their READMEs show `npm run build` and
  `npm run preview`, and write every other command as `npx puzzle …`.
- **The starters are also published as template repos.**
  `npm run starter-repos` generates four from the CLI's own starters:
  `magic-spells/puzzle-starter`, `puzzle-starter-ts`, `puzzle-starter-static`
  and `puzzle-starter-static-ts`. Each is `puzzle init` output plus the MIT
  licence; `npx puzzle add deploy <host>` writes a host config.
- **`-y` / `--yes`** on `init`, `add` and `upgrade` (and `upgrade skills`)
  takes every prompt's default without asking.
- **`puzzle upgrade` upgrades the global CLI and this project.** Before it
  changes anything, it prints one row for each, with the installed and latest
  versions:

  ```
    the global CLI  0.9.0 → 0.10.0  (npm)
    this project    0.9.0 → 0.10.0  /Users/you/my-app (npm)
  ```

  The global CLI row shows only when one is installed: `puzzle upgrade` never
  installs one. "This project" is the nearest `package.json` at or above the
  current folder, no higher than your home folder, when it lists
  `@magic-spells/puzzle` in `dependencies` or `devDependencies`. A nearer
  `package.json` that does not list it, or does not parse, means no project.
  In a terminal it asks about each one that is behind
  (`Upgrade the global CLI?`, `Upgrade this project in /Users/you/my-app?`),
  and it asks everything before it installs anything. `--yes` upgrades every
  one that is behind without asking, and `--check` only prints the rows.
  - The project upgrade runs in the folder whose `package.json` lists Puzzle,
    with the package manager of the first lockfile at or above it, so
    `package.json` and the lockfile both move. In a workspace that folder is
    the member, and the lockfile is the root's.
  - When the project crosses a release that may break code (a new minor
    before 1.0, a new major after it), the question adds
    `0.9.0 → 0.10.0 may have breaking changes`. After the upgrade, one line
    points at "Upgrading across versions" in the installed `CHANGELOG.md` and
    at `npx puzzle check --fix`.
  - Each upgrade is confirmed by reading the installed version back from disk:
    `✓ upgraded the global CLI 0.9.0 → 0.10.0` and
    `✓ upgraded this project 0.9.0 → 0.10.0`. If one fails, the other still
    runs, and the command exits non-zero naming the one that failed.
  - When the running CLI is a copy it cannot upgrade (a workspace root's, a
    nested copy, an `npx` cache, a source build, or an install it does not
    recognise), it still explains how to upgrade that copy, then offers the
    global CLI and, unless the copy is a workspace root's or a nested one,
    this project.

  For scripts: without a terminal and without `--yes`, only the install the
  command runs from is upgraded. The other prints as the exact command to
  run, such as
  `! To upgrade this project, run npm install @magic-spells/puzzle@0.10.0 in /Users/you/my-app`.
  So a run inside a project now mentions the project, even from the global
  CLI, and still exits 0. An install it does not recognise is now a `!` line
  with exit 0, where it was an error. `--check` prints the rows where it
  printed `✨ puzzle <latest> available (current <v>)`. A project's result
  line is `✓ upgraded this project <old> → <new>`, where it was
  `✓ upgraded @magic-spells/puzzle <old> → <new> in <dir>`.
- **`--host`** on `dev` and `preview`: a bare `--host` listens on every
  interface and the banner adds a `Network:` URL per LAN address. `--host <ip>`
  (an IP literal or `localhost` right after the flag) or `--host=<addr>` binds
  that address; hostnames need `--host=<name>`. The default is still localhost
  only.
- **`--json`** on `info` and `doctor` prints the same facts as one JSON object
  with stable keys (listed in each command's `--help`). `doctor --json` exits
  non-zero on a failed check, like the table form.
- **`build -q` / `--quiet`** skips the build summary, the `--static`/`--hybrid`
  page report and the update notice. Warnings and errors still print.
- **`--no-color`** on every command, the same switch as `NO_COLOR=1`.
- **`generate --dir`** names the app root the way `add --dir` does.
- `check --js`, a hidden flag that only ever errored as not implemented, is
  gone.
- **`puzzle check --fix` (D199)** rewrites the four 0.10 renames in `app/`
  and `tests/`: `this.setData(` → `this.setState(`, positional
  `data(params, props)` → `data({ params, props })` (`share()` too), a bare
  `<Slot/>` → `<Outlet/>` in layouts and views or `<Children/>` elsewhere, and
  the `formatters` config key (plus `app/formatters.js`) → `functions`. Bare
  `puzzle check` is the dry run: it prints each site as `file:line:col  old →
  new` and exits non-zero before type-checking, so CI fails on an
  un-upgraded app with the command that fixes it. The pass uses the parser and
  script tokenizer, not text search, so comments, strings and `{#raw}` are
  left alone, and a second run finds nothing. A site it cannot rewrite
  safely, such as a `data()` parameter list with a rest parameter or a
  comment in it, is listed for you to finish by hand.
- **The CLI stops when the project's Puzzle is across a breaking release
  (D202).** The CLI and the project's installed `@magic-spells/puzzle` must be
  on the same side of one (a new minor before 1.0, a new major after it).
  `puzzle build` and `puzzle dev` stop on a mismatch, as they already did when
  nothing is installed. `puzzle check` (with or without `--fix`), every
  `puzzle generate` kind and `puzzle add piece` stop on a mismatch only, so
  they still run before `npm install`. The message names both versions:

  ```
  This project has Puzzle 0.9.0 installed, and this CLI is 0.10.0.
    Use the project's own CLI:  npm run dev, npm run build, or npx puzzle <command>
    Or upgrade the project:     puzzle upgrade
  ```

  A CLI older than the project ends with the other way out:

  ```
  This project has Puzzle 0.11.0 installed, and this CLI is 0.10.0.
    Use the project's own CLI:  npm run dev, npm run build, or npx puzzle <command>
    Or upgrade this CLI:        puzzle upgrade
  ```

  `puzzle doctor` shows the installed version in its runtime package row and
  fails that row with the same message. The CLI's own hints now say
  `npx puzzle check --fix`. Only a 0.10 or later CLI can stop: an older global
  CLI still builds against the wrong runtime without a word, so upgrade the
  global CLI or use the project's own (`npm run …`, `npx puzzle …`).
- **`puzzle add piece` and `add theme` no longer fall back to an older pieces
  release.** With no `@magic-spells/puzzle-pieces` release on the CLI's
  major.minor, which happens only while a framework release is on npm before
  its pieces release, they used to copy the newest older pieces release, which
  may not compile across a breaking release (some 0.9 pieces use the bare
  `<Slot/>` that 0.10 rejects). They now stop before writing anything:

  ```
  no @magic-spells/puzzle-pieces release matches puzzle 0.10.0 yet (need 0.10.x; published: 0.6.0, 0.7.0, 0.8.0, 0.9.0)
    (the default npm registry didn't yield a matching pieces release — point at a registry with --registry <path|url> or the PUZZLE_PIECES_REGISTRY env var)
  ```

  An explicit `--pieces-version` still pins a release on purpose.
- **`puzzle add piece` prints the stylesheet imports a wrapper piece needs.** A
  piece that wraps a web component (`dialog`, `sheet`, `select`, `tabs`, the
  dropdown family, …) now prints one `@import "<package>/css" layer(components);`
  line under Next steps per stylesheet, in load order: the first goes after
  `@import "tailwindcss";`, each later one after the line before it. Before,
  only a comment in the copied file mentioned them, and a dialog added by
  following the printed steps had no scrim, width, animation or scroll lock.
  A piece lists its sheets in a new `styles` field in `piece.json`
  (puzzle-pieces); an older CLI ignores it.

## 0.9.1 — 2026-10-22 (Go module only)

A Go-module-only release of the template language: the tag is
`packages/puzzle-lang/v0.9.1`. **The npm packages are unchanged** — no
`@magic-spells/puzzle`, `puzzle-pieces`, `puzzle-eslint` or `puzzle-prettier`
0.9.1 is published, and PuzzleKit compiles, diagnoses and renders exactly as
0.9.0 does. It exists so Magic Spells Sites can turn on `|` pipes in its
themes (D176 §4): one parser, with the pipe as a per-host switch (D172).

### Added

- **`expr.Options.Pipes` / `parser.Options.Pipes` (D176).** With the switch
  on, `x | f(a)` is sugar for the call `f(x, a)`: the parser produces the
  same `Call` node the written call does, so an evaluator or code generator
  sees no new construct. A pipe binds looser than every binary and logical
  operator and tighter than `?:`; chains apply left to right; every
  expression position takes one. The name after `|` is a plain function
  name — a member, a namespace, a literal or an operator keyword is "expected
  a function name after `|`" — and JavaScript's statement words are function
  names there (`x | default(0)`), since nothing after a `|` is JavaScript.
  Off (PuzzleKit's default) every file parses as before; the `|` error now
  reads "`| name` pipes are Sites theme syntax — in a Puzzle app write
  `name(value)`" (that text reaches the npm compiler with the next npm
  release). Conformance: a `pipes` mode in `expressions-parse.json`, and the
  eslint and prettier plugins pin that a pipe carves and formats unchanged.

## 0.9.0 — 2026-10-21

Multilingual static sites. With `i18n.routing: 'prefix'` every language gets
its own URLs (`/about`, `/es/about`) and its own prerendered HTML, with
`hreflang` alternates, a sitemap, a first-visit language redirect, `<html
dir>` for right-to-left languages and translated page titles (D177). A
`:param` route can now be prerendered too: `staticPaths` lists its pages at
build time, so `/blog/:slug` becomes one page per post, per language (D179).
`afterUpdate(prev)` receives what the previous render drew (D178). Two new
pieces, `language-switcher` and `language-menu`, render the language list.
`<Component is={ … }>` picks a component at runtime from constructors the
caller imports (D180), and split production builds get content-hashed file
names with modulepreload hints (D181). A set of small APIs lets tools and
agents drive a running app: navigation results from `push()`/`replace()`
(D182), `router.views` and the `agent` route field (D183),
`store.observe()` (D184), `app.idle()` (D185), `this.renderTick()` (D188) and
`ctx.idle()`/`store.modelFor()` (D189). There is no npm 0.8.1 (that release is the `packages/puzzle-lang` Go module
only), so 0.9.0 follows 0.8.0 on npm.

Production sizes: hello-world **23.0 KB gzip** (21.9 in 0.8.0), todos
**27.0 KB gzip** (26.0), about a kilobyte each, mostly the new built-in
APIs of D182–D189. Apps without `i18n.routing` get no added code: every prefix branch sits behind a build-time define, and their
prerendered HTML is pinned byte for byte by a golden test.

### Upgrading from 0.8

Change the range to `^0.9.0`. Three changes can require an update:

1. **BREAKING: `i18n.locales` is `[{ locale, label, href, active }]`.** 0.8.0
   exposed a `string[]` of tags. `label` is the language's own name
   (`Español`), `href` the current page in that language and `active` marks
   the current one, so a switcher can render the list as it is. Code that
   wants the tags:

   ```js
   const tags = this.ctx.i18n.locales.map((l) => l.locale);
   ```

   Nothing fails at build time. A switcher built on the old list prints
   nothing where a tag was, and `setLocale(entry)` throws a `RangeError`.

2. **`Component` is a reserved built-in tag/family root (D180).** Rename a
   user `Component.pzl`, a tag import named `Component`, or a family rooted
   at `Component`. The compiler reports a positioned error with a rename
   hint. Other component names are unaffected.
3. **puzzle-pieces themes are four schemes × four styles.** The `dim`
   palette is now `cool` (`themes/dim.css` → `themes/cool.css`,
   `data-scheme="cool"`), and `data-theme` takes `dark | dim | mixed | light`
   where it took `light | medium | dark`: `medium` became `dim`, and `mixed`
   is a real style now (a dark sidebar around a light panel). An app that
   imports the package's theme files switches `themes/dim.css` to
   `themes/cool.css`. An app that copied them re-copies with
   `puzzle add theme default cool warm void --overwrite`, deletes
   `app/styles/themes/dim.css`, and points its `@import` at
   `./themes/cool.css`. Re-copy `appearance.js`, the inline pre-paint
   snippet and `puzzle add piece appearance-picker --overwrite` together:
   the 0.8 copies know neither `cool` nor `dim` as a style, and a 0.8
   pre-paint beside a 0.9 `appearance.js` paints one choice before first
   frame and `boot()` another. Stored choices read
   forward — `appearance.js` and the pre-paint snippet map a stored `dim`
   scheme to `cool` and a stored `medium` mode to `dim`, and so do the
   snippet's `data-default-scheme` / `data-default-mode` — but a
   hand-written `data-scheme="dim"` or `data-theme="medium"` in markup
   paints the default. A 0.8 store holding `mode: "mixed"` (Pyramid's
   name, which 0.8 read as `medium`) now paints the real Mixed style.

Seven behavior changes do not break anything that worked, but can change what
you see:

4. **`puzzle preview` and `puzzle dev` in static mode serve a nested 404
   first.** A miss whose first URL segment names a `dist` folder holding its
   own `404.html` gets that page (`/es/missing` → `dist/es/404.html`) before
   the root `dist/404.html`. The rule reads the file layout, not the config,
   and the folder name must match the segment exactly. A `404.html` that
   `public/` copies into a first-level folder now answers for misses under it.
5. **`<html dir>` follows the locale in every app that configures `i18n`.**
   An rtl locale (Arabic, Hebrew, Persian, Urdu, …) sets `dir="rtl"` on the
   prerendered page and on a client switch. An ltr locale removes only a
   `dir="rtl"`; any other `dir` the shell sets is kept.
6. **The config's top-level `site` key is now read, and validated.** It must
   be an http(s) origin with no path (`'https://example.com'`); anything else
   fails the build. `i18n.routing` accepts only `'prefix'` and `i18n.detect`
   only a boolean.
7. **A `.pzl` the usage scan never read can fail the build (D89).** When the
   app imports a `.pzl` from a package that does not declare Puzzle, from a
   pruned directory (`dist/`, `build/`, `vendor/` at the project root, a
   dot-directory) or from a folder linked in from outside, and that file uses
   a feature or library function the build compiled out, the build stops
   with an error naming the file and the feature. 0.8.0 built it and the page
   threw `#html reached the DOM` (or rendered the function's input unchanged)
   in production. A component package fixes it by listing
   `@magic-spells/puzzle` in its `peerDependencies`.
8. **`router.push()` and `router.replace()` never reject (D182).** They
   resolve a `NavigationResult`; a failure inside the commit window that used
   to reject the promise now resolves `{ ok: false, reason: 'error' }` and
   reaches `onError`. A `.catch()` on a push no longer runs — check
   `result.ok` instead. Only the first navigation still rejects `app.mount()`.
9. **Dynamic URL bindings drop script schemes (D186).** A bound `href`, `src`
   or other URL attribute whose value starts with `javascript:`, `vbscript:`
   or an executable `data:` URL is omitted, with a development warning.
   Author-written static attributes are untouched.
10. **Split builds hash their file names (D181).** `build.hashNames` follows
    `build.splitting`, so an app with `splitting: true` now emits
    `app-<hash>.js` and `styles-<hash>.css` and rewrites the shell's
    references to them. A shell that loads the entry from script instead of
    a `<script src>` tag (`el.src = prefix + 'app.js'`) has no reference to
    rewrite, so the build stops and names the fix: set
    `build: { hashNames: false }` to keep fixed names. A deploy script that
    copies `dist/app.js` by name needs the same flag.

### Added

- **`passive` and `capture` event modifiers (D187).** `@wheel:passive` and
  `@click:capture` pass native listener options, including when combined with
  `outside` or `once`; listener removal preserves the capture flag. Combining
  `passive` with `prevent` is a positioned compile error. Apps whose templates
  use neither ship no code for them.
- **`this.renderTick()` (D188).** A view method that resolves once every pending
  store flush and scheduled render has landed, including the renders those
  schedule, in hidden tabs too. It forces nothing and does not wait for async
  `data()`, requests or navigation — that is `app.idle()`.
- **`ctx.idle(options?)` (D189).** Components can await the app's bound idle
  method, with the same timeout and boolean result as `app.idle()`. Under
  `/testing`'s `mountView` it runs `settled()` and resolves `true`; on
  prerendered and `output: 'static'` pages it resolves `true` at once.
- **Catch-all navigation results (D189).** A successful `push()` or `replace()`
  result includes `catchAll: true` when the committed route is `path: '*'`,
  including redirects and same-path no-ops; `ok` stays `true`.
- **Public model lookup (D189).** `store.modelFor(type)` returns the registered
  constructor (or `PuzzleModel` for an unknown type), including through adapter
  view handles. It and the model's static `primaryKey()` are typed.
- **Installed packages' `.pzl` files feed the usage scan (D89).** A package
  whose `package.json` lists `@magic-spells/puzzle` in `peerDependencies` (or
  `dependencies`) has its `.pzl` files read by the build's usage scan, from
  the `node_modules` of the project and of every parent directory, so its
  `raw()`, `flip`, `<Portal>`, snippets, `<Component>` and library functions
  reach the bundle like the app's own. Only `.pzl` files are read in a
  package, never its JavaScript. Linked and store-layout installs are read
  once by their real path. A shim component that used each feature once in
  the app's own tree is no longer needed. `puzzle dev` reads packages at
  startup; restart it after installing one.
- **Runtime component selection: `<Component is={ expr }>` (D180).** Select an
  imported compiled component directly or through a script map
  (`is={ cards[embed.type] }`). Every candidate must be
  imported by the caller; there is no registry or runtime module lookup.
  Changing the constructor completely tears down the old instance before
  mounting with current reactive props and callbacks. A `null`/`undefined`
  selection renders nothing. Children are normal default-slot content.
  Both prerender modes serialize the selected component or nothing.

  Only `is` may read imports and simple module declarations, so
  `is={ TaskCard }` and `is={ cards[key] }` work: template locals win, then
  module bindings, then data. Other props/children retain data scope;
  `name` and `from` are ordinary forwarded props.
  Component attribute spreads (`{...embed.props}`) merge in written order;
  later attrs or spreads win. `bind:` remains unsupported on components.
  `Component` is now a reserved tag/family root; user files or tag imports
  with that name get a compile error and rename hint. Missing or
  non-expression `is` is a positioned error.

- **Content-hashed production output and modulepreload (D181).**
  `build.hashNames` defaults to `build.splitting`: split SPA/hybrid builds emit
  `app-<hash>.js`, `styles-<hash>.css`, and `app-<hash>.css` when the entry imports
  CSS, with shell references rewritten automatically. Static page modules become
  `_puzzle/<slug>-<hash>.js` under the same setting. Split SPA/hybrid shells and
  every production static page preload their transitive static-import chunks;
  lazy chunks stay on demand. Set `build: { splitting: true, hashNames: false }`
  to keep fixed names with preloads, or `build: { hashNames: true }` to hash
  without splitting. A static build with neither key keeps fixed names and gains
  preloads. Development output stays unchanged; `public/` files are never renamed.
- **`store.observe()` (D184).** Watch the store from outside a view:

  ```js
  const stop = store.observe('task', fn);      // any task created, updated or removed
  const stop = store.observe('task', id, fn);  // one record, even before it exists
  ```

  `fn()` runs with no arguments after the batched flush, at most once per
  flush, with errors isolated like any other subscriber. It never fetches, on
  adapter apps too, and works through a view's `this.ctx.store`. `stop()`
  removes exactly that observation and is safe to call twice. `store.flush()`
  is now declared on the `Store` type as well.
- **`app.idle()` (D185).** Wait for a running app to go quiet:

  ```js
  const quiet = await app.idle({ timeout: 10000 }); // true when idle; false on timeout
  ```

  It resolves `true` once two consecutive frames find no mount or navigation
  in flight, no pending store flush or view render, no async `data()` running,
  no `setLocale()` switch loading and, on adapter apps, no tracked find's fetch
  in flight. It never rejects, steps on timers in a hidden tab, and resolves
  `true` at once when the app is not mounted. A `timeout` that is not a finite
  number ≥ 0 falls back to 10000 (development also logs it). It only observes
  state the runtime already keeps, so unlike `/testing`'s `settled()` it forces
  nothing.
  It cannot see user timers, animations, IntersectionObserver triggers, writes
  or fetches nothing awaits (an event handler's unawaited `save()` or
  `loadMany()`), or a path- or hash-mode `back()`, `forward()` or `go()`
  before its `popstate` fires.
- **`router.views` and the `agent` route field (D183).** `router.views` lists
  every leaf route, catch-all excluded, as frozen
  `{ path, params, name, meta, title, agent, chain }` entries, built once on
  first read; `title` resolves leaf to root like the tab title. A new
  top-level route field describes a route to tools that read the list:

  ```js
  { path: '/admin', view: AdminShell, agent: false, children: [   // hides the section…
    { path: 'help', view: AdminHelp, agent: { name: 'admin-help', about: 'How to use admin' } }, // …but not this page
  ] }
  ```

  `agent` resolves nearest-defined from the leaf up, so a child's own value
  beats its parent's. The router and the prerender never act on it — a hidden
  route still navigates and prerenders. In development an invalid value
  throws at construction, a name declared by two different routes warns
  (children inheriting one parent's `agent` share its name freely), and once any
  route uses `agent` one warning lists the routes that set neither `false`
  nor `{ name }`. Exported types: `RouteView`, `RouteAgent`.
- **Locale URL prefixes: `i18n.routing: 'prefix'` (D177).**

  ```js
  i18n: { locales: ['en', 'es', 'pt-BR'], defaultLocale: 'en', routing: 'prefix' }
  ```

  The default locale stays unprefixed (`/blog/cookies`); every other locale
  lives under its tag, matched exactly on a segment boundary
  (`/es/blog/cookies`, `/pt-BR/…`). Under `routerBase` the URL is
  `base + /<locale> + path`; locale files, page modules and assets stay on the
  bare base, emitted once. Works in `output: 'static'`, `output: 'hybrid'` and
  the SPA with path routing. Hash and memory routing have no path to prefix:
  hybrid already rejects them, static ignores `routerMode`, and the SPA throws
  in `mount()`.
  - **One page per locale.** The prerender renders every page once per locale,
    the default locale at the dist root and the others under `dist/<locale>/`,
    the catch-all's `404.html` included. Each page has its own `<html lang>`,
    carries only its own locale's table, and formats numbers and dates in its
    own locale. `beforeMount`'s build facade gains `locale`, since it runs once
    per locale. In hybrid output the SPA takes over each page in its own
    locale, and a fallback page (`/es/product/1` served the root shell) sets
    `<html lang>` from the URL.
  - **Links.** `link(path)` and `router.url(path)` add the active locale's
    prefix, at build time and in the browser, so templates and script never
    write one; `router.push('/about')` stays locale-free. `{ locale: 'es' }`
    forces a locale (an unconfigured tag is a `RangeError`, and in a static
    build a build error); `{ locale: false }` skips the prefix and still
    applies `routerBase`, for files that exist once:
    `link('/files/resume.pdf', { locale: false })`. A click on another
    locale's link is a real page load.
  - **The URL decides the locale.** A prefix beats the stored choice and
    `navigator.languages`. `setLocale(tag)` stores the choice, then loads the
    same page under the other prefix, query and fragment kept. During a
    navigation it targets the page being navigated to.
  - **Build errors for collisions:** a route whose first segment equals a
    non-default locale tag (case-insensitive), and a top-level
    `public/<locale>/` folder. The Router constructor throws on the route
    collision too.
  - **Development.** `puzzle dev` re-renders an edited route in every locale.
    `router.push('/es/about')` routes as written and warns.
- **`hreflang` alternates and the `site` config (D177).** Under prefix routing
  every prerendered page except the 404 pages gets
  `<link rel="alternate" hreflang>` for each locale plus `x-default`. Set
  `site: 'https://example.com'` at the top of `puzzle.config.js` to make them
  absolute; without it they are root-relative and the build warns once. A
  root-relative or same-origin `canonical` is localized per page.
- **A sitemap (D177).** Every prerendering build that sets `site` writes
  `dist/sitemap.xml`, listing every prerendered page except the 404 pages and
  `prerender: false` routes. Under prefix routing each entry names its
  alternates. A `public/sitemap.xml` wins, with a warning. It works without
  `i18n`.
- **A first-visit language redirect (D177).** A visitor who lands on an
  unprefixed default-locale page from outside the site (another site, or
  directly), and whose stored choice or first matching `navigator.languages`
  entry is another locale, is sent to that locale's URL. A click from your own
  site never bounces, and a stored default-locale choice suppresses it. Prerendered pages carry it as a
  small inline script (under 1 KB for three locales); a page that was not
  prerendered runs the same decision at the top of `mount()`.
  `i18n: { detect: false }` removes both. Under a CSP without
  `unsafe-inline` the inline script is blocked, and prerendered pages do not
  redirect.
- **`i18n.dir` and `<html dir>` (D177).** `i18n.dir` is `'rtl'` for a
  right-to-left locale, else `'ltr'`, decided from the tag's language and
  script. `<html dir>` follows it on every prerendered page and on a switch,
  with or without prefix routing.
- **Translated page titles (D177).** A route's `meta.title` and
  `meta.description` may be a translation key, `meta: { title: { t:
  'about.title' } }`, resolved in the prerender and in the browser, so the tab
  title follows a locale switch. It works with or without prefix routing, and
  on a client-rendered (`prerender: false`) static page too. A
  `{ t }` value in an app with no `i18n` block is a build warning.
- **A build warning for a bare `href` (D177).** Under prefix routing a literal
  root-relative `href="/about"` on an `<a>` or `<area>` skips `link()` and so
  never gets a prefix; the build warns at its position. A protocol-relative
  `//host`, a dynamic value, a `{#raw}` body and a path whose last segment has
  a file extension are skipped.
- **`staticPaths`: prerender a `:param` route (D179).** A leaf route lists the
  pages to prerender, in `output: 'static'` and `output: 'hybrid'`:

  ```js
  {
    path: '/blog/:slug',
    view: BlogPost,
    staticPaths: async ({ store }) => {
      const posts = await store.loadMany('post');
      return posts.map((post) => ({ slug: post.slug }));
    },
  }
  // shorthand: one page per record of a model, params from its fields
  { path: '/principles/:id', view: Principle, staticPaths: 'principle' }
  ```

  The value is an array, a function (sync or async) returning one, or a model
  name. Each entry holds every param of the route's full path. The function
  receives `{ store, config, locale }`, runs after `beforeMount`, and runs once
  per locale under prefix routing, so a site can list different posts per
  language. The browser never calls it. Each entry becomes a page rendered
  like a fixed route with those params: `dist/blog/cookies/index.html`, and
  `dist/es/blog/cookies/index.html`. Types: `StaticPathsEntry`,
  `StaticPathsContext`, `StaticPathsFn`.
  - **The model shorthand** loads the model through the adapter when one is
    configured, then reads the store, so records seeded in `beforeMount` count
    too. An unregistered model, or a param with no same-named field in the
    model's schema, is a build error. Records with an empty field are skipped
    with one warning per route.
  - **Build errors:** `staticPaths` on a route with children or with no
    `:param` (the `*` catch-all included); an entry missing a param; a value
    of `.` or `..`, or one holding `/`, `?` or `#` (the message says to slugify
    it); a function that throws or returns something other than an array. Any
    other value is encoded as one path segment (`a b` → `a%20b`).
  - **Warnings:** duplicate entries render once. An empty list renders nothing.
    A `:param` route without `staticPaths` is still skipped, and the warning
    now names the field.
  - **Static output:** all pages of a route share one page module; each page
    carries its path and params in a small JSON island, so the page's `route`
    and `preload` see the params without reading `location`. An unlisted value
    is a 404. A fixed route keeps its own page over a generated one, with a
    warning.
  - **Hybrid output:** an unlisted value still works — the SPA takes over and
    fetches in the browser. A generated path an earlier route would match
    first is skipped as `shadowed`, with a warning, so takeover never renders a
    different view than the prerender.
  - **With locale prefixes,** `hreflang` alternates, the redirect script and
    the sitemap name only the locales whose lists contain the page.
  - **Keep heavy sources out of the bundle.** In SPA and hybrid apps the route
    table ships to the browser, and with it anything `staticPaths` imports at
    module level. Load the list inside the function, with `fetch` or
    `await import()`.
  - See `examples/static-docs` (`/principles/:id`).
- **`afterUpdate(prev)` (D178).** The hook receives a frozen, shallow snapshot
  of what the previous render drew: `props`, `params`, `route` and the merged
  `data`.

  ```js
  afterUpdate(prev) {
    if (prev.props.center !== this.props.center) this.map.setCenter(this.props.center);
  }
  ```

  A record in `prev` is the same live object, so `!==` catches a different
  record, not an edit to the same one: return the field from `data()` and
  compare that. Existing `afterUpdate()` overrides keep working, and only a
  class that overrides the hook takes the snapshot. Type: `PrevViewState`.
- **Two language pieces.** Both take the parent's `i18n.locales` as a
  `locales` prop. Read the list in the layout's or view's `data()` and pass it
  down: a component inside a persistent layout runs `data()` once and would
  keep the first page's links. Under prefix routing each language is a real
  link with `hreflang`. A plain click calls `setLocale`, so the choice is
  stored; a modified or middle click stays native. Without prefix routing the
  rows are buttons that call `setLocale`. Both take `label` and `class`, and
  fire `@change(locale)` before switching.
  - `puzzle add piece language-switcher`: an inline row of pills in a
    `<nav>`, with no dependencies.
  - `puzzle add piece language-menu`: a compact menu button showing the
    active language, built on `dropdown-menu`, with an `align` prop.
- **Theme styles: Dark, Dim, Mixed, Light (puzzle-pieces).** The palettes
  take the Magic Spells Design System's scheme × style grid: four schemes —
  Default, Cool (the old `dim` palette, now "a little more blueish", after
  Constellation's Observatory scheme), Warm and Void — each in four styles.
  Dim is "between light and dark — lower contrast, more subtle"; Mixed is
  "the darker sidebar with white main panel" (`color-scheme: light`, with
  `surface-frame` and the `bar-*` roles at their dark values). Every scheme ×
  style passes WCAG AA on every declared pair. The `appearance-picker` piece
  offers the styles in that order as live miniatures painted in the current
  palette, beside the scheme cards.

- **`router.push()` and `router.replace()` resolve a `NavigationResult`
  (D182).** `await router.push('/account')` tells you what happened:
  `{ ok: true, route, redirectedFrom? }` when the navigation committed (the
  catch-all `*` and a same-path no-op included; `redirectedFrom` is the path
  you asked for when a guard redirected), or `{ ok: false, reason, error? }`
  with `reason` `'blocked'` (a guard returned `false`), `'superseded'` (a
  later navigation won), `'not-found'` (no route and no catch-all) or
  `'error'` (anything sent to `onError`: a throwing guard, the redirect cycle
  cap, a lazy load, construction or `data()` failure). The promise never
  rejects: a throw inside the commit window, which used to reject the push,
  now resolves `'error'` and reaches `onError` (only the first navigation
  still rejects `app.mount()`). A push made from `mounted()` resolves once
  that deferred navigation has run. A push to the path already loading
  returns that navigation's promise, or `'superseded'` when a push made in
  between took over. `go()`, `back()` and `forward()` are
  unchanged. Exported type: `NavigationResult`.
- **A push back to the current path while another navigation is loading is a
  real navigation (D182).** It supersedes the loading one (last push wins)
  instead of resolving as a no-op that the loading navigation then overrode.
  Clicking the active link after a failed page also rebuilds it, and a rebuild
  that fails is retried by the next click. Both rewrite
  the current history entry rather than adding one; over a Back that is still
  loading, the push is an ordinary push so the entry Back moved to survives.

### Changed

- **BREAKING: `i18n.locales` is `[{ locale, label, href, active }]` (D177).**
  It was a `string[]` in 0.8.0. `label` comes from `Intl.DisplayNames`; `href`
  is the current page in that locale under prefix routing, and the current
  page for every entry without it. See Upgrading from 0.8.
- **`puzzle preview` and static `puzzle dev` try `dist/<first-segment>/404.html`
  before `dist/404.html`** for a miss (D177), so a miss under `/es/` gets the
  Spanish 404 page.
- **`<html dir>` follows the active locale** in every app that configures
  `i18n` (D177).
- **One frame scheduler (D63, D185, D188).** Store flushes, view renders,
  `app.idle()` and `this.renderTick()` share `client-runtime/scheduler.js`, so a
  view's `setData()` render lands in a background tab instead of waiting for
  the tab to come back.
- **Destructive buttons are the same dark red with white text in every
  scheme and style (puzzle-pieces).** The pieces use three new constant tokens:
  `--color-danger-solid` (#d11f1f), `--color-danger-solid-hover` (#a41616) and
  `--color-danger-solid-ink` (#ffffff). They paint `button` `destructive`,
  `split-button` `destructive`, the `alert-dialog` destructive confirm and the
  `popconfirm` danger confirm. Before, dark styles used near-black text on
  #ef4444, and the hover went lighter. `--color-danger` is unchanged and still
  paints danger text and outlines. Run `puzzle add theme default` (or re-copy
  your palettes) together with the pieces.

### Fixed

- **Dynamic URL bindings block script schemes (D186).** Brace-only and mixed
  URL attributes omit `javascript:`, `vbscript:` and executable `data:` values
  after entity, control-character and case normalization, in browser rendering
  and prerendered HTML. Data URLs remain supported in image bindings;
  static author-written attributes remain trusted. Blocked values warn only
  in development. Only dynamic URL bindings whose scheme the template leaves
  open pay for the check: `href="/users/{ id }"` compiles without it.
  SVG animation `to`/`from`/`by`/`values` (each `;` entry) are guarded too,
  and a dynamic `<iframe srcdoc>` is a compile error unless the iframe's only
  `sandbox` attributes are static ones without `allow-scripts`.
- **Locale selection respects Chinese scripts (D175).** `zh-TW`, `zh-HK`,
  `zh-MO` and `zh-Hant-*` match a configured `zh-Hant`; other Chinese tags match
  `zh-Hans`. The first-visit redirect makes the same choice.
- **Number and date functions no longer print `NaN`, `Invalid Date` or
  `[object Object]` (D174).** Unreadable non-string input prints nothing,
  including `date(in_timezone(...))` on a bad date; `round` of a missing value is
  `NaN` (prints nothing) rather than `0` for `null`. A non-numeric or non-date
  string still prints as written.
- Production shell asset rewrites preserve deployment prefixes, queries and
  fragments across SPA, hybrid, static and locale pages. Missing compiler
  stylesheets fail before replacing `dist/`, and static pages strip the
  base-prefixed app script while retaining public scripts (D51/D177/D181).
  Tags inside HTML comments are left as written, so a commented-out
  `<link href="/app.css">` no longer fails a hashed build.
- Adapter settlement counts dirty re-passes toward the ten-round cap, preventing
  repeated store notifications from starving a view's `data()` run (D161).
- A data field whose name matches one the compiler uses internally for loop
  keys (such as `__i` or `ViewNode`) now reads the data value inside loop
  bodies and explicit keys, instead of the compiler's own binding.
- `__proto__` attributes emit ordinary own properties for elements and components
  instead of invoking the special object-literal prototype setter.
- Comments between `class`/`function` and the declaration name preserve module
  bindings used by `<Component is={...}>` (D180).
- `puzzle check` accepts a selector class named `Record` in JavaScript and
  TypeScript components without shadowing a generated utility type (D165).
- Native script syntax diagnostics report the authored `.pzl` line and column
  for multiline JavaScript/TypeScript and same-line scripts.
- Section splitting keeps section-like text inside quoted attributes inert,
  including expressions whose strings reuse the attribute's quote and literal
  section closers. The editor splitter ports share the same boundaries.
- Conditional layout or parent-view `<Slot/>` outlets retain the current routed
  instance across hide/show and wrapper swaps. Navigation while hidden updates
  the child chain and releases superseded views; teardown also releases views
  that have not mounted yet. The usage scan keeps this code only in apps whose
  templates can hide an outlet (`__PUZZLE_HAS_CONDITIONAL_SLOT__`); a wrapper
  component given a `{...spread}` counts, since the spread may carry a `key`.
- `<Component slot="x" is={ current }>` fills the named slot and strips the
  consumed routing attribute from the selected component.
- `raw` and `newline_to_br` ranges move safely when page translation wraps or
  relocates their nodes; an unreachable range end cannot loop indefinitely.
- **Pieces no longer log `{#for} item (Object) has no usable key`.** Nine
  pieces looped over rows with no `key` and no `.id`, so each list fell back
  to positional diffing and the app's console warned once per session. Every
  item-form `{#for}` row in the registry now has a key. `radio-group` keys by
  the option's `value`, `time-picker` by the column, `chat-attachment` by the
  icon path and `spinner` by the part's index. `breadcrumb`, `stepper` and
  `timeline` key by an item's `id` when the caller gives one, and by position
  otherwise. `sidebar` and `dropzone` key by position, because their items
  carry no id.
- **`pie-chart` no longer warns about a duplicate key** when one slice fills
  the whole circle. That slice draws two paths, and both were keyed by the
  slice's `id`. Each path now has its own key, and `bar-chart` binds its
  per-bar keys the same way.
- **The pre-paint snippet removes a stale `data-theme` (puzzle-pieces).** When
  the stored choice follows the OS, the snippet now removes a `data-theme`
  that the app shell stamped on `<html>`, and it clears `color-scheme`. For
  the default palette it also removes `data-scheme`. This is what
  `appearance.js` `apply()` does. Before, a shell with `data-theme="dark"`
  painted dark first on a light OS, then flashed when `boot()` removed the
  attribute. Re-copy the inline snippet.

Re-add a piece with `puzzle add piece <name> --overwrite` to pick up these
fixes.

## 0.8.1 — 2026-10-04 (Go module only)

A Go-module-only release of the template language: the tag is
`packages/puzzle-lang/v0.8.1`. **The npm packages are unchanged** — no
`@magic-spells/puzzle`, `puzzle-pieces`, `puzzle-eslint` or `puzzle-prettier`
0.8.1 is published, and PuzzleKit compiles, diagnoses and renders exactly as
0.8.0 does. It exists so Magic Spells Sites can import the parser from the
module instead of keeping a vendored copy (D172: one parser that knows every
construct, with per-host switches).

### Added

- **Host options for the parser** (`parser.Options`). Every entry point —
  `Parse`, `ParseTemplate`, `ParseSkeleton`, `ParseFile`, and the new
  `ParseMarkup` — takes an optional trailing `Options`. The zero value is
  PuzzleKit's grammar, so existing callers are untouched. Every new feature is
  off by default:
  - `Let` turns on the `{#let name = expression}` block (Sites dialect): a
    void block, single-line or one assignment per line, whose bindings are
    sequential and scoped to the enclosing child list with shadowing. Each
    right-hand side is one expression, and the names reach later expressions as
    bindings, as `{#for}` names do. Diagnostics are positioned per line, with a
    did-you-mean for `{#assign}`, `{#set}`, `{#var}` and similar spellings.
    Off, `{#let}` is the same unknown-block error as before.
  - `SkipIslandCheck`, `SkipSlotCheck` and `SkipRefCheck` turn off the
    post-parse `island`, composition-marker and `ref` rules for a host that
    applies its own.
  - `MaxDepth` caps `ParseMarkup`'s nesting (default `DefaultMaxDepth`, 200).
- **Wrapper-less markup** (`parser.ParseMarkup`): parses a markup fragment at a
  given file position, for a host whose files have no `<puzzle-view>` wrapper.
  Nesting past the limit is a positioned error found before parsing, so an
  untrusted file cannot exhaust the parser's stack.
- **Scanners for a host's own splitter**, the ones the section splitter and
  lexer use: `ScanOpenTag`, `TagNameAt`, `FindScriptClose`, `FindStyleClose`,
  `FindTemplateClose`, `ScanBraceGroup`, `SkipBraceGroup`, `AttrNames`,
  `ParseAttrString`, `ParseScriptLang` and `ParseStyleScoped`. Indexes are
  absolute, out-of-range input never panics, and errors are positioned.
- **`expr.Options.IsBinding`**: an optional O(1) membership test for
  `Bindings`, which the template parser passes once a scope grows long, so a
  long `{#let}` block parses in linear time.

### Fixed

- An attribute value maps its expression positions in one forward pass. A
  value with many braces was quadratic. Parse results are unchanged.

### puzzle-pieces

**Changed — `rich-text-editor`'s toolbar is one row.** The block-style picker
(Normal text, Heading 1–4) is now the first item INSIDE the bordered Toolbar,
followed by a separator and the formatting buttons — one box, one height. It
was a separate bordered dropdown beside the toolbar and shorter than it. The
picker is a ghost item with a stable width, sits in the toolbar's roving tab
order (Left/Right reach it), opens with Up/Down or a click, and keeps its
listbox semantics (`aria-haspopup`, `aria-expanded`, `aria-activedescendant`).
Purely visual for apps that render the editor; re-copy the piece
(`puzzle add piece rich-text-editor --overwrite`) to pick it up.

**Added — `toolbar` items can open a popup.** Optional item fields `class`,
`trailingIcon`, `haspopup`, `expanded`, `controls` and `activedescendant`;
while `expanded` is true the item's arrow / Home / End keys belong to its
popup. Items without them render exactly as before.

**Added — `rich-text-editor` `chrome="blocks"`**, a Notion-style page modelled
on the Grimoire example: no toolbar and no frame; a gutter handle on hover
(click: turn into / delete; drag: move the block); a `/` command menu; a
one-row selection bar (style picker, marks, lists, link) that pins to the top
of the visible area on long selections (`floatingOffsetTop`); compact block
spacing; and `blockPlaceholder`. Menus render in the top layer. New registry
lib `lib/rich-text-blocks.js`.

**Added — images and link previews** in `lib/rich-text-doc.js`
(`image` / `link-preview` root-level nodes, `safePreviewUrl`, `plainText`,
`imageRefs`, `docLimits`, `validateDoc`, `RICH_TEXT_COMPACT`), the editor
(`resolveImage`, `uploadImage`, `fetchLinkPreview`, `tools`, `@imageError`) and
`rich-text` (`resolveImage`, `compact`, `@imageError`).

**Changed — `tools` also governs typing shortcuts.** When `tools` is passed,
a group it leaves out loses its markdown input rules and keyboard shortcuts as
well as its button (`> ` makes no quote without `'quote'`). Omitting `tools`
keeps every shortcut, as before.

## 0.8.0 — 2026-10-01

Puzzle becomes one template language with two hosts (D172): PuzzleKit, the app
framework in this package, compiles a template to JavaScript, and Magic Spells
Sites renders the same template in Go. What sits between a template's braces is
now a JavaScript expression from a closed table (D176): literals, paths,
operators, arrow functions as call arguments, a method table for strings,
arrays and numbers, a short list of JavaScript globals, and a library of
display functions called by name — `{ currency(price) }`, `{ name.trim() }`,
`{#for t in todos.filter(t => !t.done)}`. One parser in the new
`packages/puzzle-lang` module reads it for both hosts, and one conformance
table pins what every expression means. There are no formatter pipes. The
constructs both hosts have mean the same thing in both (D173), and the
function library is one standard set (D174). Moving from 0.7 is one change of
expression syntax plus a set of printing changes, so this release has more
breaking edges than usual: the syntax ones fail loudly at compile time, the
printing ones are quiet. **Read "Upgrading from 0.7" below before you bump the
range.**

Also in this release: incremental rendering (D170): `{#for}` rows and static
markup are cached between renders, and a record prop refreshes its child.
Also translations (`t`, D175), sanitized `raw`, the pieces theme system with
`puzzle add theme`, and 102 pieces. The never-published 0.7.1 notes (registry
version floors, the background update notice) are folded in here.

Production sizes: hello-world **21.9 KB gzip**, todos **26.0 KB gzip** (from
20.8 / 23.8 in 0.7.0). Apps that configure no translations and use no `raw`
pay nothing for either.

### Upgrading from 0.7

Change the range to `^0.8.0` (caret ranges do not cross a 0.x minor). Then
work through this list. No codemod ships; the syntax items are compile errors
that name the fix, so a build lists every place to change. The full detail
for each item is below: the expression-language items (1, 2, 4, 7, 8 and 9)
under Added, *Template expressions are JavaScript from a closed table*, and
Removed, *formatter pipes*; the rest under Changed or Removed, where every
breaking entry is marked **BREAKING**. Item 15 is a new warning, not a break.
The *Traps* after this list are the rewrites that compile but mean something
different.

1. **Pipes are function calls.** There is no `|` in a template expression: a
   0.7 pipe is a positioned compile error at the `|` that reads "`| name`
   pipes were removed — write `name(value)`; bitwise OR is not available", or,
   after a formatter that is gone (`| upcase`, `| sort`), names the JavaScript
   that replaces it. The value becomes the first argument, a chain nests outward, and a transform
   JavaScript already has is its method or `Math` global:

   | 0.7 | 0.8 |
   |---|---|
   | `{ x \| f }` | `{ f(x) }` |
   | `{ x \| f(a, b) }` | `{ f(x, a, b) }` |
   | `{ x \| f(a) \| g }` | `{ g(f(x, a)) }` |
   | `{ 'cart.title' \| t }` | `{ t('cart.title') }` |
   | `{ 'greeting' \| t({ name }) }` | `{ t('greeting', { name }) }` |
   | `{ post.body \| raw }` | `{ raw(post.body) }` |
   | `{ '/todos/' + id \| link }` | `{ link('/todos/' + id) }` |
   | `{ at \| date('long') }` | `{ date(at, 'long') }` |
   | `{ n \| round(2) }` | `{ round(n, 2) }` |
   | `{ s \| upcase }`, `{ s \| downcase }` | `{ s.toUpperCase() }`, `{ s.toLowerCase() }` |
   | `{ s \| trim }`, `{ s \| strip }` | `{ s.trim() }` |
   | `{ s \| replace('-', ' ') }` | `{ s.replaceAll('-', ' ') }` |
   | `{ list \| join }` | `{ list.join(', ') }` |
   | `{ list \| join(' / ') }` | `{ list.join(' / ') }` |
   | `{ n \| abs }`, `ceil`, `floor` | `{ Math.abs(n) }`, `Math.ceil(n)`, `Math.floor(n)` |

   A method on anything but a name, a path or a call takes parentheses:
   `{ (first + ' ' + last).trim() }`. `.replaceAll()` matches the old
   `replace` for a non-empty string search and a replacement with no `$`;
   otherwise write `s.split(a).join(b ?? '')`, which is what `replace` did (a
   missing replacement was `''`, while `.join()` alone joins with `','`). The old `join` joined with `', '`, while
   `.join()` with no argument joins with `','`, so pass the separator. A pipe
   in a condition, a loop header or an attribute is the same error — an
   attribute pipe was a bitwise OR in 0.7 — and `||` is still logical OR.
2. **`this` is not available in a template.** A template never reaches the
   view instance: `this` in any template expression — a value, a block header,
   a function argument, an `@event` handler's arguments or ternary condition —
   is a positioned compile error at the `this` token (`{ this.ago(x) }`,
   `disabled={ !this.canAdd }`, `@click={ save(this.x) }`). Return the value
   from `data()` — move a getter's body into a field — or use a function for a
   display transform (`timeago(at)`). A field derived from `setData()` state
   needs a `refresh()` after the write, because `setData()` alone does not
   re-run `data()`. A handler still reaches the view through its own name:
   `@click={ save(x) }` calls the view's `save`.
3. **The function library is 19 standard functions plus the PuzzleKit-only
   `link` and `timeago`.** The list
   functions `sort`, `where`, `map`, `uniq`, `reverse`, `compact`, `first` and
   `last` are gone: shape a list with array methods (`items.filter(i =>
   i.done)`, `items.toSorted((a, b) => a.rank - b.rank)`, `items.at(-1)`) or in
   `data()`. `noescape`, `size`, `plus`, `minus`, `times`, `divided_by`,
   `modulo`, `default` and `split` are gone: print a plain value, and use
   `.length`, the operators, `??` and `.split()`. `upcase`, `downcase`,
   `trim`, `strip`, `replace`, `join`, `abs`, `ceil` and `floor` are gone
   because a JavaScript method or `Math` global says each one (item 1).
   `round(v, places)` stays: `.toFixed()` returns a padded string, and nothing
   in JavaScript rounds half away from zero to a number in one call. A call to
   a removed name passes the value through unchanged, and development logs
   what replaces it. Several built-ins also print differently — check each
   use of `pluralize` (prints the count too: delete a separate `{ n }` in
   front of `pluralize(n, 'comment')`), `capitalize` (leaves the rest of the
   string alone), `currency` (groups thousands, sign first), `percentage`
   (takes the number as written; a ratio is `percentage(ratio * 100)`),
   `round` (half away from zero), `number_with_delimiter` (follows the
   viewer's locale), `escape`, `json` and `truncate`. The number functions
   print nothing for a missing value instead of `$0.00` or `0`.
4. **The count is `.length`, as in JavaScript.** A list's `.length` is its
   items and a string's is its UTF-16 units. Member reads are guarded, so
   `{ items.length }` prints nothing for a missing list instead of throwing. A
   Map's or a Set's `size` and a field named `size` are ordinary reads.
5. **Date presets and defaults.** `date`, `time` and `datetime` share the
   presets `short`, `medium`, `long` and `iso`, and all three defaults
   changed (US English shown): `date(v)` printed `09/24/2026` and is now the
   medium date, `Sep 24, 2026`; `time(v)` printed `03:04 PM` and is now the
   short time, `3:04 PM`; `datetime(v)` printed `09/24/2026, 03:04 PM` and is
   now the medium date with the short time, `Sep 24, 2026, 3:04 PM`.
   `date(v, 'short')` is date-only — use `datetime(v, 'short')` for the old
   date-and-time stamp. The presets `'date'`, `'time'` and `'datetime'` are
   retired. A literal preset the standard functions do not know
   (`time(at, 'shrot')`) is a compile-time warning — not an error, because an
   app may register its own `time` — and at run time any unknown preset
   renders the default with a development error. `iso` is RFC 3339 in the
   viewer's zone, not UTC `toISOString()`.
6. **Some values print nothing, and `-0` prints `0`.** `NaN`, ±Infinity, a
   bare `Date` and any other object (including one with its own `toString`,
   such as a `URL` or a Decimal) print nothing, and development logs a warning
   that names the expression; the number functions print nothing for `NaN` and
   ±Infinity too. Negative zero prints `0` everywhere. Format a date with
   `date()`, `datetime()` or `time()`, and print a field of an object.
7. **Handler arguments are the expression language, and more is a compile
   error.** An `@event` value is a call to one of the view's handlers (or a
   handler's bare name, or a ternary choosing one), and its arguments use the
   same grammar as every other expression, evaluated when the event fires,
   with one extension: `event` is the DOM event there, and a chain rooted at it
   is unrestricted — `@input={ rename(event.target.value) }`,
   `@click={ pick(event.target.closest('li')) }`. Anything that acts on the
   event, such as `event.preventDefault()`, belongs inside the handler method
   (or use the `:prevent` modifier), not as the handler value. New positioned
   compile errors an upgrader can hit: a method outside the table; calling a
   template binding (a loop item, a snippet parameter, an arrow parameter);
   reading the browser's global objects `window`, `document` or `globalThis`
   (read what you need in `data()`; other browser globals such as `location`
   or `localStorage` are ordinary data names, as they were in 0.7); `new Date()`
   and `Date.now()`; `JSON.stringify(x)`; regex literals; `**` (use
   `Math.pow`); bitwise operators; spread; comments inside an expression;
   assignment and `++`/`--`; `typeof`, `in` and `instanceof`; and
   `constructor`, `prototype` or `__proto__` as a member name or object key;
   and a template that reads a field or prop named `event` and also uses
   `event` inside a handler, where it is always the DOM event (rename the field
   or prop). Each message names what to write instead. `encodeURIComponent`,
   `decodeURIComponent`, `encodeURI` and `decodeURI` stay callable, so an
   `href="/search?q={ encodeURIComponent(q) }"` keeps working.
8. **Identifiers are Unicode.** A data field, a loop variable or a snippet
   parameter may be any JavaScript identifier (`{#for größe in sizes}`,
   `{ größe }`); 0.7's resolver mis-prefixed them. A strict-mode reserved
   word, `NaN`, `Infinity`, `undefined` and the global names the language uses
   (`Math`, `Number`, …) cannot be bound.
9. **`puzzle check` types methods and library calls.** A method is checked as
   the same JavaScript method, so a wrong method or argument is a real
   TypeScript error at its line and column, and a library call checks against
   the function's signature (an app function is `any`). The check references
   the ES2019–ES2023 string and array libs whatever the app's `target`, so
   `.at()`, `.replaceAll()` and `.toSorted()` type in templates — and in that
   file's `<script>` too, where a method your `target` lacks can pass the
   check (the build is unaffected). `toSorted` and `toReversed` need
   TypeScript ≥ 5.2 to type.
10. **`raw` renders sanitized HTML, and only as the outermost call of a text
    interpolation.** `{ raw(html) }` renders the HTML through an allowlist
    sanitizer (0.7's `| raw` printed markup as text), and `newline_to_br`
    renders real `<br>`s. Either one inside another call, as an operand, in an
    attribute or prop, with other than one argument, or inside `<script>`,
    `<style>`, `<textarea>` or `<title>` is a compile error. An app function
    registered as `raw` is never called from a template.
11. **Whitespace next to inline elements renders, and `<pre>`/`<textarea>` are
    preserved.** A line break between text and an element now renders one
    space, as in HTML. Where you added a margin to fake the missing space, drop
    it. Where two things must touch, put them on one line with no whitespace.
    A `<pre>` or `<textarea>` body indented with the template now shows that
    indentation, so dedent it or bind it (`{ code }`, `value={ text }`).
12. **A loop over something that is not a list runs zero times.** A `{#for}`
    over a string no longer iterates its characters: write
    `{#for c in text.split('')}`.
13. **A list or object in a brace-only attribute.** A list is a space-joined
    token list with `false` and empty items dropped, and an object omits the
    attribute.
14. **A false `{#if}` passed to a marker shows the marker's fallback.** A
    `<Children>`, `<Slot name>` or snippet position counts as filled only when
    its content renders a node. A caller whose content can render nothing,
    passed to a marker with a fallback body, now shows the fallback. If you do
    not want it, remove the fallback body.
15. **New development warnings for shadowed names.** An app function that
    shadows a standard name still wins, with a warning: rename it, or delete it
    if the standard function now does the job (the examples dropped their own
    `pluralize`, `compact` and `currency`). A view handler named like a library
    function warns too, because inside `@event` the name calls the handler and
    everywhere else the function.
16. **New reserved names.** A component must not define `__lists`, `__c`,
    `__dirty`, `__rgen` or `__propRevs`, nor a static `__roots`. A `<script>`
    must not bind `__l`, `__e`, `__r` or `__L0`, `__L1`, and so on. Binding one
    of the script names is a compile error.
17. **HTML void elements take no closing tag.** `<br>`, `<hr>`, `<input …>`,
    `<img …>` and the rest of the void set (`area base br col embed hr img
    input link meta source track wbr`) are legal without `/>`, and the
    self-closed spelling still compiles to the same output. A closer such as
    `</br>` or `</input>`, which 0.7 accepted, is a compile error naming the
    void element: delete the closer.
18. **Refresh the pieces theme before adding 0.8 pieces.** New pieces style
    themselves with tokens a 0.7 `app/styles/pieces.css` lacks
    (`surface-frame`, `surface-panel`, `bar-*`, `rail-*`, `shadow-panel`, …),
    and `puzzle add piece` never rewrites that file, so run
    `puzzle add theme default`: an unmodified 0.7 copy is refreshed in place;
    one you edited needs a hand merge or `--overwrite`. `add piece` prints this
    hint whenever the file differs from the registry's.

Two contracts that row caching makes visible, though neither is new: assign a
record's fields through `update()` or a store path, never `todo.title = 'x'`,
and keep app functions pure functions of their input.

### Traps when upgrading from 0.7

These rewrites compile, and print something different. Check each place the
checklist sent you.

- **The string methods throw on a value that is not a string.** A formatter
  coerced its input, so `{ zip | upcase }` on a number printed `12345`;
  `{ zip.toUpperCase() }` throws on a number and sends the view to
  `errorView`. Coerce first where the value may not be a string:
  `{ String(zip ?? '').toUpperCase() }` — a bare `String(zip)` turns a
  `null` into the text `null` and prints `NULL`, where `| upcase` printed
  nothing.
- **`.length` is not `| size`.** It prints nothing for `null` or an object
  where `| size` gave `0` or the object's key count. Write
  `Object.keys(obj).length` for the key count; it counts `0` when `obj` is
  missing, as `| size` did.
- **`+` concatenates strings.** `| plus` coerced both sides to numbers;
  `{ count + 1 }` with a string `count` of `'2'` prints `21`. Convert first:
  `{ Number(count) + 1 }`.
- **`.replace()` replaces only the first match.** `| replace` replaced every
  occurrence: use `.replaceAll(a, b)`, or `.split(a).join(b ?? '')`.
- **`.split()` has no default separator.** `| split` split on `,`;
  `.split()` with no argument returns the whole string in a one-item list.
  Write `.split(',')`.
- **`.toSorted()` sorts as strings.** `| sort` compared numbers and dates by
  value; `.toSorted()` without a comparator compares their text, so `10`
  sorts before `9`. Pass one: `items.toSorted((a, b) => a - b)`.
- **`atob`, `btoa` and `structuredClone` are not available.** Only
  `encodeURIComponent`, `decodeURIComponent`, `encodeURI` and `decodeURI` of
  the browser's functions are callable; decode or clone in `data()`.
- **A removed formatter written as a call is not an error at compile time.**
  `{ upcase(name) }` compiles to a library lookup that finds nothing: a
  development error that names `.toUpperCase()`, and in production the value
  passes through unchanged. The `|` form (`{ name | upcase }`) fails the build
  with the replacement, so convert pipes rather than rename them.
- **Prerendered pages format numbers and dates on the build machine.**
  `output: 'static'` and `output: 'hybrid'` pages print
  `number_with_delimiter`, `pluralize`, `compact_number`, `date`, `time`,
  `datetime` and `timeago` in the build machine's locale (`LANG`, or
  `LC_ALL` when set) and time zone (`TZ`) — the locale is `i18n.defaultLocale`
  instead when the app configures `i18n`, but the time zone still follows
  `TZ` — and the browser then re-renders them in the viewer's. The dates
  behaved this way in 0.7; the three number functions follow the locale only
  since 0.8 (0.7's `| number_with_delimiter` always used `,`). For
  deterministic HTML, pin the locale and `TZ` on the build machine.

### Added

- **Template expressions are JavaScript from a closed table (D176).** Every
  expression position — text, attribute values, component props and marker
  arguments, `key=`, block headers and `{:when}` values, and `@event` handler
  arguments — is one expression in a JavaScript-shaped grammar that PuzzleKit
  and Sites share: literals (strings with JavaScript escapes, decimal numbers,
  template literals, arrays, objects with name, quoted and shorthand keys);
  `a.b`, `a?.b`, `a[i]`, `a?.[i]`; the operators with JavaScript precedence
  (`! - +`, `* / %`, `+ -`, comparisons, `== != === !==`, `&&`, `||`, `??`,
  `?:`, with `??` never mixed with `&&`/`||` unparenthesized); arrow functions
  (`x => e`, `(x, i) => e`) as call arguments only; and three kinds of call.
  A **function** is called by name from the library or the app's own
  registrations (a data field is never callable). A **method** comes from the
  table for its receiver — strings: `at`, `charAt`, `includes`, `startsWith`,
  `endsWith`, `indexOf`, `lastIndexOf`, `slice`, `substring`, `split`,
  `replace`, `replaceAll`, `trim`, `trimStart`, `trimEnd`, `toUpperCase`,
  `toLowerCase`, `padStart`, `padEnd`, `repeat`, `concat`; arrays: `at`,
  `includes`, `indexOf`, `lastIndexOf`, `slice`, `concat`, `join`, `flat`,
  `find`, `findIndex`, `findLast`, `filter`, `map`, `some`, `every`, `reduce`,
  `toSorted`, `toReversed` (a callback receives `(item, index)`); numbers:
  `toFixed`, `toString`. No method mutates its receiver. The **globals** are
  `Math.abs/ceil/floor/round/trunc/max/min/sign/pow/sqrt`, `Math.PI`,
  `Math.E`, `Number`, `String`, `Boolean`, `parseInt`, `parseFloat`, `isNaN`,
  `isFinite`, `encodeURIComponent`, `decodeURIComponent`, `encodeURI`,
  `decodeURI`, `Array.isArray` and `Object.keys/values/entries`. Everything has
  JavaScript semantics — loose `==`, `+` concatenation, number printing — with
  two deviations both hosts implement: a member read or a method call on a
  missing value never throws (it prints nothing; a method call also warns in
  development), and printing follows one rule (D173 V6). Dates reach a
  template from `data()` and print through `date()`, `time()`, `datetime()`
  and `timeago()`; they compare with `<` and `>`.
  - **One parser, one table.** The `expr` package in `packages/puzzle-lang`
    parses every expression into a positioned tree; codegen lowers the tree,
    so an arrow parameter or a Unicode identifier is never mis-prefixed, and
    an error reports the same line and column in both hosts. The shared
    conformance lives in `packages/puzzle-lang/conformance` (embedded with
    `go:embed`, so Sites pins it at the language tag): `expressions-parse.json`
    pins the grammar in 443 cases — every accepted tree with its node
    positions, every error with its message and position — and
    `functions.json` pins the library in 204 rows.
  - **Errors that steer.** Everything outside the table is a positioned
    compile error that names the construct and what to write instead: a 0.7
    pipe (after a removed formatter, its JavaScript replacement), a method
    outside the table (`items.sort()` → `toSorted()`, `s.substr()` →
    `slice()`), `new Date()` (→ `date()`), `window`, `document` or
    `globalThis` read as a value (→ `data()`), `this` (→ `data()` or a
    function), a regex literal (→ `includes()`), and the rest. Inside a
    `{:when}` a `|` says to list alternatives with commas.
  - **Literal presets are checked.** A string-literal preset the standard
    `date`/`time`/`datetime` does not know, or an `in_timezone` zone that
    cannot be a zone id, is a compile-time warning naming the valid presets;
    at run time a typo silently rendered the default. It warns rather than
    fails because an app function may shadow the standard name (D6).
  - **`puzzle check` emits TypeScript from the same tree.** A method is the
    same JavaScript method, typed by `lib.d.ts`; a library call is checked
    against its signature; a method whose arguments hold an arrow gives the
    arrow's parameters a type when the receiver is untyped data.
  - **Handlers.** `@click={ save(items.length - 1) }` calls the view's handler
    with arguments in the same language. Inside an `@event` value a bare call
    names the view's handler first, `event` is the DOM event with an
    unrestricted chain (`@input={ rename(event.target.value) }`), and a
    handler that shares a library function's name draws a development
    warning.
  - **Changed: a data field or prop named `event` reads as data outside
    handlers**, as it did in 0.7 (the interim 0.8 branch rejected it), so
    `<EventCard event={ item }>` and its `{ event.title }` work. Inside an
    `@event` handler `event` is always the DOM event. A template that does
    both is a compile error at the handler's `event` that names the data read,
    because the handler would silently get the DOM event: rename the field or
    prop. `value={ event.x }` now two-way binds like any other field.
- **Translations: `{ t('cart.title') }` (D175).** Add
  `i18n: { locales: ['en', 'es'], defaultLocale: 'en' }` to `puzzle.config.js`
  and one `app/locales/<tag>.json` per locale. Files may nest (flattened to
  dotted keys); an object whose keys are all CLDR categories is a plural entry
  and must have `other`. The compiler validates every file (positioned errors
  for bad types, collisions, a missing `other`, an `en_US`-style name), fills
  each locale's missing keys from the default with a one-line warning, and
  emits `dist/locales/<tag>.<hash>.json`; the browser fetches only the active
  one. `t` looks the key up, prints the key itself on a miss, fills `{name}`
  placeholders in one pass, and with a numeric `count` picks the plural form
  through `Intl.PluralRules` and prints `{count}` in the locale's number
  format; an exact 0 uses the entry's `zero` form when it has one, even in
  English. Variables are one object — `t('greeting', { name: user.name })`, a
  data field or a store record. `this.ctx.i18n` / `app.i18n` carry
  `t(key, vars)`, `locale`, `locales`, `defaultLocale` and `setLocale(tag)`,
  which fetches first, then switches, remembers the choice
  (`localStorage.__puzzleLocale`), sets `<html lang>` and rebuilds the page at
  the same location — no history entry, no scroll jump, no animations. A push,
  replace or Back still loading when the switch lands finishes first, and a
  failed rebuild rejects `setLocale`. Memory routing leaves `<html lang>`
  alone, and hash and memory routing fetch the locale files from the folder
  `app.js` was served from, so a script embed works on another site's page.
  The startup locale is the stored choice, then `navigator.languages` (exact
  tag, base language, then a configured tag with the same base), then the
  default; the first render always has its strings.
  `--hybrid` and `--static` pages prerender in the default locale and carry its
  table inline and `<html lang>` set to it, so a default-locale visitor makes
  no extra request. With translations configured, `date`, `time`, `datetime`,
  `number_with_delimiter`, `compact_number`, the `pluralize` count and
  `timeago` render in the active locale instead of the viewer's (an explicit
  `locale` argument still wins; `currency` is unchanged). `t` is a standard
  function. `/testing`'s `mountView` and `createTestApp` take
  `i18n: { locale, strings }`. Without `i18n` configured nothing ships:
  hello-world and todos are byte-identical in raw size. See `examples/i18n`
  (en, es, pl).
- **`compact_number` (D174).** `{ compact_number(followers) }` shortens a large
  number with a localized suffix through
  `Intl.NumberFormat(locale, { notation: 'compact' })` — `1.2K`, `45K`, `3.4M`
  in English.
- **Object literals as call arguments (D173 V8).**
  `{ t('cart.count', { count: n, unit }) }`, `{ fmt(x, { digits: 2 }) }` (an app
  function) and `@click={ save({ id: todo.id }) }` compile, with name, quoted
  and shorthand keys: values resolve as template expressions and keys stay
  keys. An expression still cannot *start* with an object literal
  (`{ {a: 1} }` is ambiguous with the interpolation braces), and the error
  says to pass it as an argument or build it in `data()`.
- **A component without a `<script>` reads its props by name (D173 V15).** The
  compiler gives it a `data(params, props)` that returns its props, so
  `<Chip tone="warn"/>` with a template of `<span class={ tone }>…` works with
  no boilerplate. A component with a script is unchanged: its own `data()`
  decides.
- **Two default markers in exclusive branches compile (D173 V13).** The
  "duplicate default marker" check counts per render path:
  `{#if compact}<div><Children/></div>{:else}<section><Children/></section>{/if}`
  is legal, as are markers in separate `{:else if}`/`{#case}` branches, and the
  same holds for a `<Slot name="x">`. Two markers that can render together — one
  before or after the block, two in one branch, two in one loop body, or two
  separate `{#if}`s — are still an error.
- **The `packages/puzzle-lang` Go module (D172).** The template parser and the
  expression parser, with `jsident` and `textutil`, live in their own module,
  `github.com/magic-spells/puzzle/packages/puzzle-lang`, so Magic Spells Sites
  and other Go tools import the same parser the compiler uses. It versions
  with the framework and is tagged `packages/puzzle-lang/vX.Y.Z` beside each
  `vX.Y.Z`.
- **`puzzle add theme <name…>`.** The CLI can now copy any of the registry's
  palettes, not just the default one — the gap that had apps hand-copying
  `dim.css` and drifting from it. The default palette is the `app/styles/
  pieces.css` `add piece` already writes (the two stay idempotent with each
  other); every other lands in `app/styles/themes/<name>.css`, recorded in
  `pieces.lock` under its registry path. Names resolve before anything is
  fetched, so an unknown one writes nothing and lists what is available; a
  locally modified copy is refused unless `--overwrite` is given; and a palette
  your `styles.css` already imports from the package
  (`@magic-spells/puzzle-pieces/themes/<name>.css`) is reported as wired and
  skipped — which also stops `add piece` copying `pieces.css` beside such an
  import. `puzzle add theme` with no name lists the palettes with per-theme
  install state, marking a copy that differs from the registry's
  `installed · outdated`. styles.css is still never edited: the `@import` and the
  `data-scheme` switch are printed (D3, D171). `add piece` prints a stale-theme
  hint when an existing `pieces.css` differs from the registry's, and a piece
  manifest may name the palettes it needs (`themes`) — `add piece` prints
  `puzzle add theme <names…>` for the ones the app has neither copied nor
  imported from the package.
- **Registry dependencies carry a version floor (D169).** A piece manifest's
  `dependencies` entry is now an npm install spec — `"@magic-spells/collapsible-content@^1.2.0"` —
  and `puzzle add piece` prints `npm install <name>@<range> …` instead of a bare
  package name, so a fresh app installs a component version that actually has
  the attributes the piece wraps. When two resolved pieces share a dependency at
  different floors the higher one wins and the package prints once. A bare name
  still parses and prints bare, so third-party registries on the old shape are
  unaffected; neither `registry.json`'s schema version nor `pieces.lock` changed.
  Every bundled piece manifest now pins the floor it needs.
- **puzzle-pieces: four palettes × three modes, shipped as CSS.** The theme
  files in `packages/puzzle-pieces/registry/theme/` are the single source of
  colour for every Puzzle app: `pieces.css` (the default palette — cool
  near-black with a navy tint and an indigo accent) plus `dim.css`, `warm.css`
  and `void.css`, each restating every token inside `[data-scheme='…']`. A
  third mode, **medium** ("soft dark": `color-scheme: dark`, grounds lifted to
  mid grey, type dimmed a stop), joins light and dark; `data-scheme` picks the
  palette and `data-theme` the mode, and both are unanchored so any element can
  scope a subtree. New package exports: `@magic-spells/puzzle-pieces/themes/
  {default,dim,warm,void}.css`, `…/appearance` (read / persist / apply
  `{ scheme, mode }`, `mode: null` follows the OS, legacy `mixed` reads as
  `medium`) and `…/pre-paint` (the inline anti-flash `<head>` snippet, whose
  `data-key` / `data-default-mode` / `data-default-scheme` also seed
  `appearance`'s storage key and fallback, so `boot()` keeps what it painted
  without a `configure()` call repeating them).
  `registry.json` gains `modes` and a `themes` array. Every palette × mode is
  held to WCAG 2.2 AA on every declared pair by `test/contrast.test.mjs`, and
  the four files are held to one identical token set by `test/themes.test.mjs`.
  The Sidebar piece gains `variant="rail"` (the shell roles `bg-rail`,
  `text-rail-ink`, `bg-rail-active`, `border-rail-edge`; the default `surface`
  variant is unchanged), and the pieces docs site is rebuilt as a frame / rail /
  panel shell with a live scheme × mode switcher and `/themes/*` panels (per-
  scheme colour cards from live computed styles, a 4 × 3 compare grid, a
  labelled shell mock and a pieces gallery). Token NAMES are unchanged from
  what Pyramid and Sites use today; adopting the package there is a follow-up.
- **puzzle-pieces: `appearance-picker` piece.** The palette + mode picker
  Pyramid and Sites each carried a copy of, as one controlled piece: theme
  cards that are live miniatures of the shell painted in each palette (scoped
  `data-scheme`), a Light / Medium / Dark / System radiogroup, and
  `@change({ scheme, mode })` for the app to persist through the `appearance`
  export. Its manifest names the palettes its cards offer, so
  `puzzle add piece appearance-picker` prints `puzzle add theme dim warm void`
  for the ones not yet installed. The pieces docs shell opens it from the rail's foot as a non-modal
  popover.
- **`puzzle init --typescript` scaffolds a TypeScript app (D54).** Answering
  yes to the TypeScript prompt, or passing the flag, used to add only a
  `tsconfig.json` to the JavaScript starter. Both templates now have a
  TypeScript variant: every component is `<script lang="ts">` with typed
  `data()`, props, events and lifecycle hooks; the modules are `.ts` — the
  `app/app.ts` entry, `routes.ts`, and the todos template's models; and
  `package.json` adds `typescript` `^7` plus a `check` script that runs
  `puzzle check`. Both variants pass `puzzle check` clean under the strict
  tsconfig on TypeScript 6 and 7. The JavaScript scaffold is unchanged byte
  for byte.
- **`app/app.ts` is a build entry.** `puzzle build`, `puzzle dev`, both
  prerender modes, `--fixtures` and `puzzle doctor` start from `app/app.ts`
  when it exists, otherwise `app/app.js`. An app with both fails with an error
  naming both files rather than picking one, and a `puzzle dev` session asks
  for a restart if its entry is renamed mid-session. `puzzle.config.js` stays
  JavaScript. The output is still `dist/app.js`.
- **`puzzle generate` writes TypeScript in a TypeScript app.** In a project
  with a `tsconfig.json` at its root, component, view and layout stubs are
  `<script lang="ts">` with typed props and a typed `data()` model, a model is
  `app/models/<name>.ts` with a typed fields interface and record type, a
  family's barrel is `index.ts`, and the model hint points at
  `app/models/index.ts`. A JavaScript app's stubs are unchanged byte for byte.
- **puzzle-pieces: 102 pieces.** New: `image-zoom` (a wrapper over
  `@magic-spells/image-zoom`), `split-text`, `hamburger` (a menu button with
  converge, twist and slide motion), and CSS-only loading motion — `spinner`
  variants and `shimmer-text`. The Sidebar piece gains a `collapsible` prop,
  and the command palette rides `dialog-panel`, so its scrim and panel fade
  both ways. The pieces docs site gains a mobile shell: a page pill that
  morphs into a bottom sheet.
- **A development warning for an `events` handler that gets the wrong `this`
  (D03).** The runtime calls every handler as `this.events.name(…)`, so a
  method-shorthand (`play() { … }`) or `function` handler runs with the events
  object as `this`: it compiled, then broke when the event fired. A view's first
  mount now warns, once per view class, for each such handler that uses `this`,
  naming the view and handler and the fix — write it as an arrow function,
  `play: () => { … }`. A shorthand handler that never touches `this` works and
  stays quiet. JavaScript and `<script lang="ts">` alike; production builds
  carry none of it.

### Changed

- **BREAKING: the display functions are the standard set (D174).** The
  functions PuzzleKit and Sites share mean the same thing in both — the same
  names, arguments and output — which changes what several built-ins print
  (the removals are under Removed):
  - `pluralize` prints the count **and** the word, the count in the viewer's
    locale: `{ pluralize(n, 'comment') }` → `3 comments`; the three-argument
    form stays for irregular plurals (`pluralize(n, 'person', 'people')`).
    Delete the separate `{ n }` in front of it.
  - `number_with_delimiter` follows the viewer's locale (`1.234,5` in de-DE);
    an explicit delimiter still forces one.
  - `date`, `time` and `datetime` share the presets `short`, `medium`, `long`
    and `iso`. With no preset, `date` is the medium date, `time` the short
    time and `datetime` the medium date with the short time.
    `date(v, 'short')` is date-only (`9/24/26`) — use `datetime(v, 'short')`
    for the old date-and-time stamp. The preset names `date`, `time` and
    `datetime` are retired; a literal unknown preset is a compile-time
    warning, and any unknown preset renders the default with a development
    error at run time. `iso` is RFC
    3339 in the viewer's zone (`2026-09-24`, `15:04:05-04:00`,
    `2026-09-24T15:04:05-04:00`), no longer a UTC `toISOString()`.
  - `capitalize` leaves the rest of the string alone (`iPhone` → `IPhone`);
    the old behavior is `capitalize(s.toLowerCase())`.
  - `currency` groups thousands and puts the sign first: `-$1,234.50`.
  - `percentage` takes the number as written (`percentage(12.5, 1)` →
    `12.5%`); a ratio is `percentage(ratio * 100)`.
  - `round` rounds half away from zero on the decimal value
    (`round(1.005, 2)` → `1.01`) and takes negative places
    (`round(1250, -2)` → `1300`); `currency` and `percentage` round the same
    way.
  - `escape` is an identity on text — the page shows `<b>`, not `&lt;b&gt;`.
  - `json` sorts object keys and prints `null` for a missing value, `NaN` and
    ±Infinity.
  - `truncate` counts code points, so an emoji is one, and its result never
    exceeds its length, ellipsis included.
  - `strip_html` is a quote-aware scanner that keeps a bare `<` (`1 <2`);
    `strip_newlines` removes `\r` as well as `\n`.
  - `currency`, `percentage`, `number_with_delimiter`, `compact_number` and
    `pluralize` print nothing for a missing value, `NaN` or ±Infinity, not
    `$0.00`, `0`, `NaN` or `Infinity`, and print negative zero as `0`.
  - `in_timezone` is standard: nothing in the expression language re-expresses
    an instant in another zone.

  The library is 19 standard functions both hosts ship — `escape`, `raw`,
  `newline_to_br`, `capitalize`, `truncate`, `strip_html`, `strip_newlines`,
  `pluralize`, `round`, `currency`, `percentage`, `number_with_delimiter`,
  `compact_number`, `json`, `date`, `time`, `datetime`, `in_timezone` and `t`
  (translations) — plus two PuzzleKit-only ones, `link` (the router) and
  `timeago` (it reads the clock at render).
  Apps register their own through the `formatters` config map, which keeps
  its name, and call them the same way. An app function registered under a
  standard name still wins, now with a development warning. The examples moved
  with it: blog's `pluralize`, chirp's and music's own `compact` →
  `compact_number`, stays' own `currency` → `currency(v, '$', 0)`, and todos,
  the scaffold todos template and stress → `datetime(v, 'short')`;
  typed-todos and the scaffold todos app drop their now-shadowing
  `pluralize`, and the DevTools panel its unused `json`. Scaffolded todos apps
  get the change with the next binary.
- **BREAKING: `raw` renders sanitized HTML, and `newline_to_br` renders real
  `<br>`s (D174).** `{ raw(post.bodyHtml) }` injects the value as HTML (0.7's
  `| raw` printed it as text), always through an allowlist sanitizer that
  runs identically in the browser and in `--hybrid`/`--static` prerender.
  Document markup, links and images are kept. `<script>` (with its contents),
  `<style>`, `<iframe>`, `<object>`, `<embed>`, `<svg>`, `<math>`,
  `<template>` and `<noscript>` are dropped, forms and unknown tags are
  unwrapped to their text, every `on*` handler and every `style` and `name`
  attribute is removed, and an `href`/`src`/`srcset` URL survives only when
  relative or `http(s)` (links also keep `mailto:`/`tel:`), with
  entity-encoded, mixed-case, control-character-prefixed and whitespace-split
  schemes caught. As in DOMPurify's defaults, `class` and `id` are kept — `id`
  verbatim, except on `<img>` (it would clobber properties of a `<form>` it
  lands in) and except one starting with `__` — and a link keeps
  `target="_blank"` (no other target), always with
  `rel="noopener noreferrer"`. `name` is never kept. Because `class` and `id`
  survive, content can use the app's CSS and can shadow an undefined global by
  id: for untrusted user HTML that is a UI-overlay and naming risk, not code
  execution (the agent skill describes the containment).
  `{ newline_to_br(note) }` escapes the value and emits a `<br>` for each CR
  LF, CR and LF. Each must be the **outermost call** of a **text**
  interpolation, with one argument: inside another call or a method chain, as
  an operand, in an attribute value, a component prop or a marker argument, or
  inside a raw-text element (`<script>`, `<style>`, `<textarea>`, `<title>`,
  `<noscript>`, `<xmp>`, `<iframe>`, …), the template does not compile (a
  positioned error). The compiler lowers the pair itself, so an app function
  registered as `raw` is never called from a template (a development warning
  says so) and no app function can inject markup. The markup renders as
  sibling nodes with no wrapper element and splits a run of text the way an
  element does. The node ships only in apps that use either function
  (`__PUZZLE_HAS_RAW_HTML__`), and the sanitizer only in apps that use `raw`
  (`__PUZZLE_HAS_RAW_SANITIZE__`): hello-world and todos did not grow, a
  `raw`-using app pays 2,318 bytes gzip, and a `newline_to_br`-only app 374.
  The shared conformance table carries the allowlist as 99 `raw` rows — rich
  text that must survive and an XSS corpus that must come out inert — plus 6
  `newline_to_br` rows, for Sites to run too.
- **Member access in a template never throws (D173 V4).** Every `.` and `[`
  step in a value expression — text, attributes and props, `{#if}`/`{#case}`
  headers, function and handler arguments, loop collections and keys —
  compiles to `?.`,
  so `{ user.address.city }` prints nothing when `address` is missing instead
  of sending the view to `errorView`. A path that exists evaluates exactly as
  before; writing `?.` yourself stays legal. A chain rooted at a handler's
  DOM `event` and `puzzle check` keep the author's spelling. A method call
  on a missing value is guarded the same way and prints nothing, with a
  development warning. A two-way bound
  `value={ profile.name }` whose `profile` is missing is inert until the record
  exists (it used to be reachable only by throwing): it never writes a stray
  top-level `name`. Cost: +34 B gzip on the todos example, nothing on
  hello-world.
- **`Object.keys` over a missing value, app functions in `puzzle check`,
  and a mistyped time zone.** `Object.keys(x)`, `Object.values(x)` and
  `Object.entries(x)` with `x` missing return `[]` instead of failing the
  view with a `TypeError` — the compiler passes `x ?? {}`, so any other value
  reaches them unchanged — and `{ Object.keys(settings).length }` prints `0`;
  `puzzle check` types an app function through a call rather than an index
  signature, so `{ myFn(x) }` no longer fails under
  `noUncheckedIndexedAccess` ("Cannot invoke an object which is possibly
  'undefined'") while the standard functions keep their signatures; and an
  `in_timezone` zone `Intl` rejects (`'America/New_Yrok'`, which passes the
  compile-time shape check) is a development error, once per zone, and
  still renders the date un-shifted.
- **BREAKING: a loop over something that is not a list runs zero times (D173
  V12).** A missing collection (`null`/`undefined`) loops zero times silently;
  any other non-array (a string, an object, a number) loops zero times with a
  development warning — so a `{#for}` over a string's characters stops
  iterating (loop over `text.split('')` instead). Range bounds truncate to whole numbers (with a development warning
  for a non-integer; a numeric string such as a route param's `'5'` is fine),
  and a missing or non-finite bound runs the range zero times. A range with two
  integer-literal bounds (`{#for 1...3}`) is folded at compile time. `loopItems`
  and `loopRange` are exported from the package root as compiler support,
  beside `listRows`.
- **BREAKING (edge case): one value-printing rule (D173 V6).** `NaN` and
  ±Infinity now print nothing instead of `NaN`/`Infinity`, and an object prints
  nothing instead of `[object Object]` — with a development warning naming the
  expression. That includes a `Date` — its development warning names `date()`,
  `datetime()` and `time()` — and any object with its own `toString` (a `URL`,
  a Decimal, a Temporal or Luxon value): format it or print a field instead.
  Negative zero prints `0`, in a plain interpolation and through every number
  function. Numbers otherwise print as JavaScript prints them, and a list still
  prints its items joined with `,`.
- **BREAKING (edge case): a list or object in a brace-only attribute (D173
  V9).** A list in a brace-only attribute is now a space-joined token list (it
  joined with commas) that drops `false` and every item that prints nothing
  (`null`, `undefined`, `''`, …), so the clsx idiom
  `class={ [active && 'on', 'btn'] }` writes `class="btn"` rather than
  `class="false btn"`. An object value omits the attribute with a development
  warning instead of writing `[object Object]`. A controlled `value={ list }`
  prints the same way. Text and quoted attributes keep the plain comma join, and
  a list passed as a component prop stays a list.
- **BREAKING (edge case): a slot is filled only when its content renders
  something (D173 V14).** A composition position — `<Children>`, `<Slot name>`,
  or a snippet stamp — now counts as filled only when the content supplied for
  it renders at least one node that is not whitespace-only text. A call-site
  `{#if}` that is false now shows the marker's fallback body, the way an empty
  `{#for}` already did, which gives the empty-state pattern for free:
  `<List>{#for …}…{/for}</List>` with `<Children>Nothing here yet</Children>`
  in `List`. A snippet stamp that renders nothing shows the fallback for that
  stamp, and a wrapper forwarding an unfilled position hands on its own
  fallback. Prerendered (`hybrid`/`static`) output matches. Only a caller whose
  content can render nothing, passed to a marker with a fallback, sees a
  change: a marker without a fallback passes its content through untouched, so
  siblings after it keep their DOM and state. When siblings follow a marker,
  keep its fallback to one root element — a fallback with a different node
  count than the content shifts those siblings, and they remount on each flip.
- **BREAKING: template whitespace follows one merged rule (D168, D173 V10).**
  A line break between text (or an interpolation) and an element now renders
  one space, in either order, as it does in HTML. Before, it was dropped, so
  prose wrapped around inline elements glued together: `tokens —` + newline +
  `<code>a</code>,` + newline + `<code>b</code>` + newline + `and more`
  rendered `tokens —a,band more` and now renders `tokens — a, b and more`.
  Indentation between two elements is still dropped, so stacked buttons and
  badges get no gap, and a parent's first- and last-child indentation is still
  dropped. `<pre>` and `<textarea>` bodies are now preserved exactly,
  descendants and interpolations included, instead of collapsed; the one
  newline directly after the start tag is dropped, as HTML's parser drops it,
  and prerendered pages print the same text the browser runtime mounts.
  **Upgrading:** a flex or grid item ignores the new leading or trailing space,
  so an icon + newline + label inside a flex button looks the same. In inline
  flow, the space is now visible; where an author added a margin to fake the
  missing space, drop the margin, or put the two on one line with no
  whitespace between them to keep them touching. A `<pre>` or `<textarea>`
  whose body was indented with the template now shows that indentation:
  dedent the body, or bind it (`{ code }`, `value={ text }`). Across the
  0.8.0 corpus (612 files), 131 files gained a space in 830 text runs, none
  lost one, and no `<pre>`/`<textarea>` body changed.
- **A record prop now refreshes its child when that record changes.** Records
  mutate in place, so a record passed as a prop was always reference-equal and a
  child displaying it only re-rendered when some *other* prop happened to differ.
  Every record now carries a render revision — the store's notification sequence
  for its last mutation — and a component's prop compare checks it against the
  snapshot the child stored when its props were last applied. `<TodoItem
  todo={todo}/>` refreshes on `todo.update(…)`, and on nothing else. The
  documented re-query idiom is unchanged and is still the answer for a *related*
  record's fields or a computed getter's inputs, which no revision can cover.
- **A `{#for}` row's event handler is identity-stable.** A handler capturing a
  loop variable (`@remove={ deleteTodo(todo) }`) used to compile to a fresh
  closure per row per render, which defeated the prop bailout for every child in
  the list. It now caches on the row and reads the current item when it fires, so
  one record edit in a 1,000-row list wakes one child instead of all of them.
  Handlers that read `data()` values keep their fresh closures — their captures
  genuinely change.
- **`{#for}` rows are cached between renders.** Each item-form loop keeps one row
  state per key and returns the row's previous vnode subtree unless that row's
  inputs changed; the patcher skips a returned-by-reference subtree outright.
  Keys, the shared sibling key namespace, mixed keyed/unkeyed pairing, leaving
  rows, out animations and FLIP all behave exactly as before. Range loops and
  loops inside a `<Snippet>` body are unchanged. A loop that did not run in a
  render — its `{#if}` was false, or its enclosing row was cached — rebuilds
  every row the next time it does, since the per-render root mask it consults
  says nothing about the renders it sat out; an `errorView` retry forces the same
  rebuild, so a failed child sitting under an untouched row is reached and
  remounted rather than left as a blank position. Controlled `value`/`checked`
  inside a cached row re-assert through `<Portal>` content and stop at an
  `island` element's children (the patcher never reconciles those, so replaying
  into one would reset a widget's own input), and a cached control reached
  through an ordinary patch — slot expansion clones the row vnode around it —
  re-asserts itself. Because one vnode object can now appear in both the
  outgoing and the incoming tree, a replaced position unmounts before it mounts,
  which leaves placement during a leave animation exactly where it was.
- **Static markup is allocated once.** A template subtree that cannot change is
  built once per view instance (or once per loop row) instead of on every render
  — except inside a `<Snippet>` body or a non-lowered loop body (a range
  `{#for}`, or an item loop whose explicit `key=` reads render state and so kept
  `.map`). Those own no row scope, so a cached subtree there would be one vnode
  shared by every iteration and mounted at N DOM positions; for the same reason
  no loop nested inside one is lowered to a list block either.
  An `island` element's **static** children array goes a little further: because
  D44 seeds it once at mount and the seed is identical on every mount, the whole
  array is built once at any size, with no three-vnode threshold. A DYNAMIC
  island seed is still rebuilt every render — `??=` is per view instance, while
  D44 re-seeds an island from the template on a key-reset or hide/show remount,
  so caching one would display the first render's values forever.
- **Contract worth knowing: assigning a field directly on a record
  (`todo.title = 'x'`) is not observed.** It never notified anything before
  either — nothing re-rendered for it — but row caching now makes that explicit.
  Mutate records through `update()` or a store path. Plain objects and arrays are
  never cached (they can be mutated in place, so their rows rebuild every render
  as before), and a loop body that reads a relation, a computed getter, or a path
  deeper than one level off the item never caches its record rows.
- **An app function must be a pure function of its input.** Row caching
  relies on it: a cached row does not re-run its calls, so a function that
  reads the clock or any other ambient value would freeze its output. The
  built-ins that do (`timeago` today) are known to the compiler and make the
  site re-evaluate every render; an app function is pure by contract. A
  template reaches no mutable global and cannot reach the view through `this`,
  so a relative time is `timeago(at)` and any other ambient value is computed
  in `data()`.
- **BREAKING (edge case): new reserved names.** A compiled view uses
  `__lists`, `__c`, `__dirty`, `__rgen` and `__propRevs` on the instance and
  `__roots` on the class; a template with an item-form `{#for}` also declares `__L0`, `__L1`, … at module scope and imports
  the list runtime as `__l`. Binding `__l` or one of the `__L<n>` names in a
  `<script>` is a positioned compile error, the way binding `ViewNode` already
  is. The instance names join `__h`/`__ref`/`__bind` as names a component must
  not define. A file that emits a `.map` item loop or a range loop also imports
  the loop guards as `__e` / `__r` (D173 V12), which are reserved the same way.
- **The update notice never waits on the network (D76).** `puzzle build` and
  `puzzle dev` print "a newer version is available" from a cached answer and
  never fetch in-process. When the cache is over an hour old, the CLI re-execs
  itself as a detached background helper that refreshes it with a 3 s budget, so
  a new release shows up on the next run after it lands rather than a day later,
  and a slow or offline registry cannot add a millisecond to a build. A failed
  refresh backs off for 15 minutes; cache writes are atomic so parallel builds
  cannot corrupt each other. The gates are unchanged: TTY only, skipped under
  `CI` and `PUZZLE_NO_UPDATE_CHECK`, registry overridable with `PUZZLE_REGISTRY`.
- **puzzle-pieces: the `@magic-spells/morph-engine` floor is `^0.4.2`** for
  date-picker, emoji-picker and emoji-picker-simple (D169). 0.4.1 stops the
  morph blob painting a white hairline border on dark themes.
- **puzzle-pieces: `tabs` owns the gap between the strip and the panel.** The
  Tabs root is now a flex column with a default `gap-4` in every variant; it
  has zero specificity, so any `gap-*` on the root replaces it. `<tab-panel>`
  is an inline custom element, so the old docs' `pt-4` on each panel never
  moved it — now that panels lay out as blocks it would, so drop `pt-*` from
  panels copied from older docs. A side-by-side (vertical) layout adds
  `flex-row` to the root. New `variant="buttons"`: separate outline buttons,
  the active one filled brand. The underline focus ring is now inset, so the
  list's `overflow-y: hidden` no longer clips it.
- **Docs: the Quick Start is `npm install -g @magic-spells/puzzle` then
  `puzzle init`.** The unpublished `create-puzzle-app` wrapper is retired
  (D77).
- **`{#raw}` bodies no longer break section splitting.** The section splitter
  skips a `{#raw}…{/raw}` span the way it skips comments, so a raw body whose
  braces do not balance and whose text holds an apostrophe or backtick (a code
  sample with `// it's`) no longer fails with "missing `</puzzle-view>`", a
  literal `</puzzle-view>` inside a raw body is legal, and a 40 KB raw block
  splits in under a millisecond instead of seconds. Alongside it: HTML void
  elements need no closing tag (checklist item 17), a second `{:else}` is
  reported at the stray one rather than at the block, and a `{#svg}` file may
  start with a UTF-8 byte-order mark.

### Removed

- **BREAKING: formatter pipes (D176).** A template expression has no `|`: the
  value is a function's first argument (`{ currency(price) }`), a chain nests
  (`{ truncate(capitalize(title), 40) }`), and a `|` anywhere is a positioned
  compile error at the pipe that says to write `name(value)`. There is no
  bitwise OR either; `||` is logical OR. The table in Upgrading from 0.7
  (item 1) maps every 0.7 spelling.
- **BREAKING: the list functions `sort`, `where`, `map`, `uniq`, `reverse`,
  `compact`, `first` and `last` (D174).** Shape a list with array methods —
  `items.toSorted((a, b) => a.rank - b.rank)`, `items.filter(i => i.done)`,
  `items.map(i => i.name)`, `items.at(0)`, `items.at(-1)` — or in `data()`.
  For a short count, `compact_number` replaces `compact`. A call that still
  names one passes the value through and, in development, logs what replaces
  it. (Sites keeps list functions as a Sites-only addition.)
- **BREAKING: `noescape` (D174).** Print the value with a plain interpolation,
  or use `raw` for HTML you mean to render. Development logs the replacement.
- **BREAKING: `size`, `plus`, `minus`, `times`, `divided_by`, `modulo`,
  `default` and `split` (D176).** Each duplicated something the expression
  language has: a count is `.length`, arithmetic is `+ - * / %`
  (`{ currency(price * qty) }`), a fallback is `??` (`{ name ?? 'Anonymous' }`),
  and a string splits with `.split()`. A call that still names one passes the
  value through and, in development, logs the replacement.
- **BREAKING: `upcase`, `downcase`, `trim`, `strip`, `replace`, `join`, `abs`,
  `ceil` and `floor` (D176).** A JavaScript method or `Math` global says each:
  `.toUpperCase()`, `.toLowerCase()`, `.trim()` (for both `trim` and `strip`),
  `.replaceAll(a, b)` (or `.split(a).join(b ?? '')`, which is what `replace`
  did — `.join()` with no argument joins with `','`), `.join(', ')` (the old default separator; `.join()` alone joins with
  `','`), `Math.abs()`, `Math.ceil()`, `Math.floor()`. `round(v, places)`
  stays. A call to one reaches the unknown-name guard, which names the method
  in development, and the names are gone from `LibraryFunctions` in the types.

### Fixed

- **A snippet that declares a subset of a marker's arguments no longer warns.**
  Declaring fewer params than the marker hands over was always legal (D166),
  but the development shape warning demanded an exact match, so
  `<Snippet fits="day" date day>` against a marker handing over five values
  logged "the shapes don't match". It now warns only for a declared param the
  marker does not hand over.
- **`puzzle check` types library calls as the public types do.** `t`'s
  variables may be any object or `null` — `t('greeting', user)` with an
  interface-typed or class-instance `user` was rejected for lacking an index
  signature — and `date`, `time` and `datetime` take a list of locales and
  only the four presets. A test now fails if the check's signatures and
  `LibraryFunctions` in `types/index.d.ts` disagree.
- **`puzzle check` supports TypeScript 6**, which rejected the generated config's `baseUrl` and `node` resolution as
  deprecated. On TypeScript 6 and 7, an app with no `tsconfig.json` is no
  longer checked with `strict` on by default (`'__d.stats' is possibly
  'undefined'` in a plain-JavaScript app). On TypeScript before 6, an app
  tsconfig with `module: "nodenext"` or `"node16"` no longer fails with
  TS5109.
- **`puzzle check` keeps the app's `paths` aliases.** An import through an
  alias from the app's `tsconfig.json` (`~/*`) reported "Cannot find module";
  the app's own entries are now merged beside `@/*`, with comments and
  trailing commas in the config tolerated. `@/*` always points at `app/`, as
  it does in the build. Aliases inherited through `extends` are still not
  read.
- **`puzzle check` no longer reports an arity error on a JavaScript
  handler.** `@click={ play(event) }` against `play: () => {}` in a
  plain-JavaScript component reported "Expected 0 arguments, but got 1" —
  on DOM events and component callback props alike — though the call is
  legal JavaScript and the documented form. A JavaScript component's
  handlers now take any arguments, and handler names are now checked: a
  misspelled one is reported, where before it passed. A JavaScript
  component's template handlers must therefore be declared in its `events`
  field — one attached at runtime (`this.events.play = …` in the
  constructor or `created()`) is reported. Argument expressions are still
  checked, and a `lang="ts"` component's handler calls stay fully checked.
- **A component class may have a non-ASCII name.** `export default class
  Übersicht`, `class 概要` and `class Straßenkarte` now compile, and a file
  named `Übersicht.pzl` derives that class name. The script scanner that finds
  the class was ASCII-only: a name starting with a non-ASCII letter was
  reported as an anonymous class, and a name with a non-ASCII letter after an
  ASCII start (`Straßenkarte`) was silently truncated to `Stra`, so the
  compiled module crashed on load; `puzzle check` misread the same names. The
  `__d.` collision scan and the expression lexer now share one set of
  JavaScript identifier rules (`jsident.IsIDStart` / `IsIDContinue`).
  Component tags take the same names (`<Straßenkarte/>`, `<概要/>`,
  `<Frame.Übersicht/>` — any tag not starting with an ASCII lowercase letter
  is a component), and a class name the compiler cannot read whole (a `\u`
  escape, or a letter newer than its Unicode tables, like the `・` in
  `データ・一覧`) is a compile error instead of a truncated name.
- **An `errorView` retry remounts a failed child under a reused element.** A
  failed child inside an element the parent reused (`<Card><div><Widget/></div></Card>`,
  or `<li><Widget/></li>` in a cached row) stayed blank after a retry, because
  the patcher short-circuited the unchanged subtree; the retry now walks it.
- **The number functions print nothing for `NaN` and ±Infinity.** `currency`,
  `percentage`, `number_with_delimiter`, `compact_number` and `pluralize`
  printed `NaN` or `Infinity` for `0 / 0` or `120 / 0`.
- **Negative zero prints `0`.** `pluralize(-0, 'day')` printed `-0 days`, and
  the locale number path printed `-0`.
- **`/testing` i18n handles restore the formatter locale and `<html lang>`.** A
  `mountView` or `createTestApp` with an `i18n` option leaked its locale into
  the next test; `destroy()`/`unmount()` now restore both.
- **The usage scan prunes `dist`, `build` and `vendor` only at the project
  root.** A first-party `app/components/vendor/` folder was skipped, which
  compiled `raw`, its sanitizer and its functions out of a component the app
  renders.
- **A slot's fallback body is built only when the slot is empty (D141).** A paired
  marker's fallback used to be evaluated on every render, even when a snippet
  or call-site content filled the position, so its expressions ran for nothing
  and the 0.8 value-printing check warned about content that never showed —
  a VirtualList whose rows a `<Snippet>` stamped logged
  `object template value for "row.item"`. The fallback now compiles to a lazy
  body that runs only when the position is unfilled, in the browser and in
  prerendered output, and a filled slot now renders faster. What a slot shows
  is unchanged. The one visible difference is that a fallback's side effects
  (a function call, a development warning) no longer happen while the slot is
  filled. Fallback code now runs during slot expansion, not in `render()`, but a
  throwing fallback still fails only its own component.
- **Prerendered pages anchor their injected scripts on the shell's last
  `</body>`.** A `</body>` inside a shell comment or an inline script string
  used to capture the static data island and the page module (and, with
  translations, the locale island), so the page never booted.
- **A project with no installed runtime gets a clear error.** `puzzle build`
  and `puzzle dev` check for `@magic-spells/puzzle` before bundling and print
  the install command for the nearest lockfile (`npm install`, `pnpm install`,
  `yarn install` or `bun install`; a monorepo's workspace-root lockfile
  counts), instead of an esbuild resolver error. This matters for a globally
  installed CLI run in a fresh checkout.
- **An `{#if}` condition that is itself a ternary works** (broken since the first release).
  `{#if mode === 'edit' ? canEdit : canView}` crashed the render in block form
  and printed `class="x true"` inline.
- **`\{` and `\}` work in a quoted attribute value** (broken since 0.7.0). A
  lone `title="\{"` failed to compile, and `title="\{" data-x="}"` swallowed
  the next attribute.
- **Division after a non-ASCII name, a trailing-dot number or a field named
  `of` works** (broken since 0.7.0, which had the same scanner).
  `{ 金額 / 2 }`, `{ café / 2 }`, `{ 5. / 2 }` and `{ of / 2 }` failed with
  "unclosed '{'" in every template position: text, attribute values, block
  headers, arrow bodies and call arguments. A `<script>` holding
  `const half = 金額 / 2; const s = "it's";` failed with "missing </script>".
  The brace scanner took the `/` for the start of a regular expression and read
  past the closing brace.
- **A static page keeps a locale switch made from `mounted()`.** The switch
  was dropped, leaving the prerendered language on screen under the new locale.
- **A static locale switch that fails no longer leaks views.** Every view
  already built for the new page is destroyed, store subscriptions included.
- **Static entry slugs never collide.** Routes such as `/`, `/index` and
  `/index-2` shared an entry file, so a page mounted the wrong view.
- **A plural category defined twice in a locale file fails the build**, like
  any other duplicate key, instead of silently dropping the later value.
- **A locale file saved with a UTF-8 byte order mark loads.** Windows editors
  write one, and the build rejected the file as invalid JSON.
- **`setLocale` no longer drops an in-flight `replace()` or Back.** A switch
  landing while one loaded rebuilt the old page over it: `setLocale('es');
  router.replace('/about')` ended on the old page. The rebuild now waits for
  any navigation still loading, as it already did for a push.
- **A script embed finds its locale files.** Hash and memory routing resolved
  them against the host page (a 404, so `mount()` rejected); they now resolve
  next to `app.js`, with or without `build.splitting`. Memory routing no
  longer writes `<html lang>`, since it takes no document-level side effects.
- **An inner `{#for}` key reading an outer loop variable named `event`
  compiles.** `{#for event in events}…{#for a in event.attendees}<li key={
  `${event.id}-${a.id}` }>` failed with the `event`-as-data error whenever a
  handler in the template used the DOM `event`.
- **The development hint for a removed `noescape` says to print a plain `{
  value }`.** It said "use raw", which renders HTML; 0.7's `noescape` printed
  text.
- **`Model.validate(data, { fields })` is typed.** The static `validate`
  already took an options bag limiting the check to named fields; the
  declaration now includes `options?: { fields?: readonly string[] }`.
- **The lowercase `<children/>` and `<slot name>` errors no longer cite
  "since v1.64"**, a spec revision that was never a release. They read "the
  default marker is spelled <Children/> (D134)" and "named slots are spelled
  <Slot name="…"/> (D134)".
- **The published types match what the runtime exports.** A new check
  (`npm run test:runtime-types`, in CI and `release:prep`) type-checks the
  JavaScript runtime from its JSDoc and compares every package export with its
  declaration. It found three declarations that promised more than the runtime
  gives:
  - `PuzzleView.events` is optional: the base class has none, so a view that
    declares no handlers has no `events`. `puzzle check` now reports a template
    handler on such a view, which would throw when the event fired.
  - `@magic-spells/puzzle/router-modes` no longer declares a
    `puzzleRouterModeBrand` export. It is a type-only brand, and importing it
    gave `undefined`.
  - `installFakeAnimate().animateCalls` records the options argument as it was
    passed: `number | KeyframeAnimationOptions | undefined`.
- **The fixtures mock serves an adapter verb that fetches an absolute URL, a
  `URL` or a `Request`.** With fixtures installed, `loadMany: (fetch) =>
  fetch(new URL('/api/todos', location.origin))` on a mocked model threw
  `url.startsWith is not a function`, and an absolute URL string got a 404
  under the default relative `apiURL`. The mock now resolves the request
  against the page and routes it by path, like the relative spelling.
- **The Prettier plugin honors `endOfLine: "crlf"`.** Under `crlf`, or
  `auto` on a CRLF file, every `<script>` and `<style>` body line ended
  `\r\r\n`: each format changed the file again, and a multi-line template
  literal's value changed. The bodies now get the line ending once, like
  the rest of the file; `lf` output is unchanged.
- **puzzle-pieces:** phone-width overflow in Toolbar, Pagination, the
  DataTable footer and the Code buttons; `split-panel`'s `snap` no longer
  collapses every release to 0.
- **puzzle-devtools:** the panel connects when DevTools is opened after more
  than 500 events (a 1,000-row list) or closed and reopened on the same page.
  Both showed "No Puzzle app detected" until a reload; the page hook now keeps
  the latest `hello` and app-mounted/unmounted outside its ring and re-sends
  them on every attach.
- **eslint-plugin-puzzle: an import used only as a template tag is no longer
  reported unused.** The new `puzzle/uses-template-components` rule, on in
  `recommended`, marks every component tag (`<Card>`, `<Élan>`, the root
  `Frame` of `<Frame.Header>`) used, like `react/jsx-uses-vars`. Only markup
  counts: a tag inside a comment, `{#raw}`, attribute value or string is not a
  use. A `const` read only inside `{ … }` is still reported: template
  expressions read view data, not `<script>` bindings.
- **eslint-plugin-puzzle: autofix no longer corrupts a file that starts with a
  byte-order mark.** Every fix landed one character early.
- **eslint-plugin-puzzle: `recommended` no longer parses `<script lang="ts">`
  as JavaScript** (a fatal parse error on every TS file). TS blocks are linted
  when a TypeScript parser covers them; the new `puzzle.configs.typescript`,
  added after `tseslint.configs.recommended`, gives them the setup the JS
  blocks get. The README's "extra rules" example targeted `**/*.pzl`, which
  never reaches the `<script>` body; it now uses `**/*.pzl/*_scripts.js`.
- **A render or `afterUpdate` throw at the end of a skeleton `min-duration`
  hold reaches `onError` and the error view.** The held swap runs on a timer,
  so the throw escaped as an uncaught exception and left the skeleton on
  screen. It now reports as phase `mount` and the error view replaces the view
  in place, as it does without a hold. (Pre-existing since before 0.7.0.)
- **A `<script>` whose string or regex runs past `</script>` points at where
  it starts.** The compiler reported "missing `</script>` for `<script>`" at
  the tag. It now reports the line and column where the string or regex
  began, and says to brace the body when a regex follows an unbraced
  `if`/`while`/`for` (`if (text) /["']/.test(text);` reads the `/` as
  division, so the quote opens a string). The eslint and prettier plugins
  keep their own message. (Pre-existing.)
- **`puzzle dev` started from a differently-cased path rebuilds Tailwind on
  stylesheet edits.** On a case-insensitive volume (macOS by default),
  starting the server from `~/code/app` when the folder is `Code` handed the
  `tailwindcss --watch` child paths that never matched its file events, so an
  edit to an `@import`ed CSS file was never picked up. The dev server now
  spells the app root as the disk stores it before deriving any path or
  starting any watcher. (Pre-existing.)
- **`puzzle dev` live reload no longer hangs the browser with many tabs
  open.** Every dev tab held its own reload stream, and a browser allows six
  HTTP/1.1 connections per host, so with about six tabs open every further
  request queued forever: a reload left the old page frozen and the new one
  "(pending)". The tabs on one dev server now share one stream. A tab elected
  with the Web Locks API holds it and relays reloads and build errors to the
  rest over a `BroadcastChannel`; when that tab closes, the next one takes
  over. A page closes its stream before it reloads. Where either API is
  missing (an insecure origin such as a LAN IP), each tab streams directly as
  before. (Pre-existing.)
- **A `puzzle dev` reload always runs the newest bundle.** The dev server
  sent `app.js` and the other built files with a one-second `Last-Modified`
  and no `Cache-Control`, so the browser could keep the older bundle after two
  rebuilds inside one second. Every response the dev server serves from
  `dist/` now carries `Cache-Control: no-store`. (Pre-existing.)

## 0.7.0 — 2026-09-09

### Added

- **Component families: dotted component tags and a barrel convention (D167).**
  Related components import as one unit and invoke with dot notation:

  ```html
  <script>import Frame from '@/components/Frame';</script>

  <Frame><Frame.Wrapper><Frame.Content>…</Frame.Content></Frame.Wrapper></Frame>
  ```

  A capitalized tag is now validated as `Ident('.'Ident)*` with each segment
  `[A-Za-z_][A-Za-z0-9_]*`. That is a bug fix as much as a feature: the tag text
  has always been emitted verbatim as the ViewNode tag expression, so
  `<Frame.Wrapper>` already compiled to `new ViewNode(Frame.Wrapper, …)` — but
  nothing validated the name, and a capitalized `<Frame-x>` or `<Frame.>`
  compiled cleanly into syntactically broken JavaScript. Those are positioned
  compile errors now, as is a dotted name rooted at a reserved composition
  marker (`<Slot.Foo>`). Lowercase tags are untouched: custom elements with
  dashes and namespaced SVG keep working, and `{#raw}` bodies still take any
  tag literally. Codegen is unchanged — a dotted tag resolves lexically against
  module scope at runtime, with no registry and no import inspection.

  The family itself is a convention, not a mechanism: a directory of `.pzl`
  files (still strictly one class per file) beside a plain JS `index.js` that
  re-exports the members and hangs them off the root with
  `export default Object.assign(Frame, { Wrapper, Content })`, so both
  `import Frame` and `import { Frame, Wrapper }` work.
  `puzzle generate component Frame --family Wrapper,Content` scaffolds the
  directory, one component stub per member, and the barrel. Member names are
  validated (PascalCase, no duplicates, no collision with the root, no marker
  names), `--family` on a non-component type is an error, and the scaffold is
  all-or-nothing — a collision without `--force` writes nothing, while
  `--force` rewrites the family's own files and leaves everything else in the
  directory alone. Without `--family`, `generate component` is unchanged.

- **`puzzle add piece` installs compound pieces.** A piece manifest whose
  `files` entries carry a directory (`"NavigationMenu/Item.pzl"`) is a D167
  family: the members are copied **path-preserving** under the manifest's
  `targetDir`, intermediate directories are created, and `pieces.lock` keys each
  member by its full app-relative path. The directory in `files` is the only
  signal — no new manifest field, no registry schema bump. Manifest paths are
  now validated as clean relative slash paths (no `..`, absolute, `./`,
  backslash, or empty segments), rejected by piece and entry name before
  anything is written; the overwrite pre-flight stays all-or-nothing and names
  the full nested path of a conflict.

- **`puzzle check` type-checks `.pzl` files with the app's own TypeScript
  installation (D165).** The command emits virtual files under
  `.puzzle/check/src/`, runs the app's own
  `node node_modules/typescript/bin/tsc --noEmit` — the same invocation on every
  OS, with no platform shell in the way — and maps
  diagnostics back to authored `.pzl` bytes. TypeScript scripts are checked
  byte-for-byte; JavaScript components use an unchecked script mirror plus a
  checked template wrapper so ordinary JS is not silently promoted to
  `checkJs`. The generated tsconfig defends against hostile app settings and
  switches shape for TypeScript 7 after probing `tsc --version`; the feature
  uses the stable CLI protocol, not TypeScript 6 APIs or Volar. Every
  expression the compiler emits is checked, including marker arguments
  (`<Slot name="row" user={ user }>`) and `<Snippet>` bodies, whose declared
  parameters shadow the caller's data exactly as codegen scopes them.

- **Snippets pass a template that a component can stamp repeatedly with data
  (D166).** The caller declares parameters as bare attributes and optionally
  routes by `fits`; the component supplies each stamp's values by name:

  ```html
  <UserList><Snippet fits="row" user>{ user.name }</Snippet></UserList>
  {#for user in users}<Slot name="row" user={ user } />{/for}
  ```

  Each stamp gets fresh vnodes, while the snippet function travels through the
  children channel so it does not defeat component-prop shallow comparison.
  Development warns about argument-shape mismatches; `<Children>`, `<Slot>`,
  `<Snippet>`, and `ref=` inside a Snippet body are compile errors — a snippet
  body is a composition **leaf**, so that includes a `<Snippet>` on a component
  invocation nested inside the body. Nest by extracting: move that invocation
  and its snippet into their own component, whose template declares the marker
  at top level. (`<Portal>` relocates DOM rather than declaring a composition
  position, so it stays legal there.) Snippets forward through wrappers by the
  same implicit rule D71 already applies to plain content: a bare `<Children/>`
  inside a nested component invocation carries the caller's snippets along with
  the default content, transitively through a wrapper chain, so a
  `<Snippet fits="day">` handed to `DatePicker` reaches `Calendar`'s `day`
  marker uninvoked. An args-bearing marker stamps locally and never forwards; a
  wrapper may do both. `__PUZZLE_HAS_SNIPPETS__` leaves non-users
  at zero bytes and costs users about 48–60 B gzip (roughly 50 B).

- **The playground has a parser-and-codegen WebAssembly compiler core (D164).**
  The tooling-only `js/wasm` command exposes the real template diagnostics,
  generated JavaScript, scoped CSS, warnings, and errors through a bounded
  worker protocol. It deliberately omits bundling, asset resolution, and
  TypeScript transformation, and adds no app/runtime surface.

- **Route views and layouts can load on demand with `lazy()`.** Wrap a dynamic
  import such as `view: lazy(() => import('./views/Admin.pzl'))` to defer that
  class until its route passes guards. A matched route's lazy views and layout
  resolve in parallel before construction and `data()`; successful loads are
  shared and cached, and the current view remains mounted while they load — no
  separate loading UI or skeleton path is introduced. Failures leave the
  current URL and DOM intact and can be retried through the existing navigation
  error path. With
  `build.splitting: true` each import can become a chunk; splitting-off and
  static builds inline the same lazy modules and keep their runtime/prerender
  behavior. `examples/blog` splits its whole `/settings` section this way.
  An app that never calls `lazy()` does not pay for the feature: the build's
  usage scan (D89) sets `__PUZZLE_HAS_LAZY__` false and the resolver
  tree-shakes out, worth ~0.6 KB gzip off every lazy-free SPA. Detection now
  reads the app's `.js`/`.ts` modules as well as its templates, since `lazy()`
  is called from `routes.js` — as always the scan skips `node_modules` and
  build output, and a marker that reaches the route table anyway fails loudly
  at route-compile time rather than mounting as if it were a view class.

- **Windows x64 CLI binaries.** `npm install @magic-spells/puzzle` on Windows
  now resolves a real `puzzle.exe` instead of failing with "no prebuilt CLI
  binary available for this platform". A fifth platform package,
  `@magic-spells/puzzle-win32-x64`, joins the four existing ones as a pinned
  `optionalDependency` of the root package, and the bin shim resolves
  `bin/puzzle.exe` through it. Windows-on-ARM runs the x64 binary under
  emulation, so there is deliberately no `win32-arm64` package. `puzzle upgrade`
  learned the same spelling — the platform package is keyed the way Node spells
  the platform (`win32`), not the way Go does (`windows`), which is what it had
  been deriving the name from.

  CI gained a `windows-latest` job that runs the compiler's Go suite and then
  scaffolds and builds a real app with the Windows binary, so the target is
  verified on every push rather than at release time.

  One deliberate gap: the interactive keyboard controls in `puzzle dev` (the
  single-key restart/quit shortcuts) are Unix-only and are silently absent on
  Windows. The dev server, watcher, rebuilds, and live reload all work; only the
  keystroke shortcuts do not. Use Ctrl-C to stop the server.

- **`output: 'static'` pages carry the build's read state (D161).** Each
  prerendered page already ships its records in a `data-puzzle-static-data`
  island; it now ships what the build *learned* beside them, so `mountStatic`
  does not refetch every collection and re-404 every id the build already
  settled. A second inline island follows the record island immediately:

  ```html
  <script type="application/json" data-puzzle-static-read>
  {"v":1,"complete":["post","user"],"absent":["post 999"]}
  </script>
  ```

  `complete` is the collection-complete type names; `absent` is the identities
  the build confirmed missing, spelled `"<type> <recordKey>"`. The kernel
  hydrates records **first**, then the read state, and drops any absence whose
  record turned out to be present — a build that 404'd an id another page later
  supplied cannot suppress a live read. The envelope is versioned so an older
  kernel rejects a newer one rather than misreading it, and it is **omitted
  entirely** when the page settled nothing, so an adapter-less build emits the
  same bytes it did before the envelope existed. `output: 'hybrid'` transfers
  nothing new by design: its SPA takeover re-runs `data()` as a fresh session.

- **HMR preserves read state across a dev reload (D161).** The dev-state
  snapshot carries the collection-complete set and the negative cache along with
  the records, so editing a template does not re-issue every collection load the
  session had already settled. In-flight promises are never carried — an
  unresolved miss simply refetches after the reload — and app persistence stays
  records-only.

### Changed

- **Runtime size cleanups.** Five behavior-preserving cleanups take the
  production bundles from 21.9 KB to 20.8 KB gzip (hello-world) and from
  24.8 KB to 23.8 KB (todos), about 4.8% — so 0.7.0 lands at 20.8/23.8 against
  0.6.0's 19.6/22.7, the settle loop and this release's other features net of
  the cleanups. The last ungated warn-once
  diagnostics (animation specs, scroll-trigger options, null and duplicate list
  keys, the relationship setter) now sit behind the `__PUZZLE_DEV__` probe, so
  their message strings, once-state, and the per-patch duplicate-key
  bookkeeping tree-shake out of production; the Store's dev-only schema
  assertions moved from class methods, which esbuild never removes, into one
  module function; three `new Router()` config errors keep their diagnosis in
  production and build their how-to-fix tails only in development; six copies
  of the fire-and-forget refresh try/catch in `PuzzleView` collapsed into one
  `#refreshContained`; and the browser resolves only `title` per navigation
  instead of walking the chain for all four head fields, which stay SSG-only.
  Development output is unchanged. The one visible difference: under
  `build.dropConsole: false`, those five warnings no longer print in a
  production build, the posture every other runtime diagnostic already had.

- **BREAKING: tracked `findOne`/`findMany` fetch what the store is missing
  (D161).** Reading server data no longer needs any loading code. Inside a
  view's `data()`, a find that misses returns its local value and queues a
  fetch; the view does **not** commit that pass. Puzzle re-runs `data()` behind
  the batch and commits the first pass whose reads all came up warm, so `data()`
  keeps reading like plain synchronous code:

  ```js
  data(params) {
    const store = this.ctx.store;
    const post = store.findOne('post', params.id);
    const author = post ? store.findOne('user', post.authorId) : null;
    return { post, author };
  }
  ```

  Deep-linked into an empty store that settles in three rounds — miss the post,
  get the post and miss the author, get both — and renders once, fully
  populated. Dependent reads resolve on their own; nothing declares an order.

  The contract that makes this usable is that **a committed `null` means the
  record does not exist**, never "still loading", so `{#if post} … {:else} Not
  found` needs no companion `loaded` flag. Everything else follows from
  protecting it:

  | Read | Behavior |
  |---|---|
  | Tracked hit | synchronous return, no request |
  | Tracked miss, resolvable read verb | local value + queued fetch, deduped by identity |
  | Tracked miss, identity known absent | `null`, no request |
  | `findMany` on a collection-complete type | pure local; `{ filter }` is always local |
  | No `/adapter` capability, or no resolvable verb | pure local — exactly the 0.6.0 behavior |
  | Outside `data()` (handlers, model methods) | pure local snapshot, never fetches |
  | `belongsTo`/`hasMany` getters | local lookup, never fetches |

  A miss faults only when D158 dispatch resolves a read verb — model function,
  app default, or endpoint-generated REST — so `findOne` needs a `loadOne` and
  `findMany` needs a `loadMany`. Local-first apps are untouched: no capability,
  no endpoint, no verb, no request. Fixture-driven apps fault exactly like
  production — the mock intercepts at the `_network` seam, so a tracked miss is
  served from the mock collection and a mock 404 exercises the negative cache
  for real. Relationships
  deliberately never fault (a 50-row list must not become 50 GETs); when a view
  needs a related record that may be missing, it adds one more tracked find on
  the foreign key, and `post.author` then resolves off the warm store.

  Only a framework-normalized 404 becomes a committed `null`. Network failures,
  5xx, 401/403, and malformed bodies reject the run through the normal
  navigation-failure / `errorView` path and poison no cache. Ten settle rounds
  without converging **throws**, naming the view and the last round's request
  keys — never a partial commit, which would make `null` ambiguous again.

  Caching a migrating app should know about: a type is collection-complete only
  after a **successful no-options** collection load (an empty array counts), so
  `loadMany(type, options)` — including `{}` — stays partial and accumulating;
  absent identities go in a never-persisted 1000-entry LRU and clear the moment
  the identity arrives again by any path (create, upsert, load, hydration, save
  reconcile, primary-key adoption), except a response from a read that was
  already in flight when the record was removed, which is dropped instead (see
  Fixed); removing a record by any path — a confirmed
  `record.delete()` or a local `record.destroy()` — records that identity absent,
  so an optimistic delete cannot fault the row straight back in; and explicit
  `store.loadOne` bypasses
  the negative cache, which makes it the force-refresh escape hatch. Only the
  automatic fault path requires the response to carry the requested primary key
  (a mismatch there would re-request the id every settle round); an explicit
  `store.loadOne` is one-shot and upserts whatever record the server returns, so
  `store.loadOne('post', 'my-slug')` against a slug-resolving endpoint works.
  `data()`
  now runs however many times the waterfall needs, so keep it a pure derivation.

  The eager-seed idiom is retired. The 0.6.0 advice — seed whole collections
  after `mount()`, and *never* load inside `data()`, or the upsert's own
  notification loops the view — is what this replaces; the loop discards each
  intermediate pass's subscriptions, so the cycle it warned about cannot form.
  A leftover seed still works (it marks the types complete, and the views that
  follow read a warm store), so migration is deletion at your convenience, not a
  breaking edit. Calling `store.loadOne`/`store.loadMany` from inside a tracked
  `data()` run warns once in dev and points at `findOne`/`findMany`.

  Prerendering fetches at build time through the same loop: a request failure
  fails the build naming the route, `beforeRequest` runs in the build context,
  and `prerender: false` is still the opt-out. Skeletons are unchanged — every
  settle round counts as one load, held by the existing `min-duration`.
  Deliberately deferred: server-side query/pagination pass-through on
  `findMany`, TTL/`reload(type)` invalidation, and request cancellation.

- **BREAKING: the collection verb is `loadMany`, and `loadAll` throws (D161).**
  One/Many is the framework's naming pair, and the old spelling is not aliased:
  a silent fallback to generated REST would quietly hit different URLs than the
  adapter you wrote. Every site that could have accepted it rejects it by name
  instead, so an unmigrated app fails at boot rather than rendering empty lists.

  | Before | After |
  |---|---|
  | `store.loadAll(type, options)` | `store.loadMany(type, options)` |
  | `static adapter = { loadAll }` | `static adapter = { loadMany }` |
  | `adapter.defaults({ loadAll })` | `adapter.defaults({ loadMany })` |
  | `store.adapter(type).loadAll` | `store.adapter(type).loadMany` |

  The four guards, all carrying the same message:

  - `store.loadAll()` is kept as a throwing trap, not removed — an app that
    still calls it would otherwise look migrated while its models never renamed
    their verb.
  - A registered model whose `static adapter` carries an own `loadAll` key
    throws at **Store construction**, before any navigation.
  - `adapter.defaults({ loadAll })` throws immediately, in production too: an
    app-wide default silently covers every model.
  - The verb-binding loop rejects `loadAll` **before** its custom-function
    branch, so it cannot bind as a harmless custom verb nothing ever calls.

  TypeScript follows: `AdapterLoadAllOptions` is `AdapterLoadManyOptions`.

- **BREAKING: generated read failures are `PuzzleAdapterError` (D161).** A
  non-OK response to a generated `loadMany`/`loadOne` now normalizes exactly
  like a write does, and like an author function returning a non-OK `Response`.
  Reads previously rejected with a plain `Error` carrying only a message:

  ```
  before:  [puzzle] load 'post' failed: 404 Not Found
  after:   [puzzle] adapter request failed: 404 Not Found   (PuzzleAdapterError, .status === 404)
  ```

  The auto-fetch path needs the status to tell "absent" from "broken", and a
  plain `Error` carries none. Code that matched on the old message string must
  match on `err instanceof PuzzleAdapterError` and `err.status` instead; import
  `PuzzleAdapterError` from `@magic-spells/puzzle/adapter`. A custom `loadOne`
  reports "no such record" the same way — `return new Response(null, { status:
  404 })`. Returning `null` remains a response-shape error, not an alternate
  not-found convention.

- **A route's `view`/`layout` is validated when the route table compiles.** It
  must be a `PuzzleView` subclass or a `lazy()` marker; anything else now throws
  a named error from the `Router` constructor instead of failing later at
  construction time. A bare loader function gets its own message pointing at
  `lazy()`, because Puzzle deliberately does not guess whether a function is a
  view class or a loader. If your app passed something that is not a
  `PuzzleView` subclass in a view position, it fails at boot now rather than at
  first navigation.

- **The framework develops in a monorepo (D162).** `@magic-spells/puzzle`,
  `@magic-spells/puzzle-pieces`, the DevTools extension, and the `.pzl`
  lint/format plugins now live in one repository — `magic-spells/puzzle`,
  under `packages/` — and version as one release train. Nothing about the
  published package changes: same name, same exports, same tarball layout.
  The npm `repository` metadata now points into `packages/puzzle`, and a
  pieces release can no longer lag the CLI it is version-locked to — the
  release pipeline asserts the whole train.

### Fixed

- **An authored SVG `<text>` element renders.** The runtime reserved the tag
  string `text` for its text-node marker, and the compiler emits every element
  under its own tag name, so `<svg><text x="2" y="30">{ label }</text></svg>`
  mounted, patched, and prerendered as an empty text node — the element, its
  attributes, and its label all vanished, with only a misleading "undefined
  template value" warning in development. A text node is now `text` WITH a
  `value` attr (the shape the compiler always emits for an interpolation); an
  SVG `<text>` has none, so it takes the element path in the SVG namespace.
  Chart pieces that positioned axis labels as HTML overlays to route around
  this can use SVG `<text>` again.

- **A `{#svg}` icon and hand-written `<svg>` markup can share a conditional
  position.** An inlined `{#svg}` vnode carries its markup as string children;
  an authored `<svg>` carries an array. The patcher paired them as one node,
  so toggling from the file icon to the markup threw inside child
  reconciliation and routed the whole view through the error-view path, and
  the reverse direction overwrote the authored subtree without releasing its
  refs or `outside` listeners. String-versus-array children is now part of
  node identity, like the `island` flip: the two replace each other cleanly
  in both directions.

- **A guard redirect keeps the page you came from in history** (D87
  amendment). A string verdict always re-entered through `replace()`, whatever
  the denied navigation was — and for a push, which had written no history
  entry yet, `replaceState` overwrote the entry the user was ON. Clicking
  "Account" while logged out erased the page you clicked from, Back from
  `/login` skipped it, and after the documented post-login `replace(redirect)`
  Back from the protected page left the site. The redirect now inherits the
  denied navigation's verb: a push redirect is a `push()` that mints the
  destination's own entry, while a pop or first-load redirect still replaces
  the entry the browser already sits on. The denied URL never enters history
  either way.

- **A guard whose verdict is the path it denies no longer hangs the
  navigation.** Because a push redirect now re-enters through `push()`, a
  verdict equal to the path being denied — the inherited-guard mistake, where a
  guard on the parent bounces to `/login` and `/login` is a child that inherits
  it — hit `push()`'s in-flight double-click guard and was handed the denied
  navigation's own promise, so the redirect awaited itself and `router.push()`
  never settled. A guard re-entry is now exempt from that guard, so the
  self-redirect supersedes normally and trips the redirect-limit error at ten —
  loud and diagnosable instead of silent.

- **A guard redirect on first load no longer moves focus or announces.** The
  navigation-#0 focus skip keyed off the verb flags, but a redirect re-enters
  as a `replace()` before anything has committed, so a bookmarked guarded URL
  opened while logged out landed with focus already inside the login view
  (`tabindex="-1"` and the ring suppression stamped on first paint) and a
  duplicate route announcement over the page-load one. The gate is now
  "nothing committed yet", which is what navigation #0 means.

- **An acknowledged save can no longer be rolled back by an older read.** Reads
  are ordered by a dispatch generation (D138), but save reconciliation stamped
  nothing, so an edit → slow `loadMany` → fast PUT sequence let the stale GET
  land last, revert the acknowledged field on screen with the record still
  marked synced — and the next `save()` wrote the stale value back to the
  server. A save now takes a generation beside its revision snapshot and stamps
  the record on every success path (never lowering a stamp a later read set),
  so a read dispatched before the save is dropped for that record when it lands.

- **`sort` orders Date keys chronologically.** The comparator handled
  number/number and fell back to string comparison for everything else, so a
  `date()` field — revived to a `Date` on every read path — sorted by its
  weekday-first string form (`Fri` before `Mon`, year last). Two Dates now
  compare by timestamp; an Invalid Date times out to `NaN` and sorts last.

- **Text and interpolations that wrap onto separate lines keep the space
  between them.** The whitespace policy strips an edge space that held a
  newline as source indentation, but that strip also ran at the boundary
  BETWEEN members of one text run, so
  `<p>{ user.first }\n  { user.last }</p>` rendered "JohnDoe" and
  `you have { n } new\n  { unit }` rendered "newmessages" — the Stays example's
  listing summary shipped as "4 guests ·2 bedrooms". A stripped edge that
  borders another run member — or an adjacent `{#if}` / `{#for}` / `{#case}`
  sibling, which breaks the run without ending the line of prose — now gets
  exactly one space back, as it does in HTML, Vue and Svelte, so
  `you have { n } new\n  {#if x}message{/if}` renders "new message" instead of
  "newmessage" (and the same in the other direction). Element boundaries still
  strip (`</b>\n  text` is unchanged) and nothing is invented at an element
  edge; `{ a }{ b }` stays adjacent. Compiled across every template in the
  repo, five differ, each by the restored space.

- **`{#for i in 1...5}` is a positioned compile error.** The range check ran
  before the `item in items` split, so the header parsed as a range whose lower
  bound was the text `i in 1` and compiled green into JavaScript that threw
  `Cannot use 'in' operator` on the first render, with nothing pointing at the
  template. The parser now steers to the documented form,
  `{#for 1...5, i}`; spread and call collections (`[...items]`,
  `items.slice(0, 3)`) parse as before.

- **The `\{` / `\}` brace escape is documented.** It has always worked in
  text and attribute values, but the docs only named `{#raw}` — which is not
  allowed inside an attribute — so `pattern="[0-9]{5}"` silently compiled
  `{5}` as an interpolation and validated against `[0-9]5` with no documented
  way out. The template-syntax reference and the agent skill now show
  `pattern="[0-9]\{5\}"`.

- **A superseded run's failure no longer reaches `onError` or the error view.**
  A refresh whose token had moved, or whose view was destroyed or leaving, had
  its RESULT discarded but not its REJECTION, so a navigation the app had
  already left behind could still report a failure and replace a live position
  with the error view; the settle loop had the same asymmetry between its
  success and rejection arms. Staleness now governs both outcomes with one
  predicate, and the error funnel only ever sees failures of the run that is
  actually on screen.

- **A navigation discarded before an ancestor's `data()` finished no longer
  holds its store subscriptions open.** The prepared run's decision is recorded
  the moment the router commits or discards, even when the async evaluation is
  still running, so a lease published afterwards is released (or adopted) in the
  same turn instead of waiting for a reconcile callback that will never arrive.

- **A delete no longer loses to a read that was already in flight.** A record
  removed by an acknowledged `delete()` or a local `destroy()` stamps its
  absence one step ahead of every read already dispatched, so a response for
  that record from a load dispatched BEFORE the removal is dropped when it
  lands — it no longer clears the absence, re-allocates the record, or notifies
  subscribers (a collection load keeps its other rows). A read dispatched after
  the removal is the app asking again and merges as before; requests and wire
  format are unchanged.

- **Static pages no longer refetch a collection the build already loaded.** The
  page emitted its read-state island only when the build had recorded an
  exhaustive collection or a missing record, so a page whose build state was
  just LOADED types — collections from an authored, possibly paginated
  `loadMany` — shipped no island at all and re-requested them on arrival.
  Loaded-only state now carries the island, matching the documented envelope; a
  build that read nothing still emits nothing.

- **A guard redirect on a back/forward navigation restores the address bar when
  it fails.** The redirect continuation was the one pre-commit failure path with
  no pop-URL repair, so a redirected pop whose target then failed left the
  browser on the popped entry over an unchanged tree. It now repairs like its
  siblings — and only while the redirect chain still owns the location, so a
  redirect superseded mid-flight leaves the winner's URL alone.

- **A build run from a symlinked project directory no longer compiles out
  features the app uses.** The usage scan that sets the `__PUZZLE_HAS_*` flags
  walked the project root exactly as given, and a directory walk does not
  descend a symlink, so a root whose final component is a link yielded no files
  and the build concluded the app used no Portals, no snippets, and no built-in
  formatters — dropping that runtime from the bundle, and losing the app-relative
  names scoped CSS is keyed on. The scan resolves the root first, so a symlinked
  checkout produces the same defines and the same output as the real path.

- **Hide hooks no longer fire on a component that was never shown.** Routing
  hook-only components through the animated removal path (new in this release)
  did not check whether the component had actually mounted, so a child whose
  first `async data()` was still pending when its parent removed it ran the
  whole `viewWillHide()` → `viewDidHide()` bracket with no preceding
  `mounted()`/`viewWillShow()`/`viewDidShow()` — and a hook tearing down what
  `viewDidShow()` built threw against state that was never created, swallowed as
  a leave failure. The hide bracket and the `out` animation now pair with the
  mount (D28): a view that never reached `mounted()` takes the instant,
  synchronous `destroy()` it took in 0.6.0 — its pending data run is cancelled
  and `destroyed()` still fires. The rule lives at both seams, so it covers the
  router's leave paths as well as ordinary component removal.

- **A failed back/forward navigation no longer leaves the address bar on the
  page it failed to reach.** A pop moves the URL before the router runs, so a
  pre-commit failure that stays put has to put it back — but only the two guard
  paths did. A `lazy()` loader rejection, a view-constructor throw, or a
  `data()` rejection on a pop left the browser sitting on the popped entry over
  an unchanged tree, so a reload landed on a page the app was not showing. All
  five failure paths now restore the committed URL with a `replaceState`, adding
  no history entry: after any failed pop the address bar matches the DOM.

- **A store change that lands while a view is settling is never swallowed.** A
  notification arriving during a settle run folds into that run and is delivered
  by the extra pass it takes before committing (D161) — but a run that ends
  WITHOUT committing was clearing the flag anyway. The reachable case: a D146
  prepared commit supersedes the run, paints a model captured before the edit,
  and does not re-derive (folding deliberately never bumped the run token), so
  the DOM showed the old value and the store the new one until some unrelated
  later write. A run that stops without committing — superseded, stale, or
  failed — now hands the notification back instead of clearing it.

- **A settle that fetched renders once, not twice.** The `Store.flush()`
  carrying the settle loop's own upserts reached the view after its committing
  pass had subscribed, so every navigation into an unsettled store ran `data()`
  a third time and re-rendered identical content — N-fold on a list page. Store
  notifications now carry a sequence number, and a view skips a batch that was
  already queued when the pass behind its committed model began. A change any
  other writer makes during that pass still refreshes as before.

- **`store.loadMany()`/`loadOne()` from outside `data()` no longer warns about a
  tracked run.** The dev nudge keyed on the ambient tracking target, which stays
  set across every `await` of any suspended async `data()` — so a click handler
  or a timer firing in that window was blamed for someone else's run, and the
  warn-once latch then hid the genuine case for the rest of the session. It is
  now attributed by handle identity, the same way faulting is: only a call
  through the view's own `this.ctx.store` while that view's evaluation is open.

- **An authored paginated `loadMany` no longer makes a `findOne` miss
  authoritative.** A no-options collection load marked the type
  collection-complete whoever ran the request, so a later tracked `findOne` on
  an id outside the first page committed `null` — "not found" for a record that
  exists — with no request. The framework can only vouch that a response was the
  whole collection when it generated the request itself (the D158 REST default),
  so read state now tracks two facts: LOADED, earned by any successful
  no-options load, which stops a tracked `findMany` re-requesting the
  collection; and EXHAUSTIVE, only from the generated transport, which is what
  lets a `findOne` miss answer locally. A `loadMany` written on the model or
  supplied by an `adapter.defaults()` dialect marks only the first. The static
  read-state island gains a `loaded` array beside `complete`; `complete` keeps
  its exhaustive meaning, so an older kernel reading a newer envelope is still
  right about every id.

- **A throwing view or layout constructor no longer poisons the route it was
  on.** The routed instances are built ~60 lines above the guarded load region,
  so a throw from a class field initializer or a constructor body escaped the
  navigation without running the failure recovery — the pending-navigation latch
  stayed paired with the rejected promise, and every later `push()` to that same
  path handed back that same rejection instead of retrying. Construction is now
  guarded on its own and treated as the pre-commit failure it is (D61): reported
  through `onError` with `phase: 'navigation'`, URL, history and the mounted tree
  untouched, and the path retryable.

- **A second `mount()` during boot no longer resolves early.** `_mounted` is
  claimed before the awaited `router.start()`, so a `mount()` call made while
  the initial navigation was still running took the already-mounted early-out
  and resolved immediately — against the documented contract that the promise
  resolves once the initial route has rendered, and hiding the first call's
  rejection. Every call made while a mount is in flight now shares that mount's
  promise and settles with it; after the mount completes, the already-mounted
  early-out behaves exactly as before.

- **A slow load response no longer rolls back a newer one that already
  landed.** `loadOne`/`loadMany` captured only the local-mutation revision
  (D138), and nothing advanced it for a server response — so two overlapping
  reads of the same identity were decided by arrival order and the loser of the
  race won whenever it finished last. This covered an explicit `loadOne` racing
  an automatic fault too, since faulting routes through the same method. Reads
  now carry a per-store dispatch generation and each record remembers the
  highest one that landed on it, so a stale response is dropped for that record
  (D138). Save responses and the public `upsert()` deliberately do not
  participate, and local-edit protection is unchanged.

- **A read made while another view is waiting on data can no longer fetch, or
  fail that view.** Auto-fetching finds (D161, new in this release) decided
  whether a query was allowed to fault from a slot on the Store itself, which
  stayed installed for the whole lifetime of an `async data()` — across every
  `await`. Any other read in the meantime — an event handler, a timer, a model
  method, another component — therefore issued a request the contract says it
  never should, and dropped that promise into the waiting view's settle batch,
  where an unrelated 500 could reject a view that never queried that type.

  Faulting is now attributed by identity: every view on an adapter app reads
  through its own store handle, which is exactly what `this.ctx.store` has
  always been, and only reads made through that handle, by that view, during
  that view's own `data()` run may fetch. Everything else — the app's raw
  `store`, another view's handle, a record's relationship getters — is the pure
  local snapshot the SPEC always described. Two consequences worth knowing:

  - **Read the store as `this.ctx.store`.** A view that captured the app store
    in a module variable and called `findOne` on it inside `data()` gets a local
    read that never fetches. Every example, the scaffold and the docs already
    use `this.ctx.store`; this is now the difference between fetching and not.
  - **A destroyed view's suspended `data()` can no longer fetch**, in the nested
    cases where it previously could.

  Subscription tracking is unchanged — `belongsTo`/`hasMany` traversal inside
  `data()` still auto-subscribes and still never fetches.

- **The CLI installs and runs on Windows ARM64.** The bin shim resolved an
  exact `<platform>-<arch>` key and declared no `win32-arm64` row, and the
  Windows package restricted itself to `cpu: ["x64"]` — so on a native ARM64
  build of Node (`process.arch === 'arm64'`) npm skipped the platform package
  and `puzzle` exited with "no prebuilt CLI binary available". Emulation only
  covers a process already running the x64 binary; it does not change what Node
  reports. A `win32-arm64` host now folds onto `@magic-spells/puzzle-win32-x64`
  in the shim, in `puzzle upgrade`, and in that package's `cpu` field. Still
  five platform packages — the fold is in the lookup, not the matrix.

- **A namespace import no longer compiles `lazy()` support out of an app that
  uses it.** The usage scan recognized a `lazy(`-shaped call and a `lazy`
  specifier in an import clause, but not
  `import * as puzzle from '@magic-spells/puzzle'` followed by
  `const { lazy: page } = puzzle` — neither rule can see that shape, so
  `__PUZZLE_HAS_LAZY__` came out false and every lazy route threw "lazy support
  was compiled out" at route-table validation. Any whole-namespace import or
  star re-export of the package now counts as lazy usage, at a cost of ~0.6 KB
  gzip for a namespace importer that never calls it.

- **Multi-line `{#raw}` blocks pass the single-root gates they actually
  satisfy.** Formatting whitespace around the raw markers no longer counts as
  stray content in a `{#for}` row, component root, or component skeleton.
  Genuine multi-root raw bodies still fail.

- **Inlined `{#svg}` root attributes stay authored literals.** Attributes such
  as `bind:value` and brace-looking values no longer enter template data or
  directive paths. Framework-reserved `ref`, `island`, `key`, and `flip` asset
  attributes are discarded; in particular, an asset `key` cannot suppress the
  synthetic key required by a surrounding `{#for}`.

- **The TypeScript import-clause scanner cannot hang a build or watcher.** It
  now models type-only imports as erased value bindings and guarantees forward
  progress even on an unclassified byte in a malformed `<script>`, leaving
  esbuild to report the script error instead of spinning a CPU core forever.

- **Path-mode fragment pops stay native in-page navigation (D41).** A browser
  pop between `/docs` and `/docs#faq` now updates the route snapshot without
  re-running route loads or `data()`, remounting views, moving focus, announcing
  a route, or applying router scroll behavior.

- **App-wide adapter defaults no longer make local models fault (D161).** A
  model with neither an endpoint nor an authored read verb remains a pure local
  snapshot even when the app installs `adapter.defaults(...)`; write-only
  models do too. Explicit `store.loadMany` remains an intentional dispatch.

- **`puzzle init --template todos` renders again.** The scaffolded app's `Todo`
  model declared `endpoint: '/api/todos'` while the template shipped no backend
  and no file behind it, so under auto-fetching finds (D161) `Home.pzl`'s
  `store.findMany('todo')` faulted, fetched, and got the dev server's SPA
  fallback — `200 text/html` — which failed `loadMany`'s JSON-array check,
  rejected the settle loop, and left navigation zero with nothing to commit: a
  blank page on the very first `npm run dev`. The starter declares no server: it
  seeds its store in `beforeMount({ store })`, its `Todo` model carries no
  `static adapter` block, and the app config carries no `apiURL` — so every
  read, write, and delete is local and a fresh app renders a working list the
  moment it starts. `app.js` documents the upgrade to a real API. The `default`
  template was never affected — it declares no models.

- **Prerender fails an app-relative endpoint with a diagnostic, not a raw URL
  parse error.** Because D161 moved the read path to build time, a prerendered
  app using an app-relative endpoint shape (`apiURL: '/api'`) hit Node's
  `fetch`, which has no page origin to resolve against, and the build died with
  the raw `TypeError: Failed to parse URL from /api/posts.json` — no route, no
  endpoint, no fix. Such a read now fails with a diagnostic naming the route,
  the URL, and both fixes: an absolute `apiURL` the build machine can reach, or
  a model with no `endpoint` and no read verb plus a store seeded in
  `beforeMount({ store })`. The check sits on the global `fetch`, not on
  `apiURL`, so an authored verb that hardcodes a path (the D158 escape hatch
  `examples/blog` uses) is diagnosed too.

- **`types/ssg.d.ts` knows about the read-state envelope.** `PrerenderedPage`
  and `injectStaticShell` were never taught the `readState` field D161 added,
  so a TypeScript consumer driving a custom prerender pipeline could not read
  `page.readState` or pass it through — a compile error on correct code. Both
  now carry it, typed as the exported `PrerenderReadState`
  (`{ v, complete, absent }`).

- **A payload key naming a model method no longer shadows it.** An ordinary
  permission flag (`{ id, name, update: true, delete: false }`) used to land as
  an own data property over `PuzzleModel.prototype.update`, so the next
  `record.update({...})` threw `TypeError: not a function` inside app code — and
  a payload key named `toJSON` silently broke persistence, the DevTools
  snapshot, and pre-save validation. Every write path (construction, `update()`,
  and the server/storage merges) now drops a key that resolves to a **method**
  on the prototype chain, warning once per model+key in development — the same
  posture already used for computed getters (D149) and relationships (D49).
  Relationship accessors are unaffected: they are getters *with* setters and
  keep their setter behavior. Schemas are also checked when the Store registers
  a model: a schema entry named after a model method (framework verb or one of
  your own) throws at app construction in development, naming the model and the
  field.

- **`date()` fields hydrated from JSON are revived as `Date`s.** JSON has no
  Date type, so a `Puzzle.date()` field arriving from `loadMany`/`loadOne`/
  `upsert`, a save response, or a `storage:` round trip was a string — and
  `min`/`max` on a date field reject a non-`Date` value (`"startsAt" must be a
  date`). Since `save()` validates the whole record before dispatching, one
  server-supplied date string made **every** later save reject with no request
  ever sent, while `update()` (which validates only patched keys) hid the
  problem until then. Declared date fields are now converted where JSON enters:
  ISO datetimes and epoch millis via `new Date(v)`, a bare `YYYY-MM-DD` as local
  midnight (the D114 calendar-date rule the date formatters use). Validation
  stays strict — an unparseable value is left exactly as it arrived so §20 still
  reports it. Instant dates still serialize as ISO timestamps, while a bare
  date revives to `CalendarDate`, whose `toJSON()` preserves the original
  `YYYY-MM-DD` in every time zone instead of shifting it to a UTC instant.

- **`update()` with a reserved key applies the rest of the patch.** `_type` is
  defined non-writable, so `record.update({ title, _type, done })` threw
  `TypeError: Cannot assign to read only property '_type'` **mid-loop** under
  strict mode: `title` landed, `done` was lost, and `recordChanged()` never ran,
  leaving a half-applied record with no re-render. `update({ _store: null })`
  meanwhile succeeded and detached a record the store still indexed. The patch
  path now skips the same reserved set the server merge does
  (`_store`/`_type`/`_synced`/`_deleted` plus the prototype-pollution family),
  dropping those keys with a development warning instead of throwing, and stamps
  D125 mutation revisions on only the keys that actually landed.

- **`puzzle upgrade` resolves and proves the install it is upgrading from the
  running executable (D76).** Documented since 0.5.0, but resolution still
  walked up from the current directory, so a global CLI invoked inside an app
  could upgrade the app and leave itself stale. Detection now follows
  `os.Executable()` through symlinks and finds the owning installed package.
  Project dependencies update in place; a global install is accepted only when
  `npm root -g`/`pnpm root -g` names its `node_modules` or the validated pnpm
  global-root shape matches. Workspace-hoisted, nested, ephemeral, and unknown
  installs explain and stop — there is no "does not look local, so it must be
  global" fallthrough. Global-upgrade tests now assert the surrounding
  `node_modules` directory itself, closing the vacuous check that previously
  could not detect an accidental project install. The success line names the
  scope: `upgraded the global CLI …` or
  `upgraded @magic-spells/puzzle … in <dir>`.

- **Tracked `findOne` honors collection completeness (D161).** After a
  successful no-options collection load, a tracked `findOne` for an id the
  collection did not contain is a local `null` — no detail GET. Previously it
  still queued one, so a stale link's 500 could turn a locally known absence
  into a failed navigation. `findMany` already behaved this way; explicit
  `store.loadOne` remains the force-refresh escape hatch.

- **Fixture mock responses normalize like real ones (D158/D95).** Under
  `installFixtures()`, a custom verb that returns the enhanced fetch's result —
  the documented `loadMany: (fetch) => fetch('/v2/posts')` idiom — now parses
  exactly as it does against a live server, and a mocked non-OK response
  **rejects** a custom `delete` instead of being silently treated as success
  (a test could previously pass against a failing delete). The mock's
  Response-shaped stand-in carries an internal brand the adapter recognizes
  alongside real `Response` instances. Also new, dev-only: declaring a model
  field named `__synced` throws at Store construction — persistence writes its
  provenance marker under that key, so such a field silently vanished on every
  reload.

- **A first render that throws mid-mount releases everything it built.** The
  first-mount branch now gets the same bracketing a failed patch has had since
  D145: components the mount had already instantiated lose their store
  subscriptions, document-level `@event:outside` listeners, element refs, and
  `<Portal>` outlet content, instead of leaking them forever with no DOM to
  reach them through. `vnode.el` is also published before attrs, refs, and
  child mounts, so the cleanup walk can reach listeners an element installed
  before a later sibling threw.

- **`date(null)` and `timeago(null)` render empty.** `new Date(null)` coerces
  to the epoch, so they rendered "12/31/1969" and "56 years ago". null,
  undefined, `''`, and booleans all take the absent path now; numeric `0`
  stays a legitimate epoch timestamp.

- **The darwin CLI binaries carry an `LC_UUID` load command.** dyld on the
  newest macOS aborts binaries without one (`missing LC_UUID load command`,
  Abort trap 6) — Go's linker only started emitting it by default in 1.24,
  so binaries built with older toolchains, including the published 0.6.0
  darwin ones, can be killed on sight there. The build floor is now Go
  1.24 (`go.mod`), which stamps every future binary.

- **Path routing populates `route.hash` (D83).** Path-mode navigation dropped
  `location.hash` from the route snapshot on the initial navigation and every
  popstate, and a same-path navigation to a byte-identical URL pushed a
  duplicate history entry. Both now match hash routing's behavior.

- **A component retry can no longer blank its position (D145).** Pressing the
  error view's `retry` when the owner's own `data()` also fails — the ordinary
  outcome of retrying while the server is still down — used to leave the child
  position empty. The position is now refilled with a face carrying the new
  error and a fresh callback, the same swap a routed load failure performs.

- **`viewWillHide()`/`viewDidHide()` fire on animation-less component removal
  (D28).** The hooks are lifecycle, not animation callbacks — declared without
  an `animations.out`, they now fire in order with zero-duration semantics when
  a parent unmounts the component, as the router teardown always did.
  Components declaring neither hooks nor animations keep the synchronous,
  instant destroy.

- **Changing `island` across conditional branches replaces the element (D44).**
  Two branches sharing a tag and key but disagreeing about `island` describe
  different ownership, not one subtree to patch: flipping used to diff stale
  seed vnodes against DOM the island's owner had rewritten, permanently
  corrupting the tree. Ownership is now part of node identity, so the flip
  unmounts and remounts cleanly in both directions.

- **The public error-phase union matches the runtime (D145).** `PuzzleErrorInfo`
  gains the emitted `'unmount'` phase (a throwing `destroyed()` hook), and the
  full twelve-phase list is now pinned in the type tests so a new runtime phase
  cannot ship without its union member.

- **A `.then`-style `data()` can no longer contaminate a concurrent
  evaluation (D161).** A plain (non-`async`) `data()` returning a Promise runs
  once inline before the store can know it is async; overlapping an in-flight
  async evaluation, its abandoned first invocation could record store reads
  into the *other* view's request batch, and a prepared route refresh it
  overlapped could commit — or, after a discarded navigation, leak — the wrong
  `params`. The view now latches the shape on first sight and every later
  evaluation serializes like a declared-`async` one; prepared refreshes guard
  their scope by identity; and development warns once per class: declare
  `data()` as `async`. The residual window is one evaluation per view per
  session, and only for `.then`-style `data()`.

- **A view restored from a failed navigation fires its show bracket.** The
  leave sequence fires `viewWillHide()` before its out animation, so when the
  router's failed-navigation recovery puts the still-committed view back on
  screen — live, re-subscribed, visible — the view had been told it was hiding
  and never told it was showing again. A view that pairs `viewDidShow()` start
  with `viewWillHide()` stop (a ticking clock, a poll, a carousel) stayed frozen
  in plain sight. The restore now fires `viewWillShow()` → `viewDidShow()`
  back-to-back at zero duration, the same treatment the leave path already gives
  its hide bracket: hooks are lifecycle, not animation callbacks (D28). The
  eventual real departure still fires the full hide bracket, and a throwing hook
  is reported without disturbing the navigation being recovered.

- **`this.params`/`this.route` after an `await` report the destination again.**
  Every patch-managed DOM listener runs inside its owner's committed-scope fence
  (D146), and an unguarded route reaches `prepareRefresh` synchronously from
  `router.push()` — so a handler that pushed a params-only navigation reusing
  its own view started the prepared evaluation *inside* the fence. On the way
  out the fence restored the scope it had captured on the way in, overwriting
  the live evaluation's, and every `this.params`/`this.route` read after the
  first `await` in that `data()` reported the committed route instead of the
  destination. The fence now restores the invariant — the newest evaluation
  still in flight, or none — exactly as `prepareRefresh` derives its own unwind
  target, and nested fences restore it only when the outermost one exits.

- **The playground's nesting guard counts `{:else if}` clauses (D164).** Each
  clause desugars into a nested `If`, so codegen recurses once per clause while
  the token scan saw a single level — a flat 2,000-clause chain passed the guard
  and then produced 96 MB of JavaScript in a WASM instance that cannot survive
  running out of memory. The scan now keeps a per-block clause count, so a chain
  is measured at its true codegen depth and the single `{/if}` still pops the
  whole synthetic chain.

- **`puzzle check` remaps diagnostics against the bytes it emitted (D165).**
  Positions were resolved by re-reading the `.segments.json` sidecars, the
  generated files, and the authored `.pzl` from disk *after* TypeScript exited —
  so saving a file while the check ran silently shifted every remapped position,
  and deleting one replaced the type errors with `open …: no such file`. The run
  now indexes its own in-memory segment tables, which is what the byte-exact
  promise always meant. The sidecars are still written, as the inspectable
  artifact they were always documented to be.

- **A symlinked `.puzzle` no longer sends the scratch sweep out of the app root
  (D153).** `SweepWorkDirs` skipped a swept *entry* that was a symlink, but
  nothing looked at the `.puzzle` ancestor itself — so with `.puzzle` pointing
  elsewhere, the sweep read and removed stale `staging-*`/`dist-old-*`
  directories at the link target, and `puzzle check` cleared `check/` there.
  The sweep now leaves a symlinked scratch root alone (the legacy app-root
  sweep still runs), while `puzzle build` and `puzzle check` refuse it with a
  diagnostic naming the path.

- **Split-mode `puzzle dev` writes its chunks atomically (D160).** The rebuild
  wrote each output straight into the live `dist/` with `os.WriteFile`, whose
  truncate-then-write window a lazy `import()` landing mid-rebuild can observe —
  and split mode is the one path that makes such fetches routine. Outputs now go
  through the same write-and-rename every other live-`dist/` writer uses.

- **A live handle in `created()` no longer hangs a prerendered build.** Both
  generated prerender entries wrote their summary and let Node exit on its own,
  so a `setInterval` (or any other handle) started in a view's `created()` kept
  the subprocess alive until the 120-second timeout killed it and failed the
  build blaming `data()`. SSG runs `created()` but never `destroyed()` (SPEC
  §36), so a handle started there has no partner to close it; the entry now
  exits as soon as the summary is flushed to the pipe. The timeout message says
  "a `data()` that never resolves", which is now the only thing that can cause
  it.

- **A failing Tailwind build reports the CLI's error, not its version banner.**
  The runner kept only the FIRST non-empty stderr line per attempt, and Tailwind
  v4 opens stderr with `≈ tailwindcss v4.3.3` — so a real failure (an
  unresolvable `@import`, a CSS parse error) printed four identical version
  strings under "the Tailwind CLI could not be run", which was also untrue: the
  CLI ran fine and exited non-zero. Each attempt now names its exec error and
  echoes the tail of that attempt's stderr, indented, with a marker when a long
  stderr is trimmed. The headline says no run succeeded and points at the errors
  below.

## 0.6.0 — 2026-08-15

### Fixed

- **A static build ships the adapter the app actually configured (D157/D158).**
  `output: 'static'` generates each page's entry, and that entry re-imported the
  bare `adapter` capability whenever `app/adapter.js` did not exist — so an app
  that passed `adapter.defaults({ ... })` straight into its config prerendered
  with its own verbs and then shipped pages that installed different ones, with
  no build warning. Depending on the model that meant every page throwing
  `no adapter loadAll() declared`, or quietly falling back to generated REST. The
  entry now binds the capability by identity: the bare export is re-imported, a
  configured one that IS `app/adapter.js`'s default export is imported from
  there, and an inline-configured one makes the page read `app.config.adapter`
  off the app entry (an advisory line reports the page weight that costs, and
  suggests `app/adapter.js`). An `app/adapter.js` holding something the config
  did not pass is now bypassed instead of trusted.
- **A skipped route no longer forces whole-site re-renders in static dev.** Route
  classification (D155) cuts its render-wide walk at chain roots, but a route the
  prerender skips — a dynamic `:id` with no `staticPaths`, a shadowed route —
  reported none, so the walk descended through it and marked every component it
  shared with a rendered page render-wide. A `/blog` index beside `/blog/:id`
  sharing one card component re-rendered the entire site on every save. Output
  was always correct; only rebuild time was wrong.
- **Links inside a web component's shadow root are now intercepted.** The router
  found the clicked anchor with `closest('a')`, which walks the light tree — but
  shadow DOM retargets the event to the host, so an `<a>` inside a component's
  shadow root was missed and the click fell through to a full page load. The
  lookup now reads `composedPath()` (closest() stays as the fallback for
  synthetic events). Related: an explicit `target="_self"` is now intercepted
  like a bare anchor — it names THIS frame, so it is the default spelled out,
  not an opt-out. `_blank`/`_parent`/`_top`/named targets still fall through to
  the browser.

- **SVG `<a>` links now route.** An SVG anchor is a different element type from
  the HTML one: its node name is lowercase and its `.href` is an
  `SVGAnimatedString` rather than a string. Clicking one in the light DOM was
  intercepted and then navigated to a garbage path built from that object
  (`/[object%20SVGAnimatedString]`), which also defeated the external-link
  guard — an SVG link to another origin was captured as an in-app route. Inside
  a shadow root it was missed entirely and fell through to a full page load. The
  interceptor now matches both element types and reads the href attribute when
  `.href` is not a string, resolving it against the element's base URL so
  `<base href>` still applies.

### Changed

- **BREAKING: hash and memory routing are imported factories (D159).**
  `routerMode` no longer takes a string. Path routing stays the zero-config
  default (omit `routerMode`); hash and memory routing are opt-in imports from
  the new `@magic-spells/puzzle/router-modes` subpath, so a path-mode app
  no longer ships either mode's code — the fragment parsing, the entry stack,
  and their commit/click/scroll branches all tree-shake away.

  | Before | After |
  |---|---|
  | `routerMode: 'history'` | omit it |
  | `routerMode: 'hash'` | `routerMode: hashRouter()` |
  | `routerMode: 'memory'`, `routerInitialPath: '/x'` | `routerMode: memoryRouter({ initialPath: '/x' })` |

  ```js
  import { hashRouter, memoryRouter } from '@magic-spells/puzzle/router-modes';
  ```

  A mode string is a constructor throw naming the import, so nothing fails
  silently. The `routerInitialPath` app-config field is removed —
  `memoryRouter({ initialPath })` replaces it (`createTestApp` still accepts
  `routerInitialPath` as its own option). `output: 'static'` no longer carries
  `routerMode` into a generated page at all; it was already ignored there.
- **BREAKING: error fallback UI is one app-level view (D145 amended).**
  `PuzzleView.errorContent(error)` — the per-view member returning hand-built
  `ViewNode` trees — is removed. Register one ordinary compiled view instead:
  `new PuzzleApp({ errorView: AppErrorView })`. On a framework-contained
  mount/refresh failure the failed view or component is replaced in place by a
  fresh error-view instance (parent, siblings, and layout survive) receiving
  `{ error, info, retry }` props; `retry()` re-runs the failed work through
  the normal pipeline (a same-location navigation for routed views, the
  owner's refresh for components), is single-flight, and never fires
  automatically. A routed retry keeps the error view on screen for the whole
  rebuild — a rebuild that commits replaces it, one that fails again refreshes
  it with the new error, and one that never commits at all (a guard verdict, a
  superseding navigation) leaves it standing and pressable — so Retry can never
  blank the position. The error view's own failure reports once as
  `phase: 'error-view'` (replacing the old `boundary` phase) and never
  recurses. `onError` and the no-fallback default behavior are unchanged.
  Migration: move `errorContent()` markup into an `AppError.pzl` template and
  pass its class as `errorView`.

- **BREAKING: server sync is the opt-in `/adapter` subpath (D157).** The
  adapter — `loadAll`/`loadOne`, `record.save()`/`delete()`,
  `store.request()`/`upsert()`, and `PuzzleAdapterError` — moved out of the
  core store into `@magic-spells/puzzle/adapter`. Model declarations are
  unchanged from 0.5.0; keep the bare config object and enable the runtime once
  in the app config:

  ```js
  import { adapter } from '@magic-spells/puzzle/adapter';

  const app = new PuzzleApp({ target: '#app', routes, models, adapter });

  // models/todo.js — unchanged
  static adapter = { endpoint: '/api/todos' };
  ```

  The breaking migration is only for server-backed apps: add the imported
  `adapter` value to `new PuzzleApp(...)`, and import `PuzzleAdapterError` from
  `@magic-spells/puzzle/adapter` instead of the package root. Apps that never
  pass the capability ship none of the adapter (about −1.6 KB gzip on the
  reference apps); `record.save()` without it remains a plain `TypeError`.
  The `beforeRequest` hook and `/fixtures` mocking otherwise behave as before.

- **Adapters are fetch functions; REST is the shorthand (D158).** A model's
  `static adapter` may define any of the five transport functions directly.
  An `endpoint` now only generates defaults for missing verbs, so author
  functions win per verb and a fully custom adapter needs no endpoint. The
  framing is simple: define your fetch function; Puzzle keeps ownership of
  identity-preserving merge, revision guards, write ordering, persistence,
  and notifications.

  ```js
  // Standard REST: generates loadAll/loadOne/create/update/delete.
  static adapter = { endpoint: '/api/posts' };

  // Nonstandard URL, standard payload: return the Response.
  static adapter = {
    loadAll: (fetch) => fetch('/v2/posts?include=all'),
  };

  // Envelope API plus a custom method.
  static adapter = {
    endpoint: '/api/posts',
    async loadAll(fetch, options) {
      const query = new URLSearchParams(options);
      return (await (await fetch(`/api/posts?${query}`)).json()).data;
    },
    publish: (fetch, id) => fetch(`/api/posts/${id}/publish`, { method: 'PATCH' }),
  };
  ```

  The supplied `fetch` has the standard fetch signature and returns a normal
  `Response`; it additionally runs `beforeRequest` and uses the fixtures mock
  seam. Returning that `Response` from a framework verb asks Puzzle to check
  status, parse JSON, and apply the response guards described in the write-body
  note below. Returning parsed data is equally valid. `store.loadAll(type, options)` forwards pagination
  options to an author transport; the endpoint-generated default serializes
  them as a query string, and separate pages accumulate in the normalized
  store. `store.adapter(type)` exposes the same functions with enhanced fetch
  already bound, including custom methods. Using global `fetch` explicitly
  bypasses `beforeRequest` and fixture interception.

  App-wide dialects live on a configured capability, conventionally exported
  from `app/adapter.js`. Dispatch is model function → app default → generated
  endpoint transport, so a model remains the most-specific override. Defaults
  receive `{ type, endpoint }` after the normal verb arguments (`endpoint` is
  undefined when the model has none). `endpoint` is the raw value declared on
  the model — it is **not** `apiURL`-prefixed, because only the generated
  transport prepends `apiURL`. An app that sets `apiURL` must prefix it in the
  dialect itself:

  ```js
  // app/adapter.js
  import { adapter } from '@magic-spells/puzzle/adapter';

  export default adapter.defaults({
    async loadAll(fetch, options, { endpoint }) {
      const response = await fetch(endpoint);
      return (await response.json()).data;
    },
  });
  ```

  Each `defaults()` call returns a new frozen capability scoped to its app, so
  multiple apps on one page can use different dialects. `beforeRequest` and the
  fixtures seam apply to defaults exactly as they do to per-model functions, and
  their returns pass through the same Response handling and shape guards.

- **BREAKING: a write response must be a pk-bearing object or nothing (D158).**
  `create` and `update` return "the server's record, primary key included" or
  nullish for "no echo" — that contract is now enforced. A 2xx body that is
  neither (a primitive such as `"OK"` or `true`, an array, `{}`, or an object
  missing the primary key) throws instead of being accepted. 0.5.0 accepted
  those bodies and marked the record synced.

  This matters most on `create`: because the throw leaves the record un-synced,
  the write is reported as failed and a retried `save()` dispatches **`POST`
  again**, duplicating the server row. A server that answers writes with a bare
  `"OK"`, a `{ "data": … }` envelope, or an id-less acknowledgement needs one of:

  ```js
  // Return nothing — "no echo", keep local state and mark synced.
  static adapter = {
    endpoint: '/api/todos',
    async create(fetch, record) {
      await fetch('/api/todos', { method: 'POST', body: JSON.stringify(record.toJSON()) });
    },
  };

  // Or unwrap the envelope so the record (with its pk) is what you return.
  async create(fetch, record) {
    const res = await fetch('/api/todos', { method: 'POST', body: JSON.stringify(record.toJSON()) });
    return (await res.json()).data;
  }
  ```

  Returning nothing is the right answer whenever the server's body is not the
  record; a server-assigned id must arrive in a returned object, since that is
  how the store adopts it. `loadAll`/`loadOne` shape guards are unchanged.

- **Faster builds and dev rebuilds (D151–D156).** Emitted bytes and failure
  contracts are unchanged — builds still stage and atomically swap `dist/`,
  and a failure keeps the last good output serving.

  - **Build-scoped compile cache (D152).** One usage scan and one transform per
    source (keyed on path + content hash) now feed all three static-build
    esbuild passes; each `{#svg}` asset is read once.
  - **Shell-head plan (D151).** Head injection compiles the shell once per
    build and splices per page instead of running 13–17 full-document scans
    (~342ms off a 148-route build). Also a correctness fix: a `<title>` or
    `data-puzzle-head` in **view** output is no longer rewritten.
  - **`.puzzle/` scratch dir (D153).** Staging and previous-output holding
    dirs moved from the app root into the self-gitignored `.puzzle/tmp/`.
    Killed-build leftovers — which could take Tailwind's source scan from
    112ms to 14s — are swept at build/dev startup, legacy names included.
  - **Warm static dev rebuilds (D154).** Static-mode `puzzle dev` reuses
    persistent esbuild contexts, a session compile memo, and the warm Tailwind
    child instead of a cold `puzzle build --static` per save; a styles-only
    save writes one file and renders no routes.
  - **Route-level invalidation (D155).** A warm rebuild renders only the
    routes a save can reach (attributed via the build's esbuild metafiles) and
    hardlinks the rest into staging; anything the classifier cannot place
    falls back to a full render. Output stays byte-for-byte what
    `puzzle build --static` produces. With D154, a leaf edit on a 148-route
    site went from ~2.3s save-to-served to ~250ms.
  - **Change-aware SPA rebuilds (D156).** The usage scan reruns only when a
    `.pzl` changed, unimported public-only batches skip esbuild, CSS
    recomposes only when the collected blocks moved, and independent one-shot
    phases run concurrently.
  - **`--profile-build`** on `build` and `dev` (or `PUZZLE_PROFILE_BUILD=1`)
    prints deterministic per-phase timing tables to stderr; disabled, it is
    allocation-free.

- **`puzzle add piece` fetches from npm, version-locked.** The default source
  is the published `@magic-spells/puzzle-pieces` package, resolved to the
  newest release matching the CLI's major.minor (pieces `0.6.x` for puzzle
  `0.6.x`; prereleases never auto-selected). A CLI whose minor has no pieces
  release yet falls back to the newest **older** major.minor with a printed
  note — never a newer one, whose grammar this binary may not know — and
  hard-errors only when nothing older exists. `--pieces-version` pins an exact
  release; `--registry` (or `$PUZZLE_PIECES_REGISTRY`) takes
  `npm:<package>[@version]`, a local directory, or an http(s) URL.
  `pieces.lock` gains a `puzzle` field recording the adding compiler version.
  Pieces are still copied in verbatim; nothing imports the package at runtime.

### Added

- **`PUZZLE_RUNTIME` selects the JS runtime to build against.** Point it at a
  Puzzle checkout (the directory holding `client-runtime/`) and the bare
  specifier plus every subpath export — `/adapter`, `/morph`, `/router-modes`,
  `/ssg`, `/static`, `/fixtures` — resolve there, overriding both the in-repo
  walk and `node_modules`:

  ```sh
  PUZZLE_RUNTIME=~/Code/@magic-spells/puzzle puzzle dev
  ```

  This closes a gap for anyone testing a working-tree build in an app outside
  the repo. The CLI is a Go binary, so running one from source swapped only the
  COMPILER — the runtime still came from the target app's `node_modules`,
  silently pairing a new compiler with a published runtime. The alternative was
  `npm install /path/to/puzzle`, which writes a `file:` dependency into the app
  and is easy to commit by accident; the env var touches nothing.

  A set-but-invalid value exits rather than falling through to `node_modules` —
  silently building the runtime you were trying to avoid is the failure this
  prevents. `puzzle doctor` reports the override by name under "runtime
  package", since a build against a forgotten checkout is otherwise
  indistinguishable from a normal one.

- **Opt-in SPA code splitting.** `build: { splitting: true }` makes every
  dynamic `import()` in the SPA bundle a lazy chunk under `dist/chunks/`
  instead of inlining it into `app.js`, so a heavy on-demand dependency is
  fetched only when its code path runs. Measured on a starter app with
  `chart.js` behind an `await import()`: `app.js` 263.4 KB → 63.6 KB
  (89.8 KB → 20.9 KB gzip), with the 199.3 KB remainder in one chunk; total
  shipped bytes are unchanged, because esbuild's ESM splitting has no
  chunk-loader runtime. The entry keeps its stable `app.js` name, so the shell
  HTML is untouched, and static imports behave exactly as before.

  Default OFF this release — with the key absent (or `null`, which means unset)
  every build emits the same single file it does today. While the flag is on,
  `chunks/` is a reserved output name and a root-level `public/chunks` asset
  fails the build, the same guard `app.js` has. `output: 'static'` ignores the
  flag: its per-page bundles already split, and its `app.js` never ships.
  `puzzle dev` splits too, pruning a re-hashed chunk's predecessor on every
  rebuild so a warm `dist/` never accumulates orphans.
- **Bundle composition in the build banner.** `puzzle build` now prints a
  largest-dependencies breakdown from esbuild's metafile and, in production,
  warns when a single dependency contributes more than 200 KB, pointing at
  `import()` + `build.splitting`. Your own code and the framework runtime are
  listed but never flagged — neither can move behind a dynamic import.
- **Embedded esbuild 0.19.11 → 0.28.2.** Nine minor versions of bundler fixes,
  including the ESM cross-chunk ordering work that makes splitting dependable.
  Output bytes shift slightly (the todos example's gzip figure moved 22.5 KB →
  22.4 KB); no API change.

- **Static raw template blocks (D150).** `{#raw}…{/raw}` disables Puzzle's
  brace lexer for author-written source, so JSON, JavaScript, CSS, and examples
  can contain literal `{ ... }`, `{#if}`, and formatter pipes. HTML inside the
  block still parses normally, blocks do not nest, and the first
  whitespace-tolerant `{/raw}` closes it. The body is static and cannot receive
  runtime values; dynamic raw-HTML injection remains deferred. Client and
  prerendered text round-trip identically, including `<` inside normal text and
  JSON-typed `<script>` elements.

## 0.5.0 — 2026-08-07

### Added

- **`<Portal>` (D144).** `<Portal>…</Portal>` teleports its children's DOM to a
  framework-created outlet at the app root while the subtree stays in the
  owner's component tree — same props, data flow, lifecycle, and teardown. For
  overlays that must escape ancestor CSS: containing blocks from
  `transform`/`filter`/`contain`, `overflow` clipping, and stacking contexts.
  It is empty in prerendered HTML, and `@event:outside` is portal-aware — a
  click inside a portaled panel does not read as "outside" its logical owner.

  **`<Portal>` is a capitalized marker in the D134 family**, recognized before
  component resolution, and it composes with the other markers:

  - `<Children/>` and `<Slot name="x"/>` work inside a `<Portal>` — a portaled
    subtree fills from the call site normally.
  - Lowercase `<portal>` gets the same positioned steering error the other
    lowercase spellings get.
  - Unlike `<Children/>` and `<Slot/>`, **`<Portal>` is paired-only** — a
    self-closing `<Portal/>` is a compile error, since a portal exists to carry
    children.
  - It is rejected inside a marker fallback body (the D141 rule) and inside an
    `island`.
  - Attribute-free: `to`/`name` are positioned compile errors, reserved for
    future named outlets.
  - Portal-in-portal is allowed.

  A `<Portal>` at a **component** template's root is a positioned compile error
  — the inline root is where call-site attributes merge and where the scoped
  style stamp lands, and a portal leaves only a comment placeholder locally, so
  there is no element to do either job. The error names the fix: wrap it in
  `<div style="display: contents">`. Portal-only components (toast stacks,
  slide-overs) hit this on the first try. A portal-only **view** is legal —
  views keep their `<puzzle-view>` root.

- **Error boundaries and app-level `onError` (D145).** Every
  framework-contained app error now reports through one funnel.
  `new PuzzleApp({ onError })` registers the hook; without one, the funnel
  replays the exact `console.error` the catch site used to make, so existing
  output is unchanged. Views may define `errorContent()` to render a fallback
  face instead of leaving a blank hole. The underlying D115/D136/D143 recovery
  and ownership semantics are unchanged — this gives them a reporting seam and
  a rendered fallback.

- **Implicit two-way form binding (D147).** A path-shaped `value=`/`checked=`
  (`ident` or `ident.ident`) on a plain form control synthesizes its own
  write-back handler — the one-line mirror `@input` handler is no longer
  needed:

  ```html
  <input value="{ draft.title }">          <!-- writes back on input -->
  <input type="checkbox" checked="{ todo.done }">
  ```

  Suppressed by an author `@input`/`@change`, static `readonly`/`disabled`, a
  non-path expression, a dynamic or excluded `type`, or a component tag.
  Number, checkbox, date kinds, and `<select>` commit on `change`; numeric `''`
  writes `null` and `NaN` is skipped; IME composition never mid-writes. Records
  write through validated `update()` (rejections report to `onError` with
  `phase: 'bind'`); bare locals write `setData` + refresh. `type()` is added to
  `@magic-spells/puzzle/testing` for driving bound controls in tests.

- **`puzzle preview` (D148).** `puzzle preview [dir] [--port N] [--strict-port]`
  serves an existing `dist/` the way a production host will, per resolved
  output mode: SPA gets history-API fallback; hybrid serves the prerendered page
  first and the shell otherwise; static gets clean URLs and a **real** 404
  (the built `404.html`), never the shell. No watcher, no SSE, no injection, no
  `dev.proxy` — the artifact is checked as it sits on disk. Default port 4000
  so it runs beside `puzzle dev`.

- **`puzzle dev` runs the real static pipeline (D148)** on an
  `output: 'static'` project, instead of serving it as an SPA. Hybrid projects
  continue to develop as the SPA.

- **`examples/overlays`**, a Portal showcase.

### Changed

- **Attribute namespaces are reserved (D147).** `bind:value`, or any other
  `prefix:name` attribute, is now a positioned compile error reserving that
  space for the grammar. `xml`, `xlink`, and `xmlns` are allowlisted.

- **`PORTAL_TAG` is a reserved script binding (D144),** alongside the existing
  `SLOT_TAG`. A module-scope binding or loop variable by that name in a `.pzl`
  `<script>` is a positioned compile error (D133).

### Fixed

- **Reused ancestors join the atomic navigation commit (D146).** A gated
  navigation now either lands completely — URL, history, title, mounted tree,
  scroll save, **and** every reused ancestor's params, route snapshot, data,
  and store subscriptions — or changes nothing at all. This closes the last
  piece of state that sat outside the D61 commit window, and with it the
  D19/D30 soft violation where a failed navigation could leave a surviving
  layout showing destination params.

- **A payload key colliding with a computed getter no longer throws (D149).**
  Record assignment resolves each key along the prototype chain and drops any
  key whose resolved descriptor is a setter-less accessor, warning once per
  (model class, key) in development.

- **A `data()` commit that reverts a bound local key** now warns in development.

## 0.4.0 — 2026-07-28

### Breaking

- **Composition markers are capitalized (D134).** `<Children/>` for component
  default content, `<Slot name="x"/>` for a named slot, `<Slot/>` for the
  router outlet. **Lowercase `<children/>` and `<slot>` are no longer valid**
  in any position — each is a positioned compile error naming its replacement,
  except bare `<slot>`, where the error offers both candidates because the old
  spelling was ambiguous. See [Upgrading across versions](#upgrading-across-versions).

  | Before | After |
  |---|---|
  | `<children/>` | `<Children/>` |
  | `<slot/>` in a component | `<Children/>` |
  | `<slot/>` in a routed view or layout | `<Slot/>` |
  | `<slot name="x"/>` | `<Slot name="x"/>` |

  The call-site `slot="x"` attribute is unchanged. Capitalization now uniformly
  means "the framework resolves this tag": components from your imports,
  markers from the grammar.

- **Nullish interpolations render empty (D127).** `{ maybeNull }` rendered the
  literal text `null` and `{ maybeUndefined }` rendered `undefined`. Both now
  render nothing. If you were relying on the old output, interpolate an
  explicit fallback.

### Added

- **Marker fallback bodies (D141).** Markers accept a paired form whose body is
  fallback content, rendered only when nothing fills that position — supplied
  content replaces it entirely:

  ```html
  <Children>Save</Children>                        <!-- default call-site content -->
  <Slot name="footer"><button>OK</button></Slot>   <!-- named-slot fallback -->
  <Slot>No page selected</Slot>                    <!-- outlet: no child route -->
  ```

  Fallback bodies are ordinary template content — formatters, `{#if}`/`{#for}`,
  components, `{#svg}`. A self-closing marker has no fallback; an empty paired
  body means the same.

- **Dev-only performance profiling (D121/D122)** with zero production bytes.
  Separates render-function cost from diff/patch cost, counts actual DOM
  writes (a zero-mutation render is a wasted render), times `data()` and store
  flushes, and surfaces props bailouts, slot-only renders, and memo hit rates —
  reported over the DevTools protocol. All state lives in module WeakMaps; no
  fields are added to any runtime class, and the module folds away in
  production.

- **`benchmarks/`**, a production benchmark harness, and `examples/stress`
  (D128).

### Fixed

- **Hybrid prerender renders real route state (D142).** `router.current` is the
  page's route snapshot during prerender, so active-nav classes and `current.*`
  reads are correct in shipped HTML — crawlers and no-JS visitors see the same
  state the live app renders.
- **Prerendered pages survive a failed takeover (D140).** If the client mount
  throws, the prerendered content and its marker are restored — never a blank
  page.
- **Router focus no longer draws a focus ring (D139).** The transient focus
  stamp suppresses both channels (`outline` and `box-shadow`) for its lifetime,
  so keyboard navigation stops ringing the whole view.
- **`@event:once` detaches on spend**, including `:outside:once`'s
  document-level listener — zero listener cost after the single fire.
- **Params-only `replace()` no longer yanks focus per keystroke (D135).**
- **Enter animations and `mounted()` ordering converge on the anchor-race
  path (D136).**
- **`loadAll`/`loadOne` guard server records with no primary key (D137)** and
  merge through the per-field revision gate, so a background poll cannot wipe
  an in-flight edit (D138, D125 parity).
- **`mounted()` throw contract (D143).** Component-owned views destroy and
  remount on the next patch; router-owned views stay mounted on their committed
  route. Each console message names its outcome.
- **Reserved module-scope script bindings** are rejected with a positioned
  error instead of colliding silently (D133).
- **`save()` and `delete()` serialize behind one per-record write chain (D132),**
  so interleaved verbs cannot reorder.
- **Date formatters cache their `Intl` objects** (roughly 30x on repeated
  formatting).
- **Route-path shape has one owner (D126).** The router and the SSG classified
  and validated path shape independently with different rules; both now share
  `router/routePath.js`. Prerender output may no longer silently overwrite a
  public asset.
- **Async `data()` is serialized**, persistence batches its writes, and the
  SSG takeover path is kept out of plain SPA bundles (D130).

## 0.3.1 — 2026-07-25

Republish of the 0.3.0 feature set with correct registry metadata. No code
changes.

- **Fixes the broken 0.3.0 publish (D120).** The root package is now published
  as the packed tarball (`npm publish ./magic-spells-puzzle-<version>.tgz`),
  never as a directory publish, and `prepublishOnly` refuses the directory path
  outright. `npm run verify:published` inspects what the registry actually
  resolves against.

## 0.3.0 — 2026-07-25 — **deprecated, do not use**

This version installs the CLI shim with no platform binary: its registry
metadata carries no `optionalDependencies`, so `puzzle` exits 1 on every
machine. **Use 0.3.1**, which is the identical feature set correctly published.
The features below all ship in 0.3.1.

### Breaking

- **Production source maps are opt-in (D88).** Production builds emitted a
  linked `.js.map` unconditionally — roughly 468 KB beside the bundle on the
  todos example, exposing original source structure on any deploy. Set
  `build.sourceMap: true` to restore it.
- **Managed head tags are build-time only (D111).** `syncTags` is gone from the
  browser; `og:*`, `twitter:*`, and `canonical` are produced by the SSG at build
  time and baked per page into prerendered HTML. An SPA-only app that relied on
  these being applied at runtime will no longer see them. The tab title is
  unaffected — `syncTitle` still runs on every navigation in every mode.
- **`dev.proxy` rejects two prefix shapes at config load (D110):** `/` (the root
  proxy) and two keys that name the same route after trailing-slash
  normalization. The first was a documented feature; the second used to crash
  the dev server.
- **A bare `YYYY-MM-DD` is a calendar date (D114).** `date`, `time`, `datetime`,
  and `timeago` parse it as local midnight instead of the ES spec's
  UTC-midnight rule, and `in_timezone` passes it through untouched — a day names
  no instant. `{ post.publishedAt | date }` of `"2026-07-24"` now renders
  `07/24/2026` for every reader; previously anyone west of UTC saw `07/23/2026`.
  Values carrying their own time or zone are untouched.

### Added

- **`@magic-spells/puzzle/testing` (D94)** — `mountView`, `createTestApp`,
  `settled`, `measureRenders`, `installFakeAnimate`, `installFakeObserver`. A
  correct `settled()` is framework-owned knowledge: `data()` is async and
  last-wins, the store flush is rAF-scheduled with a `document.hidden` branch
  and a 220 ms fallback, navigation is load-then-atomic-commit, and jsdom ships
  neither WAAPI nor IntersectionObserver.
- **`@magic-spells/puzzle/fixtures` (D95/D98)** — `store.seed(type, n)`
  generates believable records from the schema alone, and
  `static adapter = { mock: … }` serves the adapter verbs from an in-memory
  collection with configurable latency and failure rate. Self-contained and
  self-attaching; bundled into an app only by the `--fixtures` flag on
  `puzzle dev` / `puzzle build`.
- **`beforeRequest` adapter hook (D91).** Every adapter fetch routes through one
  private `Store._fetch(url, init, context)`, and `beforeRequest` shapes the
  `init` before it goes out — auth headers, `credentials`, an `AbortSignal` —
  across the whole adapter surface at once. Previously the read path was a bare
  `fetch` with no init object, so an app with token auth could not use the D21
  read path at all.
- **Build errors appear in the browser (D92).** The reload channel carries typed
  events, the dev server retains the current error so late-connecting clients
  see it, and a first-ever failed build serves a self-healing error shell
  instead of a bare 404.
- **Router focus management and route announcement (D93).** After every
  committed navigation the router moves focus to the incoming view's root and
  announces the new title in a framework-owned live region. `focusBehavior`
  mirrors `scrollBehavior`: omit for the default, `false` to opt out, a function
  to choose the target.
- **DevTools runtime bridge (D100).** A dev-only bridge speaking a versioned
  wire protocol. The extension lives in its own repo,
  `magic-spells/puzzle-devtools`, and never imports framework internals. With no
  hook installed every touchpoint is a no-op and production DCE removes the
  module.
- **Feature-usage tree-shaking (D89)** driving runtime DCE defines.
- **`puzzle upgrade skills`**, and `puzzle add skills` asks before replacing an
  installed skill (D97/D99).

### Fixed

- **`store.findOne('post', this.params.id)` finds numeric-id records (D112).**
  The record map keys number primary keys by their string form via one helper
  applied at every id-keyed access. Record fields are never touched — a numeric
  server id stays a number on the record.
- **Static output always emits history-style hrefs (D117).** A configured
  `hash`/`memory` `routerMode` is warned as ignored rather than producing
  unusable links.
- **The SSG stops entity-escaping `<script>` and `<style>` contents (D113).**
- **Mount-failure recovery keys off the instance (D115);** preloaded views are
  exempt.
- **Lifecycle hook containment (D118).** Mount cycles carry a generation token
  so stale continuations bail, reveal hooks are guarded so content is never
  stranded, and `render() -> null` clears.
- **Router settlement (D119).** A double-click push returns the in-flight
  promise, and announcement falls back past an unchanged title.
- **CLI:** `generate --path` resolves symlinks, `pieces install` fails before
  writing, dead SPA route metadata warns, and `listenDev` validates the port
  range.

## 0.2.0 — 2026-07-24

### Breaking

- **`.pzl` section tags are singular.** `<scripts>` → `<script>`, `<styles>` →
  `<style>`. This includes `<script lang="ts">` and `<style scoped>`.
- **`output: 'static'` now means true static; the old behavior is
  `output: 'hybrid'` (D81).** The D67 mode — prerendered pages plus the full SPA
  bundle plus router takeover — is renamed `output: 'hybrid'` /
  `puzzle build --hybrid`, byte-identical. **If you were using
  `output: 'static'`, rename it to `'hybrid'` to keep the behavior you had.**

### Added

- **True static-pages output (D81).** `output: 'static'` emits per-route
  content-complete HTML with no router, no SPA takeover, and no history API —
  navigation is plain `<a>` page loads. Each page ships a small ES module that
  mounts only its own components over the prerendered markup.
- **Path-shaped links (D79).** `router.url(path)` encodes a path-shaped route
  into the mode-appropriate href — `/x` in path mode with the base prefix,
  `#/x` in hash mode with an in-fragment base, unchanged in memory mode — and
  the built-in `link` formatter exposes it to templates:
  `href="{ '/collections/' + c.id | link }"`. Closes the last seam where a `#`
  had to appear in app code.
- **Route guards (D87).** Any route node may declare `guard: fn`
  (`({ to, from, ctx }) => verdict`). A navigation runs every guard along the
  matched chain root → leaf, sequentially, first failure wins, before any
  view/layout construction and before the load gate. Guarding a top-level route
  locks its whole layout subtree with one declaration.
- **Route head management (D84)** — the four reserved `meta` fields, with
  `document.title` sync.
- **Router query snapshot and `replace()` (D83).**
- **`flip` attribute (D85)** — FLIP-animates keyed reorders,
  translation-only and reduced-motion aware.
- **`@event:outside` modifier (D86)** — document-capture outside-dismiss.
- **Compiler a11y warnings (D82).** Five template mistakes warn (never error)
  with exact source positions; generated JS is unaffected.
- **Dev port scan (D90).** A busy port is no longer fatal — `puzzle dev` binds
  the first free loopback port at or above `--port` (default 3000, at most 10
  candidates) and reports what it bound. `--strict-port` restores
  bind-or-fail.

## 0.1.2 — 2026-07-22

- **Embedded agent skill and `puzzle add skills` (D78).** The skill is
  self-contained — no external references.
- **`dev.proxy`** — point a same-origin path at a local backend from
  `puzzle.config.js`, so development requests need no CORS setup.
- **Public `store.upsert()`** — merge a server payload for a custom action
  response without going through a declared adapter verb.
- Datastore fixes: `record.delete()` is self-idempotent (a second call
  resolves instead of rejecting), and `createRecord` enforces primary-key
  parity with `Model.validate()` — a blank `.primary().required()` key is
  rejected rather than silently generated.

## 0.1.1 — 2026-07-22

- **`puzzle init` prompts (D77)** — TTY-gated template and TypeScript
  selection.

## 0.1.0 — 2026-07-22

First public release. SPA-first browser runtime with a Go/esbuild compiler for
single-file `.pzl` components: reactive `data()`, a model/store layer with
adapters, relationships, schema validation, persistence, and write sync;
chainable display formatters; nested routing with layouts and outlets; morph
transitions; DOM islands; skeletons; and the `puzzle` CLI (`init`, `dev`,
`build`, `generate`, `add`, `doctor`, `info`).
