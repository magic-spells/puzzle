---
name: record render revision symbol
status: verified
path: client-runtime/renderRev.js
language: javascript
summary: The RENDER_REV Symbol the store stamps on records and the view layer compares against.
connections:
  - COMPONENT-STORE
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-PUZZLE-VIEW
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# renderRev.js

The `RENDER_REV` Symbol alone ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]). `datastore/store.js` stamps a record's last notification sequence onto it; `views/listBlock.js`, `views/viewManager.js` (`propsEqual`) and `views/PuzzleView.js` compare against it, so a record prop refreshes a child on that record's own in-place mutations. A record holds the number in a private field, and `model.js` declares the accessor under this Symbol ([[DECISION-D206-RECORD-HIDDEN-STATE]]).

- **No imports, on purpose.** The store and the views sit on opposite sides of the model/view seam, and neither may import the other.
- **Not public API.** `index.js` does not export it. It is separate from the `MUTATION_REVISIONS` counter (D125), which counts local edits for save reconciliation.
