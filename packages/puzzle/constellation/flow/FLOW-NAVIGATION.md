---
name: Navigation pipeline
status: verified
triggers:
  - kind: manual
connections:
  - STATE-NAVIGATION
  - STATE-VIEW-LIFECYCLE
  - COMPONENT-ROUTER
  - COMPONENT-PUZZLE-VIEW
  - COMPONENT-VIEW-MANAGER
  - FILE-ROUTER
  - FILE-ROUTE-TREE
  - DOC-SPEC-ROUTER
  - DOC-VIEW-LIFECYCLE
  - DECISION-D19-NAVIGATION-COMMIT
  - DECISION-D61-ATOMIC-LOCATION-COMMIT
  - DECISION-D30-NESTED-ROUTES
  - DECISION-D47-ROUTE-SNAPSHOT
  - DECISION-D87-ROUTE-GUARDS
  - DECISION-D146-TRANSACTIONAL-ANCESTOR-REFRESH
  - DECISION-D145-ERROR-BOUNDARIES
  - DECISION-D39-SKELETON
  - DECISION-D33-ROUTER-SCROLL
  - DECISION-D84-HEAD-MANAGEMENT
  - DECISION-D93-ROUTER-FOCUS-MANAGEMENT
  - DECISION-D56-OVERLAP-TRANSITIONS
  - DECISION-D163-LAZY-ROUTE-VIEWS
  - DECISION-D182-NAVIGATION-RESULT
  - DECISION-D67-HYBRID-PRERENDER
  - DECISION-D140-TAKEOVER-MOUNT-RESTORATION
  - DECISION-D196-NAMED-ROUTES
verified_at: '2026-11-29T03:26:33.856Z'
verified_sha: b1a93350122402e98eabda60cdda947c48136c14
notes:
  - kind: state
    text: >-
      History/scroll while the browser sits on a popped entry (a pop still loading, or a navigation
      that superseded one): the browser has already moved to the popped entry and #scrollKey names
      it, but the window still shows the committed page. So (a) a popstate back onto the committed
      entry (Back then Forward during a slow load) supersedes a pop still loading and settles as a
      D41 fragment pop, which restores the committed entry's saved position, and the URL, tree and
      snapshot stay on the committed route; (b) step 3's departure capture is skipped (null) and a
      second popstate saves nothing, so no entry is given a position from a page it never showed.
      The committed page's position was saved when the first pop left it.
  - kind: state
    text: >-
      0.10.1 (D203): the lazy-resolution step (after guards, before construction) keeps its failure
      exit (onError, a pop's URL put back, 'error' resolved) and adds a follow-up beside it. Outside
      memory mode, unless the page's build id is the one this tab last reloaded away from
      (sessionStorage.puzzleBuild), the router fetches puzzle-build.json uncached; when its id
      differs from the shell's puzzle-build meta and no navigation has started since, it writes the
      target URL with the navigation's verb (a push adds an entry; a replace or a pop rewrites the
      current one; a guard redirect does as its navigation does), records the page's id in
      sessionStorage.puzzleBuild and calls location.reload(). Navigation #0 included. See
      DOC-SPEC-ROUTER §62.
---

# Navigation pipeline

What runs, in what order, for one navigation, and which step owns each failure. The phases and terminal outcomes are modelled in [[STATE-NAVIGATION]]; the per-instance machine that steps 7 and 10 drive is [[STATE-VIEW-LIFECYCLE]]. The contract is [[DOC-SPEC-ROUTER]]; implementation traps are in [[COMPONENT-ROUTER]].

The shape is **load, then leave, then commit**: nothing the user can see moves until the last step that can fail has passed. Every exit resolves the caller's `push()`/`replace()` with a `NavigationResult` ([[DECISION-D182-NAVIGATION-RESULT]]).

1. **Request.** `push()`, `replace()`, an intercepted same-origin link click, a popstate (back/forward or `go()`), or navigation zero from `router.start()`. A named target (`{ name, params, query, hash }`) resolves to its path first; an unknown name or a missing param throws before anything starts ([[DECISION-D196-NAMED-ROUTES]]).
   - the committed path, with the chain intact and nothing in flight → no-op: no history entry, no `data()`, no scroll change; resolves `ok`
   - the committed path while something is in flight, or over an invalidated chain → a real navigation with replace semantics (an ordinary push while the browser sits on a popped entry: a path/hash-mode pop in flight, or a navigation that superseded one)
   - a push to the path an *in-flight push* is loading (or a replace of the committed path while a push rebuilds it) → that push's own promise, so a double-click settles once, at its commit; an in-flight pop or plain replace to the same path is superseded instead
   - a request from inside the commit window is parked in one last-wins slot and re-dispatched after the window closes; a displaced entry resolves `'superseded'`
2. **Match** the path against the flattened leaf matchers in declaration order, the top-level `*` catch-all last; a trailing slash is insignificant.
   - no match and no catch-all → warn, stay, resolve `'not-found'`; the cancellation token is left alone
3. **Claim the token and freeze the snapshot** — `{ path, pathname, query, hash, route, params, chain }`, parsed once — and capture the departure scroll position while the outgoing page still has its full height. A pop's outgoing position is not read here: the popstate handler already saved it from the last `scroll` event, since some browsers jump to an anchor before `popstate` fires.
4. **Run the guard chain** root → leaf, sequentially, before any view or layout exists ([[DECISION-D87-ROUTE-GUARDS]]).
   - `false` → stay put (`'blocked'`); a throw → stay put (`'error'`, reported to `onError`); after a pop, either one rewrites the address bar back to the committed route
   - a path string or named target → redirect with the denied verb — `push()` for a push, `replace()` for a pop or navigation zero; the denied URL never enters history; ten redirects without a commit trip the cycle cap (`'error'`)
   - a newer token across an awaited guard → abandon silently (`'superseded'`)
5. **Resolve `lazy()` markers** for the whole chain in one `Promise.all` ([[DECISION-D163-LAZY-ROUTE-VIEWS]]); a rejection is a pre-commit failure that stays put (`'error'`) and repairs a pop's URL, even with nothing committed yet, since no instance exists to hold an error view.
6. **Plan the chain.** Diff old and new route-node chains by identity: `keep` is the shared-prefix length, clamped back past any instance inside a still-animating outgoing unit. Fresh instances are constructed for `[keep..N]`; the layout is reused unless its class changed. A constructor throw is a pre-commit failure (instances dropped, never destroyed).
7. **LOAD — the gate.** Fresh views `preload()` (constructor → `created()` → `data()`, off-DOM); reused ancestors `prepareRefresh()`, which runs `data()` against the destination and commits nothing ([[DECISION-D146-TRANSACTIONAL-ANCESTOR-REFRESH]]). All of it is awaited together. A Store runs async `data()` one at a time, so the chain's async loads run one after another; the fetches a synchronous `data()` queues (D161) still overlap.
   - gated loads must all *start* before any skeleton-exempt preload opens its tracking scope, or the gate queues behind the fetch the exemption exists to skip
   - a fresh view with `<puzzle-skeleton>` starts its preload unawaited — except at navigation zero over prerendered markup, where it is awaited so real content replaces real content in one swap
   - a rejection with nothing committed yet (a first load, not a hybrid takeover) → report `phase: 'navigation'`, destroy every fresh instance but the top unit (layout, else root view), and go on to commit; its mount shows the `errorView` (or placeholder) in its place, and the navigation resolves `ok`
   - any other rejection → report `phase: 'navigation'`, destroy the fresh instances, discard every prepared ancestor handle, restore a stalled leaver, repair a pop's URL, stay put (`'error'`)
   - a newer token → the same teardown, reported nowhere (`'superseded'`)
8. **Assemble the chain leaf-up** into nested keyed component vnodes — every level, not only the divergent one. Reused levels keep their committed key so the patch reuses the instance; fresh levels get a key stamped with this navigation's token so they never collide with a destroyed predecessor.
9. **OUT phase.** Sequential (the default) plays the outgoing unit's `viewWillHide` → `out` → `viewDidHide`, awaits any morph-leave, then destroys it. Overlap pins the leaver at its measured rect and falls straight through ([[DECISION-D56-OVERLAP-TRANSITIONS]]). An interrupted earlier transition is torn down synchronously and this navigation skips its own out.
   - a throwing leave hook is logged and the swap continues — a rejected leave must never strand the preloaded incoming chain
10. **COMMIT — one synchronous window** ([[DECISION-D61-ATOMIC-LOCATION-COMMIT]]). Location first (URL or entry stack, `document.title`, the outgoing scroll save), then the mount or keyed patch of the incoming chain, then router state: committed state, the prepared ancestor commits, the scroll landing, and finally focus plus the live-region announcement. A reused layout's chrome `data()` re-runs last, so it reads a fresh `router.current`. Resolves `ok`.
    - a synchronous throw here → `'error'`; the URL and DOM may already be on the target while `router.current` names the old route, so the chain is marked invalid and the next navigation rebuilds every level; only navigation zero rethrows, so `mount()` tears down
11. **Post-commit, pre-paint.** The topmost swapped instance plays its `in` fire-and-forget (every fresh instance below it is suppressed — one animator per transition), the morph handler pairs the new subtree against the surviving DOM, and any navigation a `mounted()` hook deferred is dispatched.
