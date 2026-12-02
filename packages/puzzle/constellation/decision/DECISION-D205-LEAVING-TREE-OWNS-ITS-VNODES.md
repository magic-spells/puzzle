---
name: >-
  D205 — A leaving tree owns its vnodes: a deferred leave copies the tree and slot content of every
  view inside it
status: verified
connections:
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D28-ANIMATIONS
  - DECISION-D136-VIEW-LIFECYCLE-CONVERGENCE
  - DECISION-D30-NESTED-ROUTES
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-PUZZLE-VIEW
  - FILE-VIEW-MANAGER
  - TEST-TRANSITIONS-MORPH
verified_at: '2026-12-01T18:54:58.283Z'
verified_sha: 313b6ebf8f44618be97dea37ec6347a7f27886fb
---

# D205 — A leaving tree owns its vnodes

## Context

When a component is removed and it has an out animation or hide hooks,
`unmount()` does not tear it down at once. It calls `destroyAnimated()`, and the
instance's tree lives until the leave ends. That tree can hold vnodes the
instance did not build: slot content its caller passed in.

A caller that keeps vnodes from one render to the next hands the **same vnode
objects** to the next mount while the leaving tree still holds them. Kept
vnodes are list rows, static subtree caches
([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]) and the snippet builds a slot marker
keeps ([[DECISION-D166-SNIPPETS]]), so a static
`<p ref="x">static <b>text</b></p>` passed as slot content is enough, with no
list at all. `mount()` overwrites their links (`component`, `el`). Without
copies, the teardown at the end of the leave reads those links from the shared
vnodes: it destroys the new mount's components, clears a `ref` whose element
is on screen, removes the new `@event:outside` listener, and leaves the old
instances alive and detached. Ordinary templates reach it:
`<Panel key={ tab }>{#for …}<Item/>{/for}</Panel>` where `Panel` has
`animations.out` and `tab` changes, or `{#if open}<Modal>…` closed and opened
again before the out animation ends.

A component that stamps a snippet and leaves needs nothing extra for its own
kept builds: they live on its own cells, and the component that replaces it
is a new instance with new cells. A wrapper inside it that leaves while
holding kept nodes is the case above, and the copies cover it.

## Decision

**Once a deferred leave starts, the leaving tree reads and writes only copies.**
In the deferred branch of `unmount()`, `child.__own(new Map())` runs just
before `child.destroyAnimated()`. `PuzzleView.__own` hands its manager to
`ownTree` (`viewManager.js`), which replaces the view's `slotChildren` and
`currentTree` with copies, and does the same for every view inside the tree
through each copied component vnode. The copies come from `linked()`, the one
definition of "a vnode's links" (`el`, component, instance, takeover fields,
live-HTML nodes, portal range, `<Component>` range end), which `keepOutgoing`
also uses.

- **One copy per vnode for the whole leave.** All views share one map, so a
  view inside the leaving tree that renders again during the leave patches
  copies against copies, and never writes the old links back into the
  caller's vnodes.
- **The slot content is copied too**, not only the tree. A view whose `data()`
  is still pending has slot content and no tree; its first render mounts the
  copies.
- **A new mount that came first in the same pass** is read through
  `outgoingOf()`, so the copy takes the old links and not the new ones. An
  unkeyed parent reaches this order: a null-key list that shrinks while its
  wrapper is replaced.
- **A takeover pin is adopted once.** `mountComponent` clears
  `vnode.instance` after it adopts a prerender takeover pin, so a kept vnode
  mounted again gets a fresh instance and never shares one with a leaving
  tree.
- **A removal with no leave copies nothing.** The synchronous `destroy()`
  path is unchanged.

## Alternatives rejected

- **Refuse to reuse a vnode that is still mounted elsewhere** (the list
  block's "missed a render" guard rebuilt every row of a site that sat out a
  render). It hid the `{#if}` case, cost a full rebuild, did not cover the
  keyed case (the block runs every pass there and the same pass mounts the
  vnodes again), needed a render counter on every view, and would have had to
  be repeated for every cache.
- **Copy only the leaving view's own tree.** A view inside it that renders
  again during the leave takes the caller's original vnodes back into its
  tree and writes the leaving links into them.
- **Make the views inside a leaving tree inert.** A nested wrapper's own out
  animation would no longer play.
- **Take, when the leave starts, only what the teardown needs** (instances,
  refs, outside listeners). It repeats every arm of `unmount`,
  `releaseSubtree`, `releaseNode` and `unmountPortal` as a collector plus a
  runner; the copy is the smaller form of the same thing.

## Consequences

- Every app pays for `ownTree` and `linked()`: whether an app can defer a
  leave lives in `animations.out` and the hide hooks in the script, which the
  compiler never parses, so no build flag can drop it.
- **Known limit:** a layout that swaps the element around `<Outlet/>` while
  the old element has a leave still loses the routed page when the leave
  ends. The routed page is one shared instance, not a shared vnode, so a
  copy cannot help; it is routing's retained-page rule
  ([[DECISION-D30-NESTED-ROUTES]]).
- The router's own leaves (overlap and sequential) do not come through
  `unmount()`, and a routed vnode is built new for each navigation, so they
  need nothing. A `<Component>` swap unmounts at once; a `<Portal>`'s children
  and an errorView replacement take the same `unmount()` branch or tear down
  in the same tick.
- Tests: `tests/leaving-tree.test.js` with the compiled fixtures in
  `tests/fixtures/leaving-tree/` (keyed swap and `{#if}` reopen with record and
  plain rows, hide hooks, nested leaves, interrupted and restored leaves,
  portals and islands in rows, a static ref, a prerendered page over a host's
  rows and over the nodes a slot marker keeps for its snippet, a shrinking
  unkeyed list), and the `LeaveRows` fixture of `tests/random-ops.test.js`.
