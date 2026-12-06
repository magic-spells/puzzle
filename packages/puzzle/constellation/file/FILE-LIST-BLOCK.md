---
name: persistent list blocks
status: verified
path: client-runtime/views/listBlock.js
language: javascript
summary: >-
  Row state per key for one {#for} site and the kept build of a snippet at a slot marker: the
  changed() compare of their inputs, cached vnodes, control collection, dev proof mode.
connections:
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-PUZZLE-VIEW
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D204-ROW-PROOF
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# listBlock.js

Per-site row state for item-form `{#for}` ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]):
`listRows` returns the same vnode for a row whose inputs did not change, and
`changed()` is the one compare that decides it. `stamp()` applies the same
compare to a snippet at a slot marker ([[DECISION-D166-SNIPPETS]]). Also
exports the D173 loop guards `loopItems` and `loopRange`.

**Reachability is part of the contract.** `listRows`, `loopItems` and
`loopRange` are re-exported from the package root (`index.js`), and a compiled
`.pzl` imports them (`listRows as __l`, `loopItems as __e`, `loopRange as __r`)
only when it emits that loop shape. Apart from the package root's re-export,
only `viewManager.js` imports from this file, and only `stamp`, whose one call
in slot expansion sits behind `__PUZZLE_HAS_SNIPPETS__`. So an app with no
snippet and no marker argument bundles none of this file, and a loop-free app
with snippets bundles only `stamp` and what it calls (`changed`,
`collectControls`). `views/PuzzleView.js`, which every app pulls in, must
never import this module. This file imports `propsEqual` and `isControlTag`
from `viewManager.js`; the cycle is safe because neither side uses the other
while the modules load.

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
- **`stamp(snippet, marker)`** keeps a snippet's last build in the marker's
  cell (`marker.st`, a `MarkerCell`). The cell is the row `changed()`
  compares, and the `<Snippet>` vnode's attributes are its block. The cell
  holds the compared values (`v`, `r`), the current arguments (`a`) and the
  last build (`s`). The scratch array (`t`) is on the `<Snippet>` vnode, and
  a render of the caller makes that vnode new. So a render of the caller
  allocates one array per `<Snippet>` vnode that a marker stamps (a snippet
  declared in a list row is one vnode per built row), and a render of the
  receiving component alone allocates none. A build is one state,
  `{ a, c, params, o }` plus its nodes `n`, and the compare never writes to
  it. A kept build gets the current arguments (`s.a = a`); a replaced build
  keeps its own. A new state goes into the cell before `fn` runs, so a body
  that throws is built again by the next stamp. A change of declaration
  (`params`) or owner (`o`) starts a new build and drops the cell's compared
  values and revisions (`cell.v = cell.r = null`), so no value and no
  revision of the other declaration is compared with or recycled. A marker
  with no cell, or a snippet with no `in`, gets a new state per stamp.
- **`collectControls`** (control-value replay into reused rows and kept
  builds) lists the controls below a row's root, or below a root of a new
  build. The root is not in its own list: every vnode answers for itself
  (`reassertControls` in `viewManager.js`), so a row that is a control is
  written once. It stops at an `island`'s children but still collects the
  island element's own `value`/`checked`; walks through `<Portal>` children
  (a reused ancestor returns before `patchPortal` runs); and walks through a
  component vnode into its children (the parent's slot content), matching
  codegen's `forBodyHasControl`. A snippet with `ctrl` runs it on each root
  of a new build. A control that is itself a named-slot fill is cloned by
  `stripSlotAttr`, so the listed vnode never gets an `el`;
  `reassertControls` reaches its element through `slotClones`.
- **Proof mode** ([[DECISION-D204-ROW-PROOF]]) lives at the end of the file
  (`proveRow`, `proveStamp`, the shared `rebuilt`, `vnodeDiff`, `valueDiff`),
  all behind the inline `__PUZZLE_DEV__` probe. `proveRow` builds a reused row
  again on a throwaway row from `newRow` and sets `view.__proving` while it
  runs, so nested passes skip the dev counters. `proveStamp` builds a kept
  snippet body again on a throwaway state; it knows no view, so its binds go
  into the bind diagnostic as a real build's would. `vnodeDiff` skips a
  marker's `st`.
- `loopItems` returns an array as-is and one shared empty array for anything
  else (dev warns for a non-null non-array, once per object type or primitive
  value) — never push into what it returns. `listRows` runs its input through
  it, so a loop over a missing collection renders zero rows. `loopRange`
  truncates a fractional bound and yields nothing for a missing or non-finite
  bound; dev warns for a fractional or non-finite bound, never a missing one.

Tests: `tests/list-block`, `list-changed`, `list-gates`, `list-proof`,
`list-rows-contract`, `list-cache-invalidation`, `list-control-replay`,
`list-control-slot`, `list-row-identity`, `list-counters`, `random-ops`,
`snippets`, `snippets-compiled`.
