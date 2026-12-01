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
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
---

# rowinputs.go

Writes the inputs function of every lowered list row, the last argument of the
`__l` call ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]] items 2 to 4), and the
`in` of a `<Snippet>` body. The file header states the rule and shows the
emitted forms; read it before changing the lister.

- **Complete by construction.** The list is recorded at the three places a
  row's render code is written: `valueInto` (every value position, through
  `absorb`), `attrKV`'s handler verdict, and `autoBindKV` (the bind target,
  handed on). Any new way for a value to reach a row's render function must
  list it too, or a reused row goes stale. Proof mode
  ([[DECISION-D204-ROW-PROOF]]) is what catches a missed one.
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
  Only a whole prop value or bind target is handed on; any part of one is
  shown.
- **Declines.** `decline` keeps the first reason. `c.decline` marks only the
  innermost site; a nested list declines its outer row through
  `declineNestedList` before entering. The reasons are the `decline*`
  constants; `TestRowInputsDeclined` and `snippet_test.go` cover each one.
- A row that shows nothing that can change gets `() => {}`, not a missing
  argument: missing means "not described".

Tests: `rowinputs_test.go` (the plan's listing table, guards, kinds, declines,
emitted function text), `snippet_test.go` (the snippet's `in`).
