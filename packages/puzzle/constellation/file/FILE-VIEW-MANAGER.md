---
name: DOM view manager
status: verified
path: client-runtime/views/viewManager.js
language: javascript
summary: >-
  VNode mount, patch, keyed reconciliation, Component ranges, composition, events, islands and
  teardown.
connections:
  - COMPONENT-VIEW-MANAGER
  - DECISION-D180-COMPONENT-SLOT
  - DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
---

# viewManager.js

Render → diff → patch for ViewNode trees ([[COMPONENT-VIEW-MANAGER]]): DOM mount and patch, keyed reconciliation, inline component mounting (D20), slot expansion, portals, live-HTML and `<Component>` ranges, per-node listeners, islands, and teardown.

- **`ssg/serialize.js` imports `expandSlots` from here**, so slot expansion is identical in the browser and in prerendered HTML.
- **Ranges, not nodes.** A vnode may span several DOM nodes (a `<Component>` selection, live HTML, a component whose root is either). Keyed moves, insertion refs and conditional replacement all use the vnode's complete range, resolved recursively through component roots (`PuzzleView.elementEnd` delegates to its own manager). Conditional replacement captures the old range before unmount and anchors on its first node still in the parent afterward.
- **`<Component>` swaps unmount immediately** ([[DECISION-D180-COMPONENT-SLOT]]): a constructor swap tears the old instance down synchronously, bypassing hide hooks and leave animations, even through a nested component root, so the old instance is gone before the new one mounts.
- Every `<Component>` path sits behind `__PUZZLE_HAS_COMPONENT_SLOT__`, so an app that never writes `<Component>` ships none of it.
- **`passes` is the file's one exported mutable binding** (`export let`): the count of `render()` calls on the stack. `PuzzleView.js` reads it through the import each time a bound write lands, so it works only as a live ESM binding, not as a value copied out once.
- **Exports for the two neighbours.** `listBlock.js` imports `isControlTag` (control collection) and `propsEqual` (proof mode's record-prop check), so both use the patcher's own rules. `PuzzleView.js` imports `ownTree`, which `__own` calls when a leave is deferred ([[DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES]]), and `walkFrom`, which `__showErrorView` calls so that the views above a failed view walk their reused vnodes once ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]).
- **The one import from `listBlock.js` is `stamp`** ([[DECISION-D166-SNIPPETS]]), called in slot expansion behind `__PUZZLE_HAS_SNIPPETS__`, so a build with no snippet and no marker argument drops it and bundles none of `listBlock.js` through this file. Import nothing else from there: every other use would put the list runtime into a loop-free app.
