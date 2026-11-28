---
name: D63 — One frame scheduler with a hidden-tab timer fallback
status: verified
verified_at: '2026-11-24T18:13:21.008Z'
connections:
  - COMPONENT-STORE
  - DOC-DATASTORE
verified_sha: 0b6e58cdc34055741ad520c827f3d9c2b58d4e77
code_refs:
  - client-runtime/scheduler.js
  - client-runtime/datastore/store.js
  - client-runtime/app.js
---

# D63 — One frame scheduler with a hidden-tab timer fallback

Store flushes, view renders and `app.idle()` checks batch onto `requestAnimationFrame`. Chrome suspends rAF in hidden tabs, so without a fallback a backgrounded app would queue work behind a frozen frame and no subscriber would hear anything until the tab was shown.

## Decision

- The rule lives once, as `frame(run)` in `client-runtime/scheduler.js`:
  - hidden tab (`document.hidden`) or no rAF (Node, tests) → `setTimeout(0)`;
  - otherwise rAF **plus** a 220ms fallback timer, covering a tab that hides before the frame.
  - Whichever fires first runs `run`; the other does nothing.
- `schedule(job)` wraps `frame` for store flushes (`Store._scheduleFlush`, which arms both subscriber delivery and batched persistence) and `setState()` renders, and counts them for `renderTick()` ([[DECISION-D188-TICK]]) and `app.idle()` (D185).
- A frame that fires after an explicit `flush()` finds nothing pending; `flush()` is idempotent.

## Alternatives rejected

- **A `visibilitychange` listener that flushes on hide** — per-store listener lifecycle, and it misses work that starts while hidden (the schedule-time branch is needed anyway).
- **Always `setTimeout`, drop rAF** — loses frame-aligned batching on the visible path.
- **Flush at the end of the current task (a microtask), as Vue and Svelte do** — work would start in the click's task instead of the next frame, and the frame and timer code would go. But the frame is the one point after everything a task and its promises wrote and still before paint. On a microtask, writes on either side of an `await` render separately; a render lands between two handlers of one bubbling event; N tasks in one frame cost N flushes, `data()` runs, renders and whole-store storage writes; and a self-sustaining update loop freezes the tab in production instead of running once per frame. The frame wait is shorter than a frame and costs nothing when the update fits in the frame that follows.

## Gotchas

- Hidden-tab delivery is delayed by browser timer throttling (≥1s, ~1/min after 5 min), never dropped.
- rAF-driven work outside the scheduler (animation flights) still freezes in hidden tabs, so browser checks run in a background tab can't be trusted for timing.
- A `setState()` made inside a `requestAnimationFrame` callback (a drag or scroll handler) renders on the following frame, since that frame's callbacks are already running; code that must paint in the same frame calls `refresh()`.
