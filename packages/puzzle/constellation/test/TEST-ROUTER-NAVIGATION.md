---
name: Router navigation, matching, and commit atomicity
kind: integration
status: verified
framework: vitest
connections:
  - COMPONENT-ROUTER
  - FILE-ROUTER
  - FILE-ROUTE-TREE
  - FLOW-NAVIGATION
  - STATE-NAVIGATION
  - DOC-ROUTER
  - DECISION-D19-NAVIGATION-COMMIT
  - DECISION-D30-NESTED-ROUTES
  - DECISION-D33-ROUTER-SCROLL
  - DECISION-D34-HASH-ROUTING
  - DECISION-D41-SCROLL-ANCHORS-PERSISTENCE
  - DECISION-D42-MEMORY-MODE
  - DECISION-D47-ROUTE-SNAPSHOT
  - DECISION-D51-ROUTER-BASE-PATH
  - DECISION-D195-LINK-PREFETCH
  - DECISION-D196-NAMED-ROUTES
  - DECISION-D61-ATOMIC-LOCATION-COMMIT
  - DECISION-D79-LINK-FUNCTION
  - DECISION-D83-QUERY-REPLACE
  - DECISION-D84-HEAD-MANAGEMENT
  - DECISION-D87-ROUTE-GUARDS
  - DECISION-D93-ROUTER-FOCUS-MANAGEMENT
  - DECISION-D146-TRANSACTIONAL-ANCESTOR-REFRESH
  - DECISION-D159-ROUTER-MODE-FACTORIES
  - DECISION-D163-LAZY-ROUTE-VIEWS
  - DOC-TESTING
verified_at: '2026-11-30T22:20:04.042Z'
verified_sha: a94c72c494bc858a1b746e75361135faa84d0701
notes:
  - kind: state
    text: >-
      0.10.1 adds tests/router-lazy-reload.test.js (22 jsdom tests; fetch stubbed with
      vi.stubGlobal, the shell's puzzle-build meta added to document.head, sessionStorage cleared
      before each test). A newer build reloads after push (which resolves 'error' before the build
      file answers, and has written the marker by the time it reloads), replace, pop, both
      guard-redirect verbs and navigation #0 (direct, and through a guard redirect; the entry is
      rewritten); the file is asked under routerBase, without the locale prefix, and beside the
      document in hash mode; a tab that reloaded before reloads again for a later deploy or a
      rollback. The same id, a rejected fetch, a non-JSON body, JSON without an id, no meta (no
      request), a document carrying the marker (no request), storage that throws (no request), a
      navigation that took over during the check (marker left unset) or before the failure landed,
      memory mode and a failed prefetch all stay put. jsdom cannot perform location.reload(); it
      reports "Not implemented: navigation" through console.error, which the tests count.
      tests-browser/stale-chunk.spec.js builds a temp split app (port 4176), deploys v1 then v2
      under an open tab and checks a click loads the new build on a 404 host and an
      index.html-rewrite host, each in path and hash mode; a chunk the running build itself lacks,
      and a failed request for the build file, stay on the page. Two apps that navigate by
      themselves (home going on into the lazy route with an onError that sends an empty page home; a
      guard bouncing through a login view) load once on an up-to-date host and twice on a host
      serving the v1 shell and entry beside v2's chunks and build file (116-229 in 2 s without the
      marker), on Chromium and WebKit. router-lazy, router-failed-pop-url and
      router-guard-redirect-pop-url are unchanged from 0.10.1: their documents carry no meta, so a
      failed load stays put without a request.
---

# Router navigation, matching, and commit atomicity

The largest suite, guarding the sharpest invariant: navigation loads before it commits,
and URL, history, mounted tree, route snapshot, outgoing scroll save and reused-ancestor
state commit together or not at all. The machine it exercises is [[STATE-NAVIGATION]].
Run with `npx vitest run tests/router tests/route-tree-shared tests/auth-example`.

- **Core** (`router`, `router-nested`, `router-constructor-throw`, `router-lazy`):
  initial navigation, commit ordering, cancellation under the monotonic token, nested
  chains (matching, prefix reuse, params-only chain refresh, ancestor re-render after a
  swap), failure and cancellation keeping the last good tree, constructor config
  rejection, `lazy()` route views.
- **`NavigationResult`** (`router-navigation-result`, D182): every outcome
  `push()`/`replace()` resolve: commit, block, supersession, not-found, error,
  `redirectedFrom`, `catchAll`; same-path pushes when idle and mid-flight; a duplicate
  push joining the in-flight promise.
- **Patterns** (`router-patterns`, `router-unicode`): regex metacharacters escaped in
  literal paths, a declared trailing slash insignificant, declaration-order shadow
  warnings, failure-safe param decode, non-ASCII literals held in encoded form.
- **Modes and base** (`router-hash`, `router-memory`, `router-base`,
  `router-shadow-links`): the three modes behind the mode factories, base path per mode,
  link interception (including inside shadow DOM), popstate, memory mode doing no
  document-level work.
- **URLs** (`router-url`): `router.url()` argument guarding, per-mode output, the `link`
  function.
- **Named routes** (`router-named-routes`, D196): the name table and duplicate names,
  `targetPath` params, encoding and errors, named targets in `url()`, `push()`,
  `replace()`, guards and `link` in every mode, and the same hrefs from hybrid prerender,
  the static stub and the static kernel's names island.
- **Scroll, focus, fragments** (`router-scroll`, `router-focus`, `router-fragment-pop`):
  scroll defaults, config, anchors, sessionStorage persistence; focus and announcement on
  commit, a view's own focus or `[autofocus]`, tabindex hygiene, skip cases, a custom
  behavior; a same-document fragment pop settles in place with no load, focus move or
  announcement.
- **Head** (`router-head`): title sync at the commit point only; hybrid takeover leaves
  prerendered tags.
- **Guards and failure** (`router-guard-redirect-pop-url`, `router-failed-pop-url`,
  `router-leave-hook-failure`): guard redirects and failed pops repairing the URL, a
  throwing leave hook not leaking the incoming chain. `auth-example` boots the compiled
  `examples/auth` over its mock backend: an async guard that refreshes before it lets
  you in, a named redirect to sign-in and back, a shared refresh, a 401 renewed by the
  error view, a restored session, and a sign-out that leaves nothing for the next user.
- **Reused ancestors** (`router-ancestor-transaction`,
  `router-prepared-commit-containment`, `handler-scope-navigation`, D146): overlapping
  prepares, conflicting-commit convergence, exception safety, the mid-gate scope fence,
  including handlers rendered by another view and callback props.
- **`router.views` and `agent`** (`router-views`, D183): the frozen leaf list and the
  `agent` route field's resolution and dev checks.
- **Link prefetch** (`router-prefetch`, D195): hover delay and cancel, touch and focus
  at once, lazy layouts, links a click would not take, Save-Data and 2g, hash mode,
  `data-prefetch` values and the `prefetch: false` default, the guard rule,
  `router.prefetch()` results, a named target, and retry after a failed load, `"visible"`
  links joining and leaving, no listeners for an eager table, teardown at `stop()`.
- **Route tree** (`route-tree-shared`): SSG enumeration and the router table agree.

Transitions and morphs are [[TEST-TRANSITIONS-MORPH]]; locale prefixes are
[[TEST-I18N]]; real-browser history is [[TEST-BROWSER-SMOKE]].
