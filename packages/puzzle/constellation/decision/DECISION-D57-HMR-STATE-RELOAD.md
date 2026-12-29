---
name: >-
  D57 — A script edit is a state-preserving reload: snapshot/restore across the SSE reload
status: verified
verified_at: '2026-12-02T01:36:09.048Z'
connections:
  - DECISION-D209-HOT-UPDATES
  - DECISION-D27-FAST-DEV-REBUILDS
  - DECISION-D161-AUTO-FETCHING-FINDS
  - COMPONENT-DEV-SERVER
  - COMPONENT-PUZZLE-APP
  - COMPONENT-PUZZLE-VIEW
  - COMPONENT-STORE
  - DOC-SPEC
  - DOC-SPEC-BUILD
code_refs:
  - client-runtime/devstate.js
  - client-runtime/app.js
  - client-runtime/views/PuzzleView.js
  - client-runtime/datastore/store.js
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# D57 — A script edit is a state-preserving reload

Template and style edits are swapped into the open page ([[DECISION-D209-HOT-UPDATES]]). Everything else `puzzle dev` rebuilds reloads the page, and state crosses the reload: store contents, adapter read state and every mounted view's local state survive a `.pzl` edit mid-flow (modal open, form half-filled, deep in a nested route). See [[DOC-SPEC-BUILD]] §27.

## Why
Warm rebuilds are fast ([[DECISION-D27-FAST-DEV-REBUILDS]]) and the app is one bundle, so on localhost the main cost of a reload is lost state. New script code cannot replace running code safely: live instances keep old closures, fields and subscriptions. A reload with state restored has none of those hazards.

## Decision

- **Reload + transplant.** The new bundle always runs whole (no stale closures, no double listeners). The injected SSE client calls `window.__PUZZLE_APP__.__devSnapshot()` right before `location.reload()`, which writes a one-shot `sessionStorage` blob, `__puzzleHMR`; the reload happens even if the snapshot throws.
- **Dev-only by define.** The build defines `__PUZZLE_DEV__` (`true` in dev, `false` in production, where minification strips every guarded branch — zero production bytes). The runtime probe treats an **undefined** define as dev, so the unbundled runtime (vitest, a foreign bundler) keeps the hooks present but inert. Never read `__PUZZLE_DEV__` bare — always through the `typeof` probe, or an unbundled run throws `ReferenceError`.
- **Snapshot** (`client-runtime/devstate.js`), each step fail-soft:
  - the store's records in the `_persist()` wire shape, plus the adapter read state ([[DECISION-D161-AUTO-FETCHING-FINDS]]) so a save does not refetch complete collections; in-flight requests are not carried;
  - each live view's **state layer** only (`setState` + `created()` state, via `getState()`), filtered to JSON-safe plain values — functions, DOM nodes, records and anything containing them are dropped, because `data()` re-derives them from the restored store. Keyed `${class name}:${per-class mount index}`, deterministic because the same URL mounts the same chain in the same order;
  - the route travels in the URL (path/hash). Memory mode has no dev-server story.
- **Restore in two phases**, inside `PuzzleApp.mount()`: read and delete the blob (discard it if older than 10 s, so a manual F5 cold-starts); **before** the initial navigation, hydrate the store in replace mode (the snapshot overrides duplicate-pk records from configured `storage`) and then the read state; **after** it, `setState(saved)` then `refresh()` into each live view whose key matches, so keys `data()` derives from local state (a filter tab, a `canAdd` flag) see the restored values. Any failure means a cold start, never a crash.
- **The edited component restores too.** Keeping a form's state while editing that form is the point; keys the new `data()` no longer reads are inert.

## Known edges (dev-only, fail-soft)
Focus and selection are lost; islands re-seed; a skeleton-gated view whose `data()` commits after restore can clobber restored defaults; class-name collisions or a data-driven mount order can mis-key a view (it cold-starts).

## Alternatives rejected
- Swapping whole modules, scripts included — esbuild has no HMR runtime, and live instances would keep the old module's closures. D209 swaps render functions only.
- In-page whole-bundle re-execution without reload — two live module graphs, doubled globals, leak-prone teardown.
- Injecting `sessionStorage` as the app's `storage` — changes app semantics (per-write persistence nobody opted into).
- Per-changed-file restore skip — not needed until restore-all misbehaves in practice.
