---
name: persistent list blocks
status: verified
path: client-runtime/views/listBlock.js
language: javascript
summary: >-
  Row state per key for one {#for} site: the changed() compare of a row's inputs, cached row vnodes,
  control collection, dev proof mode.
connections:
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-PUZZLE-VIEW
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D204-ROW-PROOF
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
---

# listBlock.js

Per-site row state for item-form `{#for}` ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]):
`listRows` returns the cached vnode for a row whose inputs did not change, and
`changed()` is the one compare that decides it. Also exports the D173 loop
guards `loopItems` and `loopRange`.

**Reachability is part of the contract.** All three are re-exported from the
package root, and a compiled `.pzl` imports them (`listRows as __l`,
`loopItems as __e`, `loopRange as __r`) only when it emits that loop shape.
Nothing inside `client-runtime/` may import this module — least of all
`views/PuzzleView.js`, which every app pulls in; one unconditional import puts
the list runtime into a loop-free hello-world. If the runtime needs something
from here, move the shared part out. This file imports `propsEqual` and
`isControlTag` from `viewManager.js`, never the other way round.

- **`changed()` runs before the vnode test**, so it stores this pass's values
  on every row, also a row that is built anyway. A new row starts with
  `v: null` and `r: null`; the first compare treats `null` as "changed".
  Values and revisions are stored only once the whole read finished; a throw
  drops `row.v` and counts as changed. The arrays are recycled: a row's old
  array becomes the next row's scratch (`block.t`), so a steady pass over
  existing rows allocates nothing.
- **A call with no `inputs` builds every row on every pass.** That is how the
  compiler marks a row it does not describe, and how hand-written calls in
  tests keep working. `meta.p` missing means no handed-on values.
- A factory that throws leaves `row.vnode` null, so the row is built again on
  the next pass.
- **`collectControls`** (control-value replay into reused rows) stops at an
  `island`'s children but still collects the island element's own
  `value`/`checked`; walks through `<Portal>` children (a reused ancestor returns
  before `patchPortal` runs); and walks through a component vnode into its
  children (the parent's slot content), matching codegen's `forBodyHasControl`.
  Not reached, by construction: a control inside a `<Snippet>` body (stamped
  fresh by the child) and a control that is itself a named-slot fill (cloned by
  `stripSlotAttr`, so the parent's vnode never gets an `el`); a control nested
  inside a named-slot fill element is reached.
- **Proof mode** ([[DECISION-D204-ROW-PROOF]]) lives at the end of the file
  (`proveRow`, `vnodeDiff`, `valueDiff`), all behind the inline
  `__PUZZLE_DEV__` probe. It builds a reused row again on a throwaway row from
  `newRow`, and sets `view.__proving` while it runs so nested passes skip the
  dev counters.
- `loopItems` returns an array as-is and one shared empty array for anything
  else (dev warns for a non-null non-array, once per object type or primitive
  value) — never push into what it returns. `listRows` runs its input through
  it, so a loop over a missing collection renders zero rows. `loopRange`
  truncates a fractional bound and yields nothing for a missing or non-finite
  bound; dev warns for a fractional or non-finite bound, never a missing one.

Tests: `tests/list-block`, `list-changed`, `list-gates`, `list-proof`,
`list-rows-contract`, `list-cache-invalidation`, `list-control-replay`,
`list-control-slot`, `list-row-identity`, `list-counters`, `random-ops`.
