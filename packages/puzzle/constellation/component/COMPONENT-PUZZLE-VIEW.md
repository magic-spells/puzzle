---
name: PuzzleView
status: verified
connections:
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-ANIMATIONS
  - COMPONENT-STORE
  - COMPONENT-ADAPTER
  - COMPONENT-DEVSTATE
  - FLOW-REACTIVITY
  - DOC-VIEW-LIFECYCLE
  - FILE-PUZZLE-VIEW
  - DECISION-D39-SKELETON
  - DECISION-D52-SKELETON-ANTIFLASH
  - DECISION-D161-AUTO-FETCHING-FINDS
  - DECISION-D178-AFTERUPDATE-PREV
  - DECISION-D188-TICK
  - DECISION-D191-SET-STATE-GET-STATE
  - DECISION-D197-SHARE
  - DECISION-D166-SNIPPETS
verified_at: '2026-12-01T21:30:33.753Z'
verified_sha: 0d0f8b315e8ebfe13826a064d586d80d51b60077
notes:
  - kind: state
    text: >-
      `playOut()` is one path keyed on `const spent = this.#outTask !== null`. A restored view
      leaving for real takes the spent case: it skips the `#outTask` arm, `_cancelOutAnimation()`,
      the enter cancel and the out spec, but still re-arms `#leaving`, unsubscribes and fires the
      zero-duration hide bracket in the same async task
      ([[DECISION-D136-VIEW-LIFECYCLE-CONVERGENCE]]). `PuzzleView.js` has no default export;
      `index.js` re-exports named bindings only.
---

# PuzzleView

`views/PuzzleView.js` is the one plain base class for components, views and
layouts. It owns state, lifecycle, tracked `data()` evaluation, refresh tokens,
animations, refs and update scheduling; [[COMPONENT-VIEW-MANAGER]] owns the DOM.
Author contract: [[DOC-SPEC-ANATOMY]] §4 and [[DOC-SPEC-VIEW]]. States and
triggers: [[DOC-VIEW-LIFECYCLE]] §3 and §5.

## The per-view ctx

The constructor line `this.ctx = ctx.store?._deriveCtx?.(ctx, this) ?? ctx` is how
a view gets its store handle. `_deriveCtx` lives in [[COMPONENT-ADAPTER]]: with
the capability it returns a ctx whose `store` is a per-view Proxy and whose
prototype is the app ctx (so `router`, `formatters`, `idle` stay live); without
it the view keeps the app ctx by identity ([[DECISION-D157-ADAPTER-SUBPATH]]). The
derived ctx always chains off the base ctx. Any WeakMap keyed by ctx must resolve
through the prototype chain (as `errors.js` does). Only reads through this
handle, by this view, during its own evaluation, may fault
([[DECISION-D161-AUTO-FETCHING-FINDS]]).

## State and refresh

- Two layers: a successful `data({ params, props, shared })` REPLACES the derived layer;
  `setState()` writes a persistent state layer that wins until the next derived
  commit. It rerenders, and when the last `data()` run read a written key
  (through `getData()`/`getState()`) the render re-runs `data()` first, once
  per burst ([[DECISION-D23-REFRESH-PATTERN]]). Keep raw local values and
  `data()`-derived display values under different keys, or the commit erases the
  raw one.
- **`share()`** ([[DECISION-D197-SHARE]]) runs after each derived commit and
  before the render, under that `data()` run's read record, so a `setState()` of
  a key it read re-runs both. Function values publish as stable wrappers that call
  the newest closure. A reader's `shared` comes from walking `__parent` up to the
  first router-mounted view, so a layout's `share()` never reaches its page. Each
  sharer hands readers a Proxy that records the keys they read (enumerating counts
  as every key). `#publish()` returns the readers of a key that changed under
  `Object.is`, each with its read record. `#renderSpan` passes them to
  `#rerunReaders()` after the patch and before `afterUpdate()`. `#rerunReaders()`
  empties the list as it walks it and skips a reader whose record is no longer the
  one on the sharer's map: the patch destroyed it, or its new-props run already
  started. `#commit` calls it again at its end, which re-runs the readers only when
  the commit rendered nothing (a skeleton hold, a DOM-free preload). Emptying the
  list is what stops a second run there: a Store runs async `data()` one at a time,
  so a reader it holds back keeps its old record until its turn.
- A `setState()` render goes through `schedule()` in `scheduler.js` (the shared
  [[DECISION-D63-HIDDEN-TAB-FLUSH]] rule: the first job after a quiet frame runs
  as soon as the code that scheduled it is done, and later jobs wait for the
  frame). A render that lands first clears the flag, so the scheduled job is a
  no-op, unless a D23 `data()` re-run is still owed: then the flag stays set and
  the scheduled job runs `data()`.
  `renderTick()` returns that module's
  `tick()`: it resolves once no store flush or view render is pending anywhere in
  the runtime ([[DECISION-D188-TICK]]).
- Async refresh is last-wins; a destroyed view can't be resubscribed by a late
  continuation. `prepareRefresh()` is the router's two-phase form for reused
  ancestors ([[DECISION-D146-TRANSACTIONAL-ANCESTOR-REFRESH]]).
- **Settle loop gate.** The adapter installs `_settleData` on the prototype
  (realm-wide). Core enters the loop only when `store._a && this._settleData`:
  both halves matter, because a later no-adapter app in the same realm must be
  held back by its own store (`tests/adapter-realm-isolation.test.js`). The loop
  itself (round cap, fault-in, supersession) is [[COMPONENT-ADAPTER]].
- **`onStoreChange(seq)` returns early when `seq <= _settleMark`.** A refresh
  or prepare captures `Store._notifySeq` before `data()` runs, and `#commit`
  stamps it as a max with the settle loop's own mark. So a view that already
  read a change (mutate then `refresh()`, or a child that is both
  parent-updated and subscribed) runs `data()` once for it.
  No-argument calls never skip.
- `afterUpdate(prev)` ([[DECISION-D178-AFTERUPDATE-PREV]]): `#renderNowInner`
  freezes `{ props, params, route, data }` as each render lands (`data` is a
  shallow copy) and hands the previous one to the next update. Skipped entirely
  unless the class overrides `afterUpdate`.

## Lifecycle and failures

`preload()` runs `created`/`data` off-DOM for the router, so the later mount is
synchronous. With `renderSkeleton`, the `#loaded` latch renders the skeleton,
`mounted()` fires against it, and the mount resolves without awaiting `data()`,
with an optional min-duration hold ([[DECISION-D39-SKELETON]],
[[DECISION-D52-SKELETON-ANTIFLASH]]); all settle rounds count as one load.

A contained mount/refresh failure reports once, keeps the exact position and
destroys the instance ([[DECISION-D145-ERROR-BOUNDARIES]]). Before it
destroys, `__showErrorView` calls `walkFrom(this.__parent)`, so the view above
and every view above that walk their reused vnodes on their next render: a
view that failed on its first mount or on an update, under a reused list row
or a kept snippet build, is mounted again by the next patch that reaches its
position when no errorView holds it ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]).
With an app `errorView`, a fresh view mounts there with `{ error, info, retry }`.
Retry is stable and single-flight, and delegates to the Router (routed) or the
parent's `refresh()` (child). A component retry sets `owner.__walk` first, so
the owner's next patch walks reused vnodes down to the destroyed child.
`__showErrorView` on a view with no manager yet parks the failure; the
preloaded `mount()` flushes it before it paints, through `__showErrorView`
again, which is how a failed first load shows the error view in the page's
place.

A hand-written `render()` returning null clears its tree and holds the position
with a comment, anchored after `elementEnd` (the end of the component's complete
DOM range, through `<Component>` roots); `element` is the first node. A failed
position's range runs from the error view's first node to its recovery marker
(`__failedPlaceholder`), which the error view mounts before, so `elementEnd` is
the marker and a keyed move or a replacement carries the two together as the
row's range. `__moveTo` relocates a live instance when a conditional routed
outlet parks or adopts it. Destruction releases pinned routed children even for
a preloaded owner with no manager.

## Refs and two-way binding

`ref="name"` uses cached `__ref` setters. `__bind(target, key, spec)`
([[DECISION-D147-IMPLICIT-TWO-WAY-BINDING]]) is memoized the same way, so each
(target, key, spec) has one handler identity. The handler skips mid-IME events,
coerces (`v` string, `vn` number with `''` → `null` and NaN skipped, `c` boolean),
then writes: local → `setState` + `refresh`; record (duck-typed `update` + string
`_type`; this file never imports model.js) → validated `update()`; plain object →
mutate + repaint. The local and plain-object refresh is synchronous unless a
render is on the stack: while the view manager's exported `passes` is non-zero,
`#bindWrite` sets `#rerunData` and calls `#scheduleRender()` instead, so the
re-run happens in the scheduled `flushUpdates()`, after the patch in progress. A
rejected write and a synchronous refresh's `data()` failure report as `phase: 'bind'`;
a `data()` failure in the scheduled re-run reports as `phase: 'refresh'`. Two dev-only
diagnostics: a `data()` commit reverting a bound local key, and a bound plain
object replaced without the value (checked only after the next completed
render).

## Internal members

All are reserved by [[DOC-SPEC-ANATOMY]] §4 and never spelled in templates.

- `__h`, `__ref`, `__bind`: emitter handler, ref and bind caches.
- `__c`: a declared field (one hidden class per view) the compiler allocates
  slots in. It holds static-subtree caches, and the slot (`st`) of each slot
  marker outside a list that hands over arguments, where the snippet that
  fills it keeps its last build ([[DECISION-D166-SNIPPETS]]). An island's
  children are cached only when the seed is static.
- `__walk`: one-shot "walk, don't short-circuit" flag. It is set on the views
  above a view that fails (`__showErrorView`, through `walkFrom`), on the owner
  of a takeover-failed placeholder and the views above it, and on the owner an
  errorView retry refreshes; the next render consumes it.
- `__propRevs`: record-prop render revisions, written as each refresh begins
  (`#refreshInner`, before `data()`); null when no prop has one.
- `__lists`: list-block registry, allocated by the block itself.
- `__own(copies)`: called when this view, or a view around it, starts a deferred
  leave; it hands the view's manager to `ownTree`
  ([[DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES]]).
- `__proving` (development only, set by `listBlock.js`): true while proof mode
  builds a reused row a second time ([[DECISION-D204-ROW-PROOF]]). The bind
  diagnostics skip that build, because it binds targets this render did not.
  A kept snippet build's second build does not set it.
- **No list method on the class, deliberately**: loops call `listRows` (imported
  as `__l`), and `PuzzleView` must never import `views/listBlock.js`, or loop-free
  apps pay for it ([[FILE-LIST-BLOCK]]).
- Dev readers `_derived()`, `_vnodeTree()` (with the public `getState()` and
  `shared`) serve the DevTools
  bridge ([[FILE-DEVTOOLS]]); profiler state lives in [[FILE-DEVPERF]] WeakMaps
  behind inline `__PUZZLE_DEV__` probes. The dev static-site counter also counts
  a view-level marker slot on first render. Dev builds register mounted views
  with [[COMPONENT-DEVSTATE]].
