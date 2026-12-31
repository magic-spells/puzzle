---
name: D209 — puzzle dev swaps templates and stylesheets in the open page
status: built
connections:
  - DECISION-D27-FAST-DEV-REBUILDS
  - DECISION-D57-HMR-STATE-RELOAD
  - DECISION-D92-DEV-ERROR-OVERLAY
  - COMPONENT-DEV-SERVER
  - COMPONENT-CODEGEN
  - COMPONENT-DEVSTATE
  - FLOW-DEV-REBUILD
  - TEST-BROWSER-SMOKE
  - TEST-BUILD-AND-DEV-PIPELINE
code_refs:
  - client-runtime/hot.js
  - compiler/internal/codegen/hot.go
  - compiler/internal/plugin/hot.go
  - compiler/internal/plugin/source.go
  - compiler/internal/build/watch_hot.go
  - compiler/internal/build/watch_static_hot.go
  - client-runtime/devfields.js
  - compiler/internal/dev/updates.go
  - compiler/internal/dev/client.js
---

# D209 — puzzle dev swaps templates and stylesheets in the open page

## Context

A save took about 330 ms to reach the screen in a 10-component app and about 750 ms
in a 1,000-component one. Most of the first figure was fixed waiting (a 150 ms
debounce, a 100 ms reload coalescer, a 150 ms Tailwind poll). Most of the difference
was esbuild linking the whole bundle and the browser running it again. `.pzl`
compilation was a few milliseconds in both: esbuild already kept the unchanged files.

## Decision

In every output mode, an edit that changes only templates or styles is
applied to the open page. Every other edit still reloads with state restored
([[DECISION-D57-HMR-STATE-RELOAD]]).

1. **The page gets the edit before the bundle does.** `WatchBuilder.HotUpdate`
   compiles only the saved `.pzl` files and sends their render functions and the
   collected `<style>` CSS. The full bundle runs right after, so `dist/` is current
   for the next load. The time to the screen does not grow with the app.
2. **A patch is the render members as a function body.** `codegen.Options.Hot` makes
   each dev module end in a `hotModule(id, Class, hash, bindings)` call from
   `@magic-spells/puzzle/hot`; `bindings` are getters for the module-scope names its
   template reads. A patch assigns new `render`/`renderSkeleton` to the class already
   running, so instances, state, focus and typed text stay.
3. **It declines when unsure.** `hash` covers the script, its language, the class name,
   the mode and the skeleton attributes. A changed hash, a template that needs a binding
   the page does not have, a `<Component is>` that reads a mutable binding, a changed
   feature define or library function, or a view that has already failed all mean a
   reload.
4. **Per-view caches reset once per swap.** Static vnodes, handlers and list blocks
   are numbered by template position, so the first render of the new template drops
   what the old one stored. A child the diff remounts gets its predecessor's local
   state back by the D57 key.
5. **Revisions, not events.** Each page is served with the revision of the bundle on
   disk and each update says `from` and `to`. A page that finds a gap asks
   `/__puzzle/updates?rev=N`, so an update sent while a page loads, or while the
   leader tab changes, is not lost. Revisions start from the clock, so a page that
   outlived its dev server reloads.
6. **A stylesheet swaps by itself.** Tailwind's output, collected `<style>` CSS and
   `public/*.css` replace their `<link>` once the new sheet has loaded; the template
   never waits for Tailwind. A finished bundle asks for a reload only when an output
   other than a stylesheet or source map changed.
7. **A file caught mid-save is read again.** Editors often save by emptying a file and
   then writing it. An empty `.pzl` looks like a script edit, so `readSource` retries for up
   to 50 ms before it believes one.

8. **Typed text follows its control.** Text in a control with no `value` or `checked`
   binding lives only in the DOM. The page reads those controls before a swap and refills
   the ones it made again, focus included. A control still on the page keeps its own text
   wherever it moved. The others are matched by tag, type, `id`, `name`, `placeholder` and
   `aria-label`, then by order, and only when as many of that kind were made as went away.
   A select's choice is kept by option value. Content the new code set itself wins. No
   event is dispatched. A reload carries the same text in the D57 blob, without focus, and
   puts it back only on the same URL. That blob is in `sessionStorage`, so fields that look
   like passwords, card details or one-time codes are left out, judged by type,
   `autocomplete` and name.
9. **Static pages swap too.** They mount the same compiled views, so
   `StaticWatchBuilder.HotUpdate` sends the template and the rebuild behind it renders the
   pages for the next load. It declines a batch holding (or deleting) any file that is not a `.pzl`,
   because content read in `beforeMount` is in no bundle. Until that rebuild lands, a
   request for a page waits, so a page that must reload is not handed the old HTML. If
   the rebuild fails, open pages stay under the build error until one lands. The
   previous page bundles stay in `dist/` until the next reload, since an open page may
   still load one of their lazy chunks.

## Consequences

- The swap code is only imported by compiled dev modules, so production bundles hold
  none of it (`TestBuildDevDefineDCE`).
- A script edit still costs a bundle and a reload. In a very large app esbuild's link
  step dominates it.
- The bundle behind a hot update runs in the watcher's callback, so a save made during
  it waits for it to finish.
- Unkeyed siblings follow the ordinary diff: markup inserted above an unkeyed input
  recreates the input. Inputs that nothing tells apart lose their text when their number
  changes.
- A static page's stylesheet arrives with its rebuild, so a new class shows unstyled for
  that long. A static reload keeps no state: such a page has no app to snapshot.
- A page whose CSP forbids `eval` reloads instead: patches are run with `new Function`.

## Alternatives rejected

- **Reloading when a swap would recreate an input** — a reload loses the same text.
- **Full module replacement**, with script edits swapped too — live instances keep old
  closures, fields and subscriptions, so correctness would depend on each view.
- **Unbundled dev modules served one by one** — a second module graph beside the
  production one, and hundreds of requests per load.
- **Swapping after the bundle** — simpler, but the wait grows with the app.
- **Watching Tailwind's output file** — an atomic replace drops a file watch, so the
  private output directory is watched.
