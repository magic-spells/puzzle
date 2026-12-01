---
name: static subtree cache sites
status: verified
path: compiler/internal/codegen/staticcache.go
language: go
summary: Detects maximal fully-static subtrees and emits them as per-owner build-once cache sites.
connections:
  - COMPONENT-CODEGEN
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D166-SNIPPETS
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
---

# staticcache.go

Build-once static subtrees ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]): a maximal
fully-static subtree of three or more vnodes is emitted as
`(this.__c[n] ??= …)` (or `s.c[n]` on a row's or a snippet build's state) and
returned by reference, so the patcher's identity short-circuit skips it.

- **Static** = static attributes (including `ref`, `key`, `island`, `flip`),
  handlers the emitter caches (D62: on the instance, or on a row or snippet
  state when `rowStable` returns one — the same call the emitter makes),
  literal text, static element children. A controlled form value, component,
  marker, snippet, portal or control flow makes it dynamic.
- A static `island`'s children are cached at any size; a dynamic island seed is
  never cached, because the cache is per instance while an island re-seeds on
  remount (D44) — a cached seed would show the first render's values forever. A
  row holding a dynamic seed is declined (`declineIsland`).
- **`nextCacheSlot` also gives a slot marker its `st`** (`emitSlot`, for a
  marker with arguments): the object where the snippet that fills it keeps its
  last build ([[DECISION-D166-SNIPPETS]]). It comes from the same counter and
  obeys the same `cachingAllowed` rule, so `this.__c` and a row's `s.c` hold
  both kinds.
- **Excluded bodies:** non-lowered loop bodies (range loops, `.map` fallbacks,
  loops inside a snippet body) — they own no state, so one slot would be shared
  by every iteration. A snippet body caches on the state of one build: a kept
  build keeps its cache, and a new build starts with an empty one, so a build
  never shows another build's static subtrees or handlers.
