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

**A failed load is a failed push.** The failure happens before any fresh instance exists (D19/D61), so URL, history and tree are untouched and a pop's URL is put back. It reports through `onError` as the `navigation` phase, and `push()`/`replace()` resolve `{ ok: false, reason: 'error', error }` (D182) at the moment they always have; `errorView` retry re-enters the ordinary same-location rebuild (D145). With nothing committed yet no instance exists to hold an error view, so the container stays empty.

**Beside it, a new build finishes the navigation as a document load.** In production a failed load is usually a tab opened before a deploy: the deploy renamed the content-hashed chunks and removed the old ones, so every retry in place fails the same way (a 404, or the host's `index.html` failing the module MIME check). So after the failure is reported and the navigation has resolved, the router asks `onNewBuild` (`lazy.js`) whether the D203 build file names another build than the shell's `puzzle-build` meta. Only then, and only while the failed navigation still owns the token (nothing has navigated since, `onError` included), `#commitLocation` writes the target URL and `location.reload()` loads it, which fetches the current shell and build and lands on the target.
- History follows the verb: a push adds one entry for the target; a replace rewrites the current entry; a guard redirect inherits its navigation's verb (D87), so the denied URL never enters history; a pop's entry, whose URL recovery has already put back, is rewritten to the target. The commit passes `replace: true`, which a push's own branch outranks.
- A reload, not `location.assign`: assigning a hash-mode URL changes only the fragment and loads no document. Path mode asks `router.url('/puzzle-build.json', { locale: false })` (routerBase, never the locale prefix); hash mode asks `puzzle-build.json` beside the document. Memory mode has no document URL and makes no check.
- Everything else stays the failed push above: the same build (a chunk this deploy is itself missing, or a programmer's mistake: no promise, no default export, not a view, a module that threw), a failed request (offline), a body that is not the build file, a document without the meta (an embed, `puzzle dev`, a shell with no `</head>`), storage that throws.
- **A tab never reloads a document whose build id is the one it just reloaded away from**, so a host serving a stale cached shell costs one wasted reload, not a loop. Just before `location.reload()`, `onNewBuild` writes the id it is leaving to `sessionStorage.puzzleBuild`; a document whose own id equals that marker is a stale shell the reload did not replace, so it makes no request and never reloads. Every other mismatch reloads, so a later deploy or a rollback still reloads a tab that reloaded before. The marker is written only when the reload happens (the callback returns true only while the failed navigation owns the token), so a superseded check leaves it alone. The rule holds however the app navigates afterwards: an `onError` that sends an empty page home, a `mounted()` redirect into a lazy route, a guard that bounces through a login view that navigates back.
- Navigation #0 checks like any other navigation. A heuristically cached old `index.html` (a host with no cache headers) fails its first lazy load, reloads once and revalidates; a first load that raced a deploy heals the same way.
- What the rule does not cover: a tab that reloads into a stale shell stays on that build until the user reloads, and a rolling deploy that serves two builds by turns can still bounce a tab between them. No code handles either; the host must serve a fresh `index.html` after a deploy.
- Guards ran before resolution, so the reload never bypasses one; the browser still runs the page's own `beforeunload`. In development the dev server writes no build file and its live reload already reloads open tabs, so a failed load there stays put.

**Asymmetric memoization:** fulfillment is cached for the marker's lifetime; rejection is never cached (the in-flight slot clears before any consumer sees the outcome, so retry reaches the loader again); concurrent navigations share one in-flight promise. Config-time errors are plain `Error`s; load-time failures are `TypeError`s. A failed prefetch (D195) is not a navigation: it reports nothing and makes no build check, and the click after it loads again.

**No loading UI.** The previous view stays mounted until the incoming one commits — a lazy route behaves like a slow route.

**Build and prerender.** With `build.splitting: true` (D160) each loader becomes a chunk under `dist/chunks/`; with it off esbuild inlines the import and `lazy()` still works. `examples/blog` splits its `/settings` section this way. Both prerender modes await the markers; static per-page module collection reads `__pzlModule` off the resolved class, so static output has no runtime laziness and no router, and gets no build file. Hybrid pages inherit the shell's meta and reload like the SPA they become; the reloaded URL fetches that page's prerendered HTML.

**Cost containment (preserve these):**
- Per navigation: an entry with no markers stays synchronous — no allocation, no microtask. A warm lazy route loads nothing, but still yields one microtask: `#navigate` always awaits the resolver.
- Per bundle: `router/lazy.js` sits behind the D89 `__PUZZLE_HAS_LAZY__` define, false when no project source calls `lazy()`. So `validateRouteView` lives in `router.js`, and the shared `isViewClass`/`describeValue` live in `router/viewClass.js`, so neither module imports the other. The build check, the marker and the reload live in `lazy.js` for the same reason, not in a router method, which esbuild never removes, and the router hands it a callback that writes the URL and returns whether it owned the token: a new name in the folded call site shifts the minifier's naming in apps without `lazy()` by a few bytes. An app without `lazy()` pays nothing in JS (`examples/blog`, which uses markers, pays 183 B gzip, 23 of them the tab marker); every SPA and hybrid shell carries the 46-byte build meta (D203).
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
- A blind reload on the router's first failed load, with no build check — reloaded offline tabs into the browser's offline page, reloaded a broken deploy that lacks the chunk too (then landed on an empty target), and reloaded every programmer's mistake once. The build file says whether reloading can help, so none of those cases reload.
- Awaiting the build check before `push()` resolves — changes when every failed lazy navigation settles (a request later) for an answer that matters only when the page is about to unload anyway.
- Never checking on navigation #0 (its document taken as the newest the host gives), with no other limit — holds only for an app that never navigates by itself. On a host serving a stale shell and entry beside the new chunks and build file, an app whose `onError` sends an empty first page home and whose home view redirects into a lazy route reloaded 412 times in 4 s (review, real browser). It also leaves a heuristically cached old shell stuck, since its first navigation never checks.
- That rule plus a module-level `spent` flag set by a failed navigation #0 — the document stops reloading only when its first navigation fails. A guard that redirects to a login view whose `mounted()` navigates back into the lazy route commits navigation #0 on the login page, so its later failure is not #0 and the tab reloaded 451 times in 4 s on Chromium (review).
- A per-router `WeakSet` for that budget — the same gap for about 30–40 B gzip more, and a reload replaces the document, not the router.
- The tab marker it became: one rule in place of both, keyed on the build rather than on which navigation failed, so it holds however the app navigates. Without it `stale-chunk.spec.js` counts 116–229 loads in 2 s across both loop apps and both browsers; with it, 2.
- `location.assign(target)` — loads no document in hash mode.
- An opt-out or hook — no consumer needs one, and an app that wants different handling still hears every failure through `onError` first.

## Consequences

Route validation is stricter: a non-view value fails at `Router` construction, not first navigation.

A deploy no longer strands open tabs: the next click into a section they have not loaded lands on the new build, as long as the host serves the build file uncached and a fresh `index.html` after the deploy ([[DECISION-D203-BUILD-FILE]]). Keeping the previous chunks for a while after a deploy (README, splitting) still spares those tabs the reload. The marker costs one `sessionStorage` key per tab (`puzzleBuild`, the id last reloaded away from) and 23 B gzip in apps that use `lazy()`.

[[DECISION-D195-LINK-PREFETCH]] calls the same resolver before the click (intent or scroll into view). It keeps this card's guard rule by default: an automatic prefetch skips a guarded route, and only a link that asks by name, or `router.prefetch()`, loads one.

Tests: `tests/router-lazy.test.js`, `tests/router-lazy-reload.test.js` (the build check, every verb, navigation #0 and its guard redirect, what stays put, and the marker: a reload writes the id it left before it reloads, a document carrying the marker makes no request, a later deploy or a rollback reloads again, a superseded check leaves it unset, storage that throws stays put; `sessionStorage` is cleared before each test), and `tests-browser/stale-chunk.spec.js` (a real deploy under an open tab on 404 and rewrite hosts, path and hash mode; a broken deploy of the same build and a failed request for the file stay on the page; two apps that navigate by themselves, home going on into the lazy route with an `onError` that sends an empty page home, and a guard bouncing through a login view, load once on an up-to-date host and twice on a host serving a stale cached shell).
