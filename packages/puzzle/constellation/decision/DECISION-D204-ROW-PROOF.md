---
name: >-
  D204 — Proving a reused list row: a development-only second build, and a random-operation test
  against a fresh mount
status: verified
connections:
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - FILE-LIST-BLOCK
  - COMPONENT-PUZZLE-VIEW
  - TEST-DOM-PATCHING
  - DOC-TESTING
  - DECISION-D89-FEATURE-USAGE-TREESHAKE
verified_at: '2026-12-01T18:54:58.283Z'
verified_sha: 313b6ebf8f44618be97dea37ec6347a7f27886fb
---

# D204 — Proving a reused list row

## Context

[[DECISION-D170-INCREMENTAL-VDOM-LISTS]] reuses a row when none of the values
the compiler listed for it has changed. That is only correct while the list is
complete. No other framework generates a per-row check, so none had to prove
one complete. A missed value shows as a stale row, with no error. The check
needs a tool that answers "is this list complete?" on every test run.

## Decision

**Proof mode.** A reused row is a claim: building it again would give the same
vnodes. While `globalThis.__PUZZLE_PROVE_ROWS__` is a function, `listRows`
builds every row it returns from the cache a second time and compares the two
(`proveRow` and `vnodeDiff` in `client-runtime/views/listBlock.js`). Each row
that differs is one call to that function, with one line naming the first
difference:

```
[puzzle] row cache proof: Inbox list #0 key 42 at tr>td[1]>text: cached "A", fresh "B"
```

- **A kept snippet build is the same claim** ([[DECISION-D166-SNIPPETS]]).
  `stamp()` builds the body a second time on a throwaway state with the
  current arguments (`proveStamp`) and reports
  `[puzzle] row cache proof: snippet "<fits>" (<params>) at <path>`. Both
  checks go through one comparison (`rebuilt`). A snippet body belongs to the
  view that declares it, which is not known where it is stamped, so no
  `__proving` is set, and the proof build's binds go into the declaring
  view's bind diagnostic as a real build's would.
- **Development only, zero production bytes.** Every caller sits behind the
  inline `__PUZZLE_DEV__` probe. `TestBuildDevDefineDCE` checks that no
  production bundle holds `__proving`.
- **The row is not repaired.** The pass still returns the cached vnode, so a
  development render shows what a production render shows.
- **The second build leaves real state alone.** It runs on a throwaway row
  state (the one the duplicate-key path builds), so the handler slots, static
  caches and nested blocks it fills are its own, and a nested list under it is
  built whole from fresh blocks. While it runs the view carries `__proving`,
  which keeps those nested passes out of the dev list counters and the binds
  out of `__bind`'s dev record. A throw in the fresh build is reported and
  does not leave the pass.
- **What "equal" means.** The same tag; the same key, by identity, as the
  patcher matches it; the same attributes with equal values (arrays and plain
  objects by contents and length, dates by time, any other object only
  itself); equal children, island and portal children included. A function
  with no `prototype` (every closure the compiler writes) equals any other
  such function. A class or constructor equals only itself. A function under
  an `@event:bind` key must be the same function, which is what catches a
  stale bind target. A component compares its props and slot content, plus
  one clause: a record prop whose revision moved since the mounted child last
  refreshed is a difference. A slot marker that showed its fallback has the
  fresh fallback built and compared. A marker's slot (`st`) is not compared:
  it holds kept builds, not something the marker shows.
- **What it cannot see:** a child component's own tree, what a handler does
  when it fires, the live page (a typed control value), and the patcher.
- **The repo's tests fail on a report.** `tests/setup.js` sets the switch for
  every vitest suite and fails the test (`afterEach`, and `afterAll` for a
  late render) when a report arrived. A suite that counts calls to a row's
  render function or a library function switches proof off for the file or
  for one test, because the second build is counted too.

**The random-operation test** (`tests/random-ops.test.js`) is the second half,
for what proof mode cannot see. One compiled fixture per row shape
(`tests/fixtures/random-ops/`, built by `npm run build:random-ops`) gets a
seeded stream of operations: change a field in place, replace an item with an
equal or a changed object, write view state, re-run `data()`, swap, insert,
remove, update a record, and start a leave of the component that stamps a
snippet. After every operation the live DOM, every form control's value and
the arguments every handler receives must match a **fresh mount of the same
state**. The fresh mount is the oracle, so no switch to turn caching off is
needed. Snippet fixtures cover two declarations taking turns at one marker, a
marker in a range loop, a control below a root of the body, a snippet declared
in a row whose key is null, a body the compiler does not describe, markers that
sit out renders, and a receiver that leaves with an animation. A fixture whose
plain items reach a child component, as a prop or through a snippet, sets
`inPlace: false` and skips the in-place change, because a child handed the
same object does not see it change
([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]). `PUZZLE_RANDOM_OPS_SEED` replays a
failure. Breadth of template shapes lives in the compiler's own table tests
(`compiler/internal/codegen/rowinputs_test.go`).

## Alternatives rejected

- **Trust the compiler's listing with table tests alone.** A table checks the
  shapes someone thought of. Proof mode checks every row of every compiled
  template the suite renders.
- **Repair the row when the proof finds a difference.** A development render
  would then differ from a production one and hide the bug it found.
- **Compare a function by identity everywhere.** Every rebuilt closure is a
  new function, so every row with a handler would report.
- **A switch that turns caching off as the oracle.** The fresh mount needs no
  second code path in the runtime.

## Consequences

- A function with internal state is advanced by the second build. Proof mode
  assumes the pure-function contract that D170 states.
- `__PUZZLE_PROVE_ROWS__` and `__proving` are internal. They are not in
  `types/index.d.ts` or the SPEC; `tests-types/runtime` declares them for the
  runtime type check only.
- An app can set the switch in a development build to find an impure function
  in a row, but nothing documents it and its output is not a stable format.
- Tests: `tests/list-proof.test.js` (the equality rules and the setup wiring),
  `tests/random-ops.test.js`.
