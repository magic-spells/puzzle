---
name: ViewManager and ViewNode
status: verified
connections:
  - COMPONENT-PUZZLE-VIEW
  - COMPONENT-CODEGEN
  - COMPONENT-SSG
  - FLOW-REACTIVITY
  - FILE-VIEW-NODE
  - FILE-VIEW-MANAGER
  - FILE-LIST-BLOCK
  - FILE-COMPONENT-SLOT
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D180-COMPONENT-SLOT
  - DECISION-D204-ROW-PROOF
  - DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
notes:
  - kind: state
    text: >-
      A clone stays patchable only if it carries the live links of the vnode it replaces.
      `carryLinks(from, to)` is the one helper for that (el, component, instance, a list row's
      `controls`, and the takeover fields); `stripSlotAttr` and `expandNode` call it.
      `linked(vnode)` is the full copy: `carryLinks` plus the range fields (`nodes`, `portal`,
      `slotEnd`); `keepOutgoing` and `ownTree` use it. A clone never copies `key`: the ViewNode
      constructor derives it from `attrs.key`.
  - kind: gotcha
    text: >-
      `setAttr` writes `style` with `el.style.cssText`, every other plain attribute with
      `setAttribute`: a `style-src 'self'` policy blocks the style attribute, not the style object.
      The browser re-serialises the text, so never compare `getAttribute('style')` with the authored
      string.
---

# ViewManager and ViewNode

`ViewNode` (`views/ViewNode.js`) is the render-tree value: tag, attrs, children,
key, DOM/component links, plus helpers for text, list keys (`keyOf`), slot markers
and placeholders. `ViewManager` (`views/viewManager.js`) mounts, diffs, patches
and tears those trees down; it is the only code that touches the DOM. Satellites:
`html.js` (live-HTML ranges), `flip.js`, `portal.js` ([[FILE-PORTAL]]),
`componentSlot.js` ([[FILE-COMPONENT-SLOT]]), `listBlock.js` ([[FILE-LIST-BLOCK]]).
`renderRev.js` holds only the `RENDER_REV` Symbol, so `store.js` can write it and
the views can read it without importing each other.

## Reconciliation

- **Keyed** children reconcile with moves. Identity is the (tag, key) pair. A
  keyed child is first checked against the old child at its own index plus the
  offset of the last keyed pair, where an unmoved row is; only a miss builds the
  tag-partitioned nested Maps (`keyIndex`: tag → key → old index), which compare
  by SameValueZero, so `1` vs `"1"`, `NaN` and class tags never alias. The
  position check's `===` agrees with the maps on key equality (a `NaN` key just
  falls through to them); with a duplicate key it takes the twin at that index,
  where the map holds the last. Pairing yields `pos`, each new child's old index
  (-1: none): `inPlace` and the patch loop read old indices, and FLIP's
  `[old, new]` pairs are built from `pos` after the claims below. The
  duplicate-key scan is dev-only and runs first, before the nothing-moved check.
- **Each old child is claimed by at most one new row.** Keyed children of one
  element share one key space, so two sibling `{#for}` loops whose rows share a
  tag and a key (range rows all key 1, 2, 3…) can pair two new rows with one old
  child. The first claim keeps the element; a repeat mounts fresh. The rule is
  enforced where the leave set (`gone`) is marked, right after the final pairing
  and before FLIP's First measure: a claim on a slot already cleared is a repeat.
  What stays in `gone` unmounts after that measure. The DOM is right after every
  render; identity is not stable for rows sharing a key: they can trade
  elements, component state and focus, and since the map keeps the last twin, a
  row that stayed can be unmounted and mounted fresh
  ([[DECISION-D58-LIST-KEYING]]).
- **Unkeyed** pairing is positional: keep a shell's child list stable and swap
  `{#if}` branches inside a stable wrapper. Codegen pads unequal branches with
  `PLACEHOLDER_TAG` comments. Exception: a vnode object present in both lists (a
  cached subtree shifted behind a variable-length run) always pairs with itself;
  `patchChildren` decides in one loop over both lists, sending the list to
  `patchKeyedChildren` when either side has a key or a new child already has an
  element but is not the old child at its index, else to `patchIndexedChildren`.
- **`sameNode`** = same tag, SameValueZero key, same `island` presence, same
  children shape (string `{#svg}` seed vs array), same `isText`. Anything else is
  a replacement. `isText` is `tag === 'text' && 'value' in attrs`, because an
  authored SVG `<text>` compiles to the same tag.
- **Moves are decided from old positions, never DOM neighbours** (`inPlace`).
  The kept children on the longest run still in their old order stay; only the
  rest are re-inserted. When nothing moved (the common render) one forward scan
  returns `null`; otherwise a longest increasing subsequence of old positions,
  by binary search. The scan runs right to left, so a tie keeps the child later
  in the OLD order: a one-place move, a drop and a full reverse re-insert the
  same row a neighbour check would, while a multi-place lift, a distant swap or
  a shuffle re-inserts the row that moved (it loses focus and running CSS
  transitions; every other row keeps them). A swap across other rows costs two
  moves; an adjacent swap or a lift any distance costs one.
- **Invariant the move rule relies on: kept children's DOM order equals their
  old vnode order.** Nothing re-reads the DOM to repair it, so a mid-leave node
  never causes a move, an injected foreign sibling is left in place, and rows
  outside code reordered stay reordered ([[DOC-THIRD-PARTY-DOM]]). It also means
  a vnode's range must be its LIVE range: `ViewManager.element` follows a
  component root to the instance's live element (a nested component can swap
  its root after the row's vnode was cached), and `PuzzleView.elementEnd` ends a
  failed position at its recovery marker, which mounts after the error view. A
  stale start or a short end makes a move or a replacement splice the wrong
  nodes: a detached root back into the list, a marker left at the old spot, or
  a throwing `insertBefore` that empties the list. Rejected: the per-row
  neighbour guard (re-insert any kept row whose next sibling was not the next
  new row); it re-inserted every row between a swap's ends, pushed foreign
  siblings to the front, and needed a registry of mid-leave elements to skip so
  a fade-out did not reorder the survivors.
- **The replace arm unmounts before it mounts.** A reused row or `__c[n]` subtree
  is the SAME object in both trees, so mounting first would let the outgoing
  unmount destroy the new child. The insertion ref is the first old-range node
  still in the parent afterward, else the sibling captured after the range.
  Reused vnodes also go through `keepOutgoing`/`outgoingOf`: when the new tree
  overwrites a shared vnode's links first, the old side reads a snapshot.
- **Invariant: `newChild.el` is never null in the keyed pass.** It is both the
  start of the range a move re-inserts and the next child's insertion ref.
  `mount()` creates a node for every non-component kind, `unmount()` never
  clears `el`, a component vnode takes `child.element` (its anchor comment
  exists before the first await), and a destroyed instance is routed to a
  recovery arm before `patchComponent`. `tests/keyed-move-el.test.js` pins this
  and the live-range cases above.
- Controlled `value`/`checked` re-sync from the new value on every patch,
  including browser-drifted values: `patchAttrs` writes an input's or textarea's
  against the live DOM, and `syncControl` (which checks `isControlTag(vnode.tag)`
  itself) re-asserts them once more after an element's attrs and children are
  in, at mount and on patch, because a `<select>`'s options and a range's
  `min`/`max`/`step` can land after its `value`. A `<select>`'s `value` takes the
  generic attr path and reaches `syncControlValue` only after its children are
  patched. The element patch and the component patch both end with
  `reassertControls`, which puts the vnode's own value back and then the
  values in its `controls` list: the controls below a list row's root, or
  below a root of a kept snippet build. So a row's controls are re-asserted
  also when the row reaches the patcher as a slot-expansion clone, and a row
  that is itself a control is not in its own list.

## Identity short-circuit ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]])


When old and new vnode are the same object, `patch()` asks `reuse(vnode, owner)`
and skips the subtree when it returns true. That is what makes reused rows,
kept snippet builds and static subtrees free. `reuse()` is the one place that
holds every duty a skipped vnode still has, each with its reason in the code:

- a live component's `el` is refreshed from the instance (a child may replace
  its root), and `placed()` marks a routed pin as placed;
- controlled values are re-asserted (`reassertControls(vnode, owner)`: the
  vnode's own value, then the `controls` list of a row or of a kept build's
  root);
- it returns false for a component with no live instance (the recovery arm
  mounts a fresh child), for a live component marked `__walk`, and for any
  element while the pass is `walking`.

**Walking.** A failed child can sit below a reused element. `walkFrom(owner)`
sets the one-shot `__walk` flag on the owner and every view above it.
`PuzzleView.__showErrorView` calls it for the view above any view that fails,
on its first mount or on an update; the takeover-failed arm calls it for the
owner, and the errorView retry marks the owner it refreshes. For that render
the patcher walks reused elements instead of skipping them, so a child that
failed under a reused row or a kept snippet build is mounted again when no
errorView holds its place.

**Nothing moved.** `patchKeyedChildren` first checks for the common render:
same length, every child the same object as before or a rebuilt vnode with the
old child's key and tag and no `el`, and no `flip` row. Then each child is
patched against the old child at its index, back to front; a same object
returns at `patch()`'s first test, `reuse()`. Anything else takes the full
keyed path. The dev duplicate-key scan runs before this check, so an early
return still warns.

**Slot expansion skips.** `expandNode` sets `vnode.noSlot` on a vnode with no
marker below it, so the next expansion of that same object returns at once.
Fresh vnodes are not marked, so a newly built row costs one walk.

Because vnodes are reusable, `mountComponent` treats a pinned destroyed
`vnode.instance` as absent, adopts a takeover pin once (it nulls
`vnode.instance` after adopting it), and ordinary `unmount` nulls
`vnode.component`/`instance`. The two error branches keep their links on purpose
(D115).

List rows come from `listRows` (`listBlock.js`, [[FILE-LIST-BLOCK]]). Row
rules are [[DOC-SPEC-TEMPLATE]] §28.

## Components

Component vnodes render inline, no wrapper. Same class + key reuses the instance;
changed props rerun `data()`, slot-only changes only rerender.

- **Prop bailout** (`propsEqual`, [[DECISION-D62-HANDLER-CACHING]],
  `tests/component-prop-bailout.test.js`): shallow `!==` with a key-count guard
  (present-but-`undefined` ≠ absent; `NaN` never bails out). A value carrying a
  numeric `RENDER_REV` (a store record) is also compared against the child's
  `__propRevs` snapshot; records mutate in place, so the snapshot lives on the
  child, never on the old props.
- **Mount failure** ([[DECISION-D115-MOUNT-FAILURE-RECOVERY-CONTRACT]]):
  `mountComponent` chains the enter with a two-argument `then(ok, fail)`. `fail`
  destroys the instance, leaves a comment placeholder (`__failedPlaceholder`) and
  nulls the vnode links. A trailing `.catch` would also catch a throwing
  `viewWillShow` and tear down a healthy child. Recovery keys off the instance
  (`component == null || component.isDestroyed`), since a same-turn re-render may
  have moved it to a new vnode.
- **Error view** (D145): the failed position hosts a fresh `errorView`; retry
  destroys it and refreshes the parent, reaching the same recovery arm.
- **Unmount leave gate** is `child.__isMounted && (animations.out || __hasHideHooks)`.
  Keep `__isMounted` first: a never-mounted child takes the synchronous `destroy()`.
  A child that takes the leave first calls `child.__own(new Map())`
  ([[DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES]]): `ownTree` gives it and every
  view inside it copies of their trees and slot content, made with `linked()`
  and read through `outgoingOf`, so the next mount of the caller's vnodes cannot
  be torn down when the leave ends.
- **`aborted`** (`{ range, trees } | null`): when a patch or a first mount throws
  partway, the manager records the bracketed range and the trees it can no longer
  trust, and later diffs against them are forbidden; `renderFresh` releases those
  trees through `releaseNode` (instances, refs, `outside` listeners, portals),
  clears only the recorded range and mounts fresh.
- **Renders nest**: a child re-rendered inside its parent's patch runs a
  `render()` of its own. The module-level `passes` counts the `render()` calls
  on the stack, for every view; it is decremented in `render()`'s `finally`, so
  a mount or patch that throws cannot leave it raised, and the outermost call
  drops the pass's `outgoing` snapshots and routed-pin record. It is exported
  because [[COMPONENT-PUZZLE-VIEW]]'s bind write reads it: a bound write that
  arrives while it is non-zero waits for the next frame instead of rendering
  inside the patch in progress ([[DECISION-D147-IMPLICIT-TWO-WAY-BINDING]]).

## Runtime component selection ([[DECISION-D180-COMPONENT-SLOT]])

`dynamicComponent` wraps the selected component vnode in a `COMPONENT_SLOT_TAG`
(`#component`) range between two comments: one sibling position whether empty or
filled. Keyed moves, replacements and error recovery resolve the range's complete
end recursively (`moveComponentSlot`, `lastNode`), including when a component's
own root is such a range. Same constructor → normal `patchChildren` /
`patchComponent`. A changed `attrs.selected` unmounts the old child immediately,
before mounting the new one, even when an out animation would delay ordinary
removal; removing the whole range takes the child's normal hide/leave path.
Named-slot metadata stays on the outer range; `stripSlotAttr` clones the selected
child without it. Gated by `__PUZZLE_HAS_COMPONENT_SLOT__`.

## Composition markers

`SLOT_TAG` + the shared `expandSlots` (also used by SSG/static): `<Children/>` →
default bucket, `<Slot name>` → named, `<Outlet/>` → router outlet; `SNIPPET_TAG`
children form a bucket keyed by `fits`. Semantics: [[DOC-SPEC-TEMPLATE]] §24/§64.

- **One helper, `fill(out, nodes, marker, parts)`.** The "filled" test (any node
  but a placeholder or whitespace-only text) runs only when the marker has a
  fallback. Without one, supplied nodes splice as-is, placeholders included;
  dropping them would shift every later unkeyed sibling. The compiled fallback is
  the lazy `attrs.fallback` thunk, stored in the marker's `children` so a reused
  marker keeps its vnodes.
- **A marker with a snippet calls `stamp(snippet.attrs, marker.attrs)`**
  (`listBlock.js`, [[DECISION-D166-SNIPPETS]]), behind
  `__PUZZLE_HAS_SNIPPETS__`, and splices what it returns with `fill`. A kept
  build returns the same vnodes, so each of its roots costs one `reuse()`. The
  element around the marker is still a new clone on every expansion, so it
  costs one shallow patch.
- **Routed pins survive a missing outlet.** Each outermost pass records routed
  pins found in `slotChildren`; unmount, subtree release and owner `clear()` park
  a recorded pin off-document instead of destroying it, and the next mount adopts
  it (no second mount or enter). Every outlet that reaches a pin marks it placed,
  so a wrapper torn down later in the pass can't park it again. Superseded routed
  views are still torn down by the router.
- Takeover mounts a pre-expanded tree without re-expanding it (`slotsExpanded`,
  behind `__PUZZLE_TAKEOVER__`).
- A marker makes its subtree dynamic, so `expandSlots` never clones a cached
  static subtree.
- A `#`-prefixed metadata tag reaching element creation or the SSG serializer
  throws `metadataTagError`. The build already rejects a scanned `.pzl` that needs
  a compiled-out feature, so this throw means vnodes from pre-compiled component
  JavaScript the usage scan never read ([[DECISION-D89-FEATURE-USAGE-TREESHAKE]]).

## Host behavior

- SVG namespaces / `foreignObject`; per-node listeners; event modifiers. A spent
  `once` keeps only the `ONCE_SPENT` marker (`'\x00once'`: write the escape, never
  a literal NUL, or git treats the file as binary).
- `outside` listens on `document` in the capture phase with one shared options
  object; `releaseSubtree` sweeps those listeners on every removal shape.
- `passive` / `capture` ([[DECISION-D187-PASSIVE-CAPTURE]]) become native listener
  options in `setAttr`; `detachListener` removes a capture listener with `true`.
  Gated by `__PUZZLE_HAS_LISTENER_OPTIONS__`.
- Islands: children seeded once, never patched; own attrs/listeners still patch
  ([[DECISION-D44-DOM-ISLANDS]]). Only a static seed is cached; a dynamic seed is
  rebuilt every render, because D44 re-seeds on remount. Inline SVG uses the island
  path with string children.
- `@@name` (an `@name` literal inside a `{#raw}` block) is attached as a
  parser-created `Attr` node, behind `__PUZZLE_HAS_RAW_AT__`.
- `setAttr` (mirrored by `ssg/serialize.js`) omits `false`/`null`/`undefined` and
  plain objects (dev warning) and joins arrays with spaces via `displayValue`. URL
  safety is the compiler's `urlValue` wrapper
  ([[DECISION-D186-DYNAMIC-URL-SAFETY]]), not this layer.
- **Live HTML** (`HTML_TAG = '#html'`, `views/html.js`): the one vnode owning
  several DOM nodes; `el` is an empty comment first, `vnode.nodes` follow. Mount
  parses sanitized markup through an inert `<template>`; patch keeps `nodes` when
  value/br are unchanged; moves reuse `moveComponentSlot` with the `htmlTail` end.
  Every branch carries the `__PUZZLE_HAS_RAW_HTML__` probe inside its own
  condition; hoisting it kept the helpers alive in bundles without `raw()`.
- **FLIP** (`flip.js`): First-measure before removals (prior Puzzle flips cancel
  after measuring, tracked in a WeakMap, never `getAnimations()`), patch,
  Last-measure, play a no-fill translate. Behind `__PUZZLE_HAS_FLIP__`.
- **Portals**: bookkeeping in `portal.js`, every call behind
  `__PUZZLE_HAS_PORTAL__`; compiled-out Portal vnodes degrade to inert comments.
- Dev-only render instrumentation lives in [[FILE-DEVPERF]].
