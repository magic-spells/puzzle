---
name: D208 — static dev renders pages on request, then the rest in the background
status: planned
connections:
  - DECISION-D148-PREVIEW-AND-STATIC-DEV
  - DECISION-D154-STATIC-DEV-WARM-REBUILDS
  - DECISION-D155-ROUTE-LEVEL-INVALIDATION
  - DECISION-D92-DEV-ERROR-OVERLAY
  - COMPONENT-DEV-SERVER
  - FLOW-DEV-REBUILD
  - TEST-BUILD-AND-DEV-PIPELINE
code_refs:
  - compiler/internal/build/deferred_pages.go
  - compiler/internal/build/watch_static.go
  - compiler/internal/dev/dev.go
---

# D208 — static dev renders pages on request

## Context

`puzzle dev` on a static site rendered every page before it reported ready. On
a 222-page docs site that render was 1.2 s of a 2.5 s startup, and about 0.2 s
of it is Node loading the bundle and listing the routes: the rest is pages
nobody has asked for yet.

## Decision

The first build of a dev session renders only `/` and the catch-all (404) page.
Everything else in it is complete: every module compiled, every route listed,
every page bundle, stylesheet and public file in place. The ready banner prints
after that build and its time is the elapsed time.

- **On request.** A URL with no file whose page is waiting is rendered then
  (`StaticWatchBuilder.EnsurePage`), and the response waits for it. Requests for
  one route share a render. A `staticPaths` route renders all its pages at once,
  since the route is the unit the D155 filter names.
- **In the background.** After the banner, and after every successful save,
  `RenderRest` renders what is still waiting in one Node run. A page that fails
  there is reported like a failed build (terminal, overlay), so an error in a
  page nobody opened still shows. The other pages still render on request.
- **`/` is in the first build** because it proves app-wide setup runs: a
  `beforeMount` that throws fails the build before the banner, as before.
- **A rebuild and a late render never overlap.** The render reads the warm
  prerender bundle that the rebuild overwrites. A rebuild cancels the renders in
  flight and waits for them to stop; requests that arrive during it wait for it.
- **A save renders its own routes** (D155) and leaves waiting pages waiting. A
  full render leaves none. Only the first build that lands defers pages.
- **After a failed rebuild nothing is rendered late**: the warm bundle no longer
  matches `dist/`. A page with no copy yet answers with the build error; pages
  already on disk keep serving.
- **Late pages are moved into the served `dist/` one file at a time**, each
  rendered and linked in a private directory first. This is the one page write
  outside the staging swap; it only ever adds a file that was absent.

Once `RenderRest` finishes, `dist/` is byte-identical to `puzzle build --static
--mode development`. `puzzle build` renders every page, as always.

Measured on that site (4 cores, median of 5): ready 2.50 s → 1.69 s, a page on
request about 0.3 s while the background render runs, the other 221 pages 1.3 s
after ready.

## Alternatives

- **Render only the home page and nothing else until a save** — same startup,
  but every other URL is a 404.
- **On request only, no background render** — an error in an unopened page
  would first show in `puzzle build`, and the next save would find pages with no
  last-good copy to reuse.
- **Bind and print ready before compiling** — the banner's time would not be the
  compile's.
- **A Node process that stays alive and renders pages on demand** — about 5 ms a
  page instead of 0.3 s, but it needs its own protocol and lifetime. The
  background render makes the window in which it would help about a second long.
- **Defer pages on saves that reach every page too** — those saves have a
  last-good page to protect, which a failed render must keep serving.

## Consequences

- Quitting `puzzle dev` before the background render ends leaves `dist/`
  incomplete. It is a dev build; deploy from `puzzle build`.
- An app whose pages change shared module state while they render sees a
  different page order than one full render. D155's partial renders already do.
- Tests: `build/deferred_pages_test.go`, `dev/deferred_pages_test.go`.
