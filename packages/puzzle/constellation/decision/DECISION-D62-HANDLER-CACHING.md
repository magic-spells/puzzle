---
name: D62 — @event handlers emit instance- or row-cached closures
status: verified
verified_at: '2026-12-01T18:54:58.283Z'
connections:
  - DECISION-D16-COMPOSITION-SLOTS-CALLBACKS
  - DECISION-D18-PER-NODE-LISTENERS
  - DECISION-D38-EVENT-MODIFIERS
  - COMPONENT-CODEGEN
  - COMPONENT-VIEW-MANAGER
  - DOC-SPEC
code_refs:
  - compiler/internal/codegen/codegen.go
  - compiler/internal/codegen/lower.go
  - compiler/internal/codegen/listblock.go
verified_sha: 313b6ebf8f44618be97dea37ec6347a7f27886fb
---

# D62 — `@event` handlers emit cached closures wherever the capture allows

A fresh arrow per render defeats `patchComponent`'s prop equality (a child taking a callback prop re-runs `data()` on every parent render) and churns DOM listeners on every patch. So codegen caches each handler closure on whatever object outlives the render.

## Decision

The compiler decides per site in `lowerer.handler` (`lower.go`), reading the expression tree — the arguments' template-binding refs, data reads and function calls — never source text (a string literal containing `"__d."` still caches).

- **Instance cache** — the bare form `@click={ h }`, or a call whose arguments read only literals, `event` and its chains, arrow params and allowed globals: `((this.__h ??= {})[N] ??= (event) => this.events.h(event))`. `N` is a per-file site counter shared by `render()` and `renderSkeleton()`, so an unchanged file recompiles byte-stable.
- **Row cache** — inside a lowered item-form `{#for}` (D170), arguments that read only bindings a site owns cache on that site's live state: `(s.h0 ??= (event) => this.events.deleteTodo(s.item))`. `s.item` is the row's current item, so one closure survives updates, reorders and same-key replacement. A `<Snippet>` parameter is owned too: its handler caches on the state of one build of the snippet and reads `s.a.<name>` when it fires. A marker keeps a build while nothing the body shows changed and writes the current arguments into it, so a kept build's handler reads the current arguments; a replaced build keeps the ones it was built for ([[DECISION-D166-SNIPPETS]]). A range-loop variable is rebound per iteration, so a closure over one stays fresh. That check is one function, `rowStable` (`listblock.go`), which returns the state to cache on or nil. The static-subtree classifier asks the same `rowStable`, so a cell holding a row-cached handler is cached on the row with it ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]] item 7).
- **Fresh closure** — arguments that read view data (`__d`, a per-render snapshot) or call a library function (`__f`); caching would freeze them. A list row or a snippet body holding one is not described and is built on every pass, because the closure keeps the view data of the render that built it (D170 item 4). A handler-valued conditional (`c ? h1 : h2`) is never cached.
- A cached handler adds nothing to its row's inputs: it reads its arguments when it fires.
- `this.__h` is a reserved instance field beside `__d`/`__f`. The `:once` spent flag lives on the element's listener record, not the function.

## Alternatives rejected

- **Prop equality treats functions as equal / compares source** — a closure over changing data must count as a changed prop; any such hack silently reintroduces stale handlers.
- **Module-level hoisting** — handlers need instance `this`.
- **Leave loop captures fresh** — measured: every row re-ran `data()` for one changed record, and listeners churned on every render.
- **A separate stability test in the static-subtree classifier** — one that accepts only instance-cached handlers leaves a cell holding a row-cached handler rebuilt and diffed on every render, although every part of it is stable for the row. Two rules for one question drift apart; the classifier asks `rowStable`.

## Gotchas

- A child whose props are all static, cached or memoized (D64) skips `data()` on a parent render. An authored per-render closure still pays the full cost.
- `tests/component-prop-bailout.test.js` pins both directions (compiled row shape wakes one child; a hand-written fresh prop wakes all) plus the comparator's boundaries. "Fixing" the fresh-prop cost by deep-comparing props or exempting functions must fail that test. Browser A/B: [[DOC-STRESS-EXAMPLE]] `?handlers=inline|stable`.
