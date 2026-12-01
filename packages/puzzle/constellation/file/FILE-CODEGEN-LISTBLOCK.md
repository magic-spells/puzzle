---
name: list block lowering
status: verified
path: compiler/internal/codegen/listblock.go
language: go
summary: 'Item-form {#for} lowering: the __l list call, the __L site meta, row scopes, the __roots stamp.'
connections:
  - COMPONENT-CODEGEN
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
verified_at: '2026-11-28T20:03:00.640Z'
verified_sha: 452186a7514abd10e5e041c96f02a605801a3ba0
notes:
  - kind: state
    text: >-
      `isExplicitKeyAttr` is the one key-directive predicate; `hasKeyAttr` in codegen.go loops over
      it.
---

# listblock.go

Lowers item-form `{#for}` to a persistent list block call
([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]); the runtime half is
[[FILE-LIST-BLOCK]]. The file header shows the emitted shape.

- `listRows as __l` joins the import line only when the file lowers a site — a
  loop-free module must never pull in `views/listBlock.js`.
- Every dirtiness fact is compile-time and travels in the per-site `__L<n>` meta
  const (key function, counter use, controls, a root bitmask over the class's
  `__roots`, depth-one item members, `deep`, `volatile`); defaults are omitted.
- `__roots` caps at 31 bits (JS bitwise AND is signed 32-bit); a root past the cap
  makes its sites `volatile` instead of landing in the wrong bit.
- `rowStable(ev, scope)` is the one "stable for the life of the row" rule for a
  handler: it returns the row scope to cache on when every binding the
  arguments captured belongs to a lowered loop, else nil. The handler emitter
  and the static-subtree classifier both call it (D62), so a cell holding a
  row-cached handler is cached with the row.
- Not lowered, on purpose: range loops, and loops inside a `<Snippet>` body
  (stamped fresh per expansion, so one site id would be shared across stamps).
