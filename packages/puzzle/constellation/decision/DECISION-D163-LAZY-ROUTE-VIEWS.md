---
name: 'D163 — Lazy route views: the branded lazy() marker, resolved after guards'
status: verified
connections:
  - DECISION-D160-SPA-CODE-SPLITTING
  - DECISION-D159-ROUTER-MODE-FACTORIES
  - DECISION-D89-FEATURE-USAGE-TREESHAKE
  - DECISION-D87-ROUTE-GUARDS
  - DECISION-D19-NAVIGATION-COMMIT
  - DECISION-D61-ATOMIC-LOCATION-COMMIT
  - DECISION-D145-ERROR-BOUNDARIES
  - DECISION-D30-NESTED-ROUTES
  - DECISION-D81-STATIC-PAGES-MODE
  - COMPONENT-ROUTER
  - COMPONENT-SSG
  - FILE-ROUTER
  - DOC-SPEC-ROUTER
  - DOC-RELEASE-SURFACE
  - DECISION-D195-LINK-PREFETCH
verified_at: '2026-11-29T03:26:33.856Z'
verified_sha: b1a93350122402e98eabda60cdda947c48136c14
---

## Context

D160 splits what app code `import()`s itself. Route views are the other natural split point: a section's classes should download on first navigation, not ride in the initial bundle. This card owns the authoring surface, when the download starts, and what a failed download does.

## Decision


A route's `view` or `layout` may be a `lazy()` marker:

```js
import { lazy } from '@magic-spells/puzzle';
export default [
  { path: '/settings', view: lazy(() => import('./views/settings/Settings.pzl')), layout: DefaultLayout,
    children: [{ path: '', view: lazy(() => import('./views/settings/General.pzl')) }] },
];
```

**Branded marker; a bare function is an error.** `lazy(loader)` returns a frozen empty object registered in a module WeakMap; `isLazyView` is a membership test, so markers can't be forged. The Router accepts a `PuzzleView` subclass or a marker in every view/layout position and rejects anything else while the route table compiles (after the older path/layout/guard/transition-mode validators, so their diagnostics keep precedence). A bare function gets its own message steering to `lazy()` — Puzzle never guesses class vs loader.

**Resolution runs after guards, before construction.** In `#navigate`, markers resolve after every inherited D87 guard allows the navigation and before the reuse calculation, any constructor, or any `data()`:
- A blocked or redirected route never downloads (no leaking gated code).
- Reuse compares resolved classes, so a lazy layout resolving to the current class is reused.
- Every marker in the matched chain (each level's view plus the top-level layout) starts before anything is awaited, then resolves through one `Promise.all`.

**A failed load finishes as a document load, once per router.** In production a failed load is a tab opened before a deploy: the deploy renamed the content-hashed chunks and removed the old ones, so the tab's route table names files that no longer exist, and every retry in place fails the same way (a 404, or the host's `index.html` failing the module MIME check). The router reports the error through `onError` (phase `navigation`), then finishes the navigation the one way that still works: `#commitLocation` writes the target URL as the verb's commit would, and `location.reload()` loads it, which fetches the current `index.html` and build and lands on the target.
- History follows the verb: a push adds one entry for the target; a replace rewrites the current entry; a guard redirect inherits its navigation's verb (D87), so the denied URL never enters history; a pop is already on its entry, which is reloaded rather than put back. The scroll position of the page left is saved as on any push.
- A reload, not `location.assign`: assigning a hash-mode URL changes only the fragment and loads no document, and a reload revalidates `index.html` where an assign may reuse a cached one. Path mode (with or without `routerBase`, locale prefix included) and hash mode both write the URL and reload. Memory mode has no document URL and stays put.
- `push()`/`replace()` resolve `{ ok: false, reason: 'error', error }` (D182): nothing committed in the unloading document.
- Guards ran before resolution, so the reload never bypasses one; the browser still runs the page's own `beforeunload`.
- Every rejection counts, a programmer's mistake included: a loader that returns no promise, a module with no default export, a value that is not a view, a module that threw while evaluating. The router cannot tell a mistake from a missing chunk in general, so each gets the one reload and then fails in place in the new document, where the developer sees the same `TypeError` reported at navigation #0.

**Only the router's first failed load, and never navigation #0.**
- `firstLoadFailure(router)` in `lazy.js` keeps a `WeakSet` of routers that have had a load fail, and marks the router on its first call. The router asks it on navigation #0's failure (or a guard redirect continuing it) always, and on any other navigation's failure only while that navigation still owns the token. Only a non-initial first failure reloads.
- Navigation #0 ran in the newest document, so it never reloads, and it always uses up the reload. This holds even when `onError`, which runs before the check, navigates synchronously: the token has moved, but navigation #0's failure still counts, so an app that sends the empty first page home and then back into the broken route cannot reload again.
- Any other navigation counts only while current: a superseded failure (an impatient second click) does nothing and keeps the reload for the navigation that won. An `onError` that navigates synchronously from a non-initial failure takes the navigation over the same way, so no reload happens for it.
- A reload always lands with navigation #0 on the route whose load failed. If the failure survives the reload (a broken deploy, a module that throws while evaluating) navigation #0 fails there and uses up the new router's reload: the address bar stays on the target and the container is empty, since nothing committed yet holds an error view. Any later failure in that document stays put. The one loop left is outside the router: an app or host that redirects the target away on load (a guard that bounces deep links, plus an index redirect) and then navigates back into the broken route by itself reloads each time; no code handles that.
- Offline without a cached shell the browser shows its own offline page for the target URL, as a multi-page site would, and runs no script.
- In development the reload is a full page load: it does not keep the dev server's state snapshot. It fires when the dev server was restarted under an open tab or a lazy module throws while evaluating.

**Every other failure is a failed push.** A second failure, navigation #0 or memory mode: the failure happens before any fresh instance exists (D19/D61), so URL, history and tree are untouched and a pop's URL is put back. It reports through `onError` as the `navigation` phase; `errorView` retry re-enters the ordinary same-location rebuild (D145). With nothing committed yet no instance exists to hold an error view, so the container stays empty.

**Asymmetric memoization:** fulfillment is cached for the marker's lifetime; rejection is never cached (the in-flight slot clears before any consumer sees the outcome, so retry reaches the loader again); concurrent navigations share one in-flight promise. Config-time errors are plain `Error`s; load-time failures are `TypeError`s. A failed prefetch (D195) is not a navigation: it neither reloads nor counts toward the router's one reload, and the click after it loads again.

**No loading UI.** The previous view stays mounted until the incoming one commits — a lazy route behaves like a slow route.

**Build and prerender.** With `build.splitting: true` (D160) each loader becomes a chunk under `dist/chunks/`; with it off esbuild inlines the import and `lazy()` still works. `examples/blog` splits its `/settings` section this way. Both prerender modes await the markers; static per-page module collection reads `__pzlModule` off the resolved class, so static output has no runtime laziness and no router, and is unaffected by the reload rule. Hybrid output reloads like the SPA it becomes; the reloaded URL fetches that page's prerendered HTML.

**Cost containment (preserve these):**
- Per navigation: an entry with no markers stays synchronous — no allocation, no microtask. A warm lazy route loads nothing, but still yields one microtask: `#navigate` always awaits the resolver.
- Per bundle: `router/lazy.js` sits behind the D89 `__PUZZLE_HAS_LAZY__` define, false when no project source calls `lazy()`. So `validateRouteView` lives in `router.js`, and the shared `isViewClass`/`describeValue` live in `router/viewClass.js`, so neither module imports the other. The reload rule's state (the `WeakSet`) lives in `lazy.js` for the same reason, not in router fields, which esbuild never removes: an app without `lazy()` pays nothing for it (70 B gzip in `examples/blog`, which uses markers).
- A marker reaching a compiled-out build falls through to `validateRouteView`'s throw, which names the gate — never mistaken for a class. That happens when routes come from an installed package: the scan reads `lazy()` from the project's scripts only, never from a package (the package walk reads `.pzl` files only, D89).
- The resolver stays out of `ssg/assemble.js`, which is shared with the static browser kernel; only the Node prerender resolves markers and hands the classes in.

## Alternatives


- Detecting a bare function as a loader — class-vs-function heuristics break under minifiers and transpiled classes.
- A separate `lazyView:` field — two fields for one position need a precedence rule.
- Splitting on by default — `dist/` shape is a deployment concern (D160); `lazy()` is the authoring seam, splitting the packaging switch.
- Route-level loading view / suspense — would fork the D39 skeleton story into two loading systems.
- Resolving before guards to overlap the download — leaks gated code on refused navigations.
- Caching rejections with a manual invalidation API — makes the common transient-failure retry need extra code.
- Leaving a failed load as a failed push everywhere, for the app's `onError` to handle — after a deploy the click does nothing, visibly, on every retry; every app would have to match browser-specific error messages to recover, and production builds strip `console`, so an app whose `onError` only logs shows nothing at all.
- `location.assign(target)` — loads no document in hash mode and may serve a cached `index.html`.
- Reloading on every failed load — an app that navigates on its own after a failure (from `onError`, or from a view's `mounted()`) could reload forever against a broken deploy.
- Counting navigation #0's failure only while it owns the token — an `onError` that navigates runs before the check, moves the token, and left the reload unspent: the next failure in that fresh document reloaded again, a loop.
- Exempting the deterministic misuses (no promise, no default export, not a view) from the reload with a private error subclass — bytes and lines for a partial nicety: a module that throws while evaluating, the commoner mistake, looks like a missing chunk and reloads anyway, and every misuse still ends in place after one reload.
- Checking for a new build first (fetching `index.html` or a manifest) — more code and a request; the failed load already says the build is unusable.
- An opt-out or hook — no consumer needs one, and an app that wants different handling still hears every failure through `onError` first.

## Consequences

Route validation is stricter: a non-view value fails at `Router` construction, not first navigation.

A deploy no longer strands open tabs: the next click into a section they have not loaded lands on the new build. Keeping the previous chunks for a while after a deploy (README, splitting) still spares those tabs the reload.

[[DECISION-D195-LINK-PREFETCH]] calls the same resolver before the click (intent or scroll into view). It keeps this card's guard rule by default: an automatic prefetch skips a guarded route, and only a link that asks by name, or `router.prefetch()`, loads one.

Tests: `tests/router-lazy.test.js`, `tests/router-lazy-reload.test.js` (the reload rule), and `tests-browser/stale-chunk.spec.js` (a real deploy under an open tab, 404 and rewrite hosts, hash mode, a broken deploy reloading once).
