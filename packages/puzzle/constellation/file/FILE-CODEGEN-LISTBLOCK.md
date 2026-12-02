---
name: list block lowering
status: verified
path: compiler/internal/codegen/listblock.go
language: go
summary: >-
  Item-form {#for} lowering: the __l list call, the __L site meta, row and snippet states, the site
  stack, rowStable.
connections:
  - COMPONENT-CODEGEN
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
notes:
  - kind: state
    text: >-
      `isExplicitKeyAttr` is the one key-directive predicate; `hasKeyAttr` in codegen.go loops over
      it.
---

# listblock.go

Lowers item-form `{#for}` to a persistent list block call
([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]); the runtime half is
[[FILE-LIST-BLOCK]], and what a row lists is [[FILE-CODEGEN-ROWINPUTS]]. The
file header shows the emitted shape.

- `listRows as __l` joins the import line only when the file lowers a site — a
  loop-free module must never pull in `views/listBlock.js`.
- The site meta const `__L<n>` holds only facts fixed for the site:
  `{ key, ctrl?, p? }`. A described row ends the call with its inputs
  function; a row with a decline reason ends it with `__L<n>`.
- `loopSite` is one lowered `{#for}` **or one `<Snippet>`**: both sit on the
  same `c.loops` stack, so a snippet body's handlers, static subtrees and
  inputs go through the code a row's do. `enter(site)` pushes a site and
  resets the guard and fallback depth for its body; `emitListCall` and
  `emitSnippet` both use it (`defer c.enter(site)()`).
- `owned(loops, scope, name)` says whether a name reads a site's state (a
  row's `s.item` or `s.i`, a snippet's `s.a.<name>`). `rowStable(ev, scope)` is
  the one "stable for the life of the state" rule for a handler: it returns
  the innermost state to cache on when every binding the arguments captured is
  owned, else nil. The handler emitter and the static-subtree classifier both
  call it (D62), so a cell holding a row-cached handler is cached with the row.
- `absorb` hands one expression's facts to the innermost row: its value
  positions go to the lister, and a data read inside slot fallback content
  declines the row.
- Not lowered, on purpose: range loops, and loops inside a `<Snippet>` body
  (the stamp's state belongs to the component that stamps it; `emitFor` holds
  the reason).
