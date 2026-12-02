---
name: row inputs lister
status: verified
path: compiler/internal/codegen/rowinputs.go
language: go
summary: >-
  Lists the values each list row (and each snippet body) shows or hands on, writes its inputs
  function, and records why a row is not described.
connections:
  - COMPONENT-CODEGEN
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D204-ROW-PROOF
  - FILE-CODEGEN-LISTBLOCK
  - TEST-COMPILER-CODEGEN
  - DECISION-D166-SNIPPETS
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# rowinputs.go

Writes the inputs function of every lowered list row, the last argument of the
`__l` call ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]] items 2 to 4), and the
`in` of a `<Snippet>` body, which the marker that stamps it runs to decide
whether to keep its last build ([[DECISION-D166-SNIPPETS]]). The file header
states the rule and shows the emitted forms; read it before changing the
lister.

- **Complete by construction.** The list is recorded at the two places a
  value reaches a row's render code: `valueInto` (every value position,
  through `absorb`) and `autoBindKV` (the bind target, handed on). A handler
  adds nothing to the list: `attrKV` caches it, and it reads its arguments
  when it fires, or the row is not described. Any new way for a value to
  reach a row's render function must list it too, or a reused row or a kept
  snippet build goes stale. Proof mode ([[DECISION-D204-ROW-PROOF]]) is what
  catches a missed one.
- **The lister writes JavaScript exactly as the row does.** It wraps a
  `lowerer` with the row's scope map and touches no compiler state, so the
  listed text is the text the render function evaluates.
- **`liftable`** is the one qualification test: no call, arrow, array or object
  literal; every name view data or `owned` by a site; at least one name read.
  `list` walks into what does not qualify. A call's callee object and arguments
  are listed, never the call. An arrow's own parameters are hidden while its
  body is listed. Logical and conditional expressions list each side under the
  guard of the side before it.
- **Guards.** `c.guard` holds the guard of the position being emitted; `{#if}`
  and `{#case}` branches extend it (`condGuards`, `caseGuards`). A condition
  that is not liftable guards nothing, so the value under it is listed
  unguarded, and the runtime counts a throwing read as changed.
- **Handed on vs shown.** `addInput` lists each text once; a value that is
  both is listed as shown, and handed-on values come first in `inputsJS`.
  Only a whole prop value, a whole slot marker argument (`emitSlot` compiles
  the arguments as component props, `attrKVs(…, true)`) or a bind target is
  handed on; any part of one is shown. A marker argument is handed on because
  the snippet's own `in` compares what its body shows of it, so a row that
  only passes its item to a marker is kept while the item is the same object.
- **Declines.** `decline` keeps the first reason. `c.decline` marks only the
  innermost site; a nested list declines its outer row through
  `declineNestedList` before entering, and `emitSnippet` declines the row
  around it (`declineSnippet`) before entering its own site. The reasons are
  the `decline*` constants; `TestRowInputsDeclined` and `snippet_test.go`
  cover each one.
- A row that shows nothing that can change gets `() => {}`, not a missing
  argument: missing means "not described". A snippet that is not described
  has no `in`, so every marker stamps it on a new state.

Tests: `rowinputs_test.go` (the listing table, guards, kinds, declines,
emitted function text, marker arguments handed on), `snippet_test.go` (the
snippet's `in`, `o`, `ctrl`, and the marker's `st`).
