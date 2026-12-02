---
name: D63 — One frame scheduler with a hidden-tab timer fallback
status: verified
verified_at: '2026-12-02T01:36:09.048Z'
connections:
  - COMPONENT-STORE
  - DOC-DATASTORE
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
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

### Rendering before the frame

The frame wait is the one real cost of this rule. In one benchmark sitting an early render took the plain-list score from 1.41 to 1.28 and create 1,000 rows from 47 to 35 ms, with JS time unchanged. Every way to get it found so far changes what an app sees:

- **Flush at the end of the current task (a microtask), as Vue and Svelte do.** A browser runs microtasks between two listeners of one real event, so the render lands between a button's handler and its parent's and changes what the rest of the click finds: a card that opens closes again in the same click, a listener bound only while open gets the opening click, and an unkeyed row delete hands the click to the row that moved up. jsdom runs no microtasks between listeners, so no jsdom test can show this. Also: writes on either side of an `await` render separately; N tasks in one frame cost N flushes, `data()` runs, renders and whole-store storage writes; and a self-sustaining update loop freezes the tab in production instead of running once per frame.
- **Render when the event reaches `window`**, after every handler. That is still before the browser's default action, so a checkbox bound to state is put back before `change` fires, a submit button that disables itself stops the submit, a link follows an `href` its handler patched, and `details` ends out of step with its state. A `keydown` render lands before the browser inserts the key, and a `pointerup` render lands before the click.
- **The same, for a single click only, skipping a list of elements that have a click default** (links, forms, inputs, labels, `summary`, media, popover and command buttons). It matched the frame rule in Chromium and WebKit for every template tried, but the list can never be shown complete, it cost about +110 to +190 bytes gzip, and Firefox was not verified.
- **Run at the next task or the next frame, whichever comes first** (a `MessageChannel` message racing rAF). After a real click or key press Chromium runs the next frame before a message posted from the handler, so the input paths where the wait shows do not move. The task wins only for timers, fetch responses and code inside a rAF callback, and there it renders once per task: three writes from separate tasks in one frame cost three flushes, `data()` runs, renders and storage writes where the frame costs one; `app.idle()` steps once per task; and a hook that sets state on every render ran more than 300,000 renders in 500 ms in a production build where the frame runs 62.

### Other

- **Flushing the store from a view's own pending render**, so a handler's `setState()` followed by a record write renders that view once instead of twice — the store delivery then reaches child views before their parent has passed them new props. A list/detail page whose handler does `setState('selected', next)` and then destroys the shown record delivered the deletion to the detail child while it still held the old id: the child was destroyed and remounted (its draft lost) or stuck on the error view. The second render it saved is wasted work, never wrong output. `tests/view.test.js` pins the select-then-delete handler.

## Gotchas

- Hidden-tab delivery is delayed by browser timer throttling (≥1s, ~1/min after 5 min), never dropped.
- rAF-driven work outside the scheduler (animation flights) still freezes in hidden tabs, so browser checks run in a background tab can't be trusted for timing.
- A `setState()` made inside a `requestAnimationFrame` callback (a drag or scroll handler) renders on the following frame, since that frame's callbacks are already running; code that must paint in the same frame calls `refresh()`.
