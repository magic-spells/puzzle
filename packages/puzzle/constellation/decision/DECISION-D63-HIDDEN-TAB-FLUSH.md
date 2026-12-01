---
name: 'D63 — One scheduler: the first job runs in its own task, the rest wait for the frame'
status: built
verified_at: '2026-11-29T02:58:48.779Z'
connections:
  - COMPONENT-STORE
  - DOC-DATASTORE
verified_sha: 6ecdcf4cdb57457c646566168c3f54b8b5dcded2
code_refs:
  - client-runtime/scheduler.js
  - client-runtime/datastore/store.js
  - client-runtime/app.js
---

# D63 — One scheduler: the first job runs in its own task, the rest wait for the frame

A store flush or a view render never runs in the middle of the code that asked for it. It is scheduled. The rule for when it runs has to do two things at once: start the work for a click without a wait, and still batch the writes that come close together. Chrome also stops `requestAnimationFrame` in hidden tabs, so anything that waits for a frame needs a timer behind it.

## Decision

The rule lives once, in `client-runtime/scheduler.js`.

`schedule(job)` takes store flushes (`Store._scheduleFlush`, which arms both subscriber delivery and batched persistence) and `setState()` renders:

- **The first job runs as soon as the code that scheduled it is done.** That is the end of the current task (a microtask). Jobs scheduled before that point run together, in the order they were scheduled.
- **Every job scheduled after the first one has started waits for the next frame.** A write after an `await` on a request or a timer, a later task in the same frame, and a job that a running job schedules all land together on the frame.
- **The first frame that finds no job waiting makes the next job a first job again.** A frame that ran jobs does not.
- **Inside an event, the first job runs after every handler of that event.** A browser runs microtasks between two listeners of one event, and a render there would change the listeners the event has not reached yet. So when an event is still being dispatched (`window.event` is set), the job runs from a listener the scheduler adds on `window` for that one event. If the event never gets to `window`, the job runs on the frame.
- **A job scheduled inside an event that script dispatched (`button.click()`, `dispatchEvent`) waits for the frame**, and so do the other jobs of that task. That event is over by the end of the task, and the code that dispatched it may be a listener of another event.
- No job ever runs before a job scheduled earlier.

`frame(run)` waits for the next frame. `schedule()` uses it, and so do the `app.idle()` checks:

- hidden tab (`document.hidden`) or no rAF (Node, tests) → `setTimeout(0)`;
- otherwise rAF **plus** a 220 ms fallback timer, covering a tab that hides before the frame;
- whichever fires first runs `run`; the other does nothing.

`schedule()` counts its jobs for `renderTick()` ([[DECISION-D188-TICK]]) and `app.idle()` ([[DECISION-D185-APP-IDLE]]). A job whose work an explicit `flush()` or an immediate render already did finds nothing pending; `flush()` is idempotent.

## What an author sees

Measured in Chromium and WebKit with real input, against the frame-only rule this replaced. The output is the same in every row; what changes is when the work runs and, in two rows, one more flush.

| Case | Frame-only | Now |
|---|---|---|
| A click with one write | 1 render on the next frame | 1 render in the click's own task |
| Two handlers of one click | 1 render on the frame | 1 render after both handlers; the second handler still sees the old DOM |
| Writes on both sides of an `await` in a click handler | 1 flush on the frame | 1 flush in the click's task when the awaited value was ready; otherwise the first write renders at once and the second on the frame |
| Three timer tasks in one frame | 1 flush | 2 flushes: the first task's, then one for the other two |
| A hook that sets state on every render | 1 render a frame | 1 render a frame |
| `setState()` in a `requestAnimationFrame` callback | renders on the following frame | renders in the same frame; in a loop that sets state every frame, one frame behind after the first |
| Hidden tab | timers | the first job at the end of its task, the rest on timers |

## Alternatives rejected

- **Wait for the frame every time.** This was the rule through 0.10.1. Everything a frame's tasks wrote landed in one pass before paint. But the work for a click did not start until the next frame: a wait of 10 to 16 ms on the keyed benchmark's create, replace, update and append tests, where Vue, Svelte and Solid start at once. An experiment that removed the wait (same sitting, plain list) took create 1,000 rows from 47.2 to 35.2 ms, update every 10th row from 34.6 to 22.9 ms and the score from 1.41 to 1.28, with JavaScript time unchanged.
- **Run every job at the end of its task (a plain microtask), as Vue and Svelte do.** It removes the wait and the frame code. Measured against the frame-only rule: writes on both sides of an `await` cost 2 flushes and 2 `data()` runs where the frame cost 1; three timer tasks in one frame cost 3 flushes; a hook that sets state on every render runs once per microtask, which freezes the tab in production. And a render lands between two handlers of one real click, which breaks ordinary templates:
  - `{#if open}<div @click={ collapse }>…</div>{:else}<div><button @click={ expand }>…</button></div>{/if}`: the click that opens the card also closes it.
  - `<div @click={ open ? close : null }><button @click={ show }>`: the same.
  - `<div @click={ armed ? rowClick : null }><button @click={ disarm }>`: `rowClick` does not run for the click that disarms it.
  - A delete button inside a clickable row of an unkeyed `{#for}`: the row handler runs for the row that took the deleted row's place.

  `tests-browser/scheduler.spec.js` pins all four. jsdom cannot: it runs no microtasks between two listeners.
- **The first job on a bare microtask, the rest on the frame.** It keeps the batching, but the first render still lands between two handlers of one click, so the same four templates break.
- **Let the runtime's own listener wrapper say that an event is being dispatched**, instead of reading `window.event`. It would also hold inside a shadow root. But it is more code, it runs on every handler call, and it misses listeners the runtime did not bind (an author's own `addEventListener`, a library).
- **A `visibilitychange` listener that flushes on hide** — per-store listener lifecycle, and it misses work that starts while hidden (the schedule-time branch is needed anyway).
- **Always `setTimeout`, drop rAF** — loses frame-aligned batching on the visible path.
- **Run at the next task or the next frame, whichever comes first** (a `MessageChannel` message racing rAF), to skip the wait without rendering inside the event's own task — after a real click or key press Chromium runs the next frame before a message posted from the handler (20 of 20 in headless Chromium; WebKit took the message after a mousedown and the frame after a keydown), so the input paths where the wait shows do not move. The task wins only for timers, fetch responses and code inside a rAF callback, and there it renders once per task: three writes from separate tasks inside one frame cost three flushes, `data()` runs, renders and storage writes where the frame costs one; `app.idle()` steps once per task instead of once per frame; and a hook that sets state on every render ran more than 300,000 renders in 500 ms in a production build where the frame runs 62. Prototyped and dropped.
- **Flushing the store from a view's own pending render**, so a handler's `setState()` followed by a record write renders that view once instead of twice — the store delivery then reaches child views before their parent has passed them new props. A list/detail page whose handler does `setState('selected', next)` and then destroys the shown record delivered the deletion to the detail child while it still held the old id: the child was destroyed and remounted (its draft lost) or stuck on the error view. The second render it saved is wasted work, never wrong output. Tried in https://github.com/magic-spells/puzzle/pull/346, reverted in https://github.com/magic-spells/puzzle/pull/348; `tests/view.test.js` pins the select-then-delete handler.

## Gotchas


- **The first render lands before the browser's default action for the event, and before the next event of the same task.** Two handlers behave differently from the frame-only rule:
  - A `@keydown` handler that writes the typed field's own value and does not call `preventDefault()`: the render sets the field, then the browser inserts the key, so the field shows one more character than the state holds. Write the value in `@input`, or call `preventDefault()`.
  - `@click={ dragging ? null : onClick }` with `dragging` set in `pointerdown` and cleared in `pointerup`. `pointerup` and `click` are one task, so no frame falls between them, and under either rule the result depends on how long the press lasts. Frame-only: a press shorter than a frame ran `onClick`, a longer one did not. Now: a press longer than a frame runs `onClick`, because the `pointerup` render lands before the click; a shorter one, such as a touch tap, does not. Read the flag inside the handler instead: `setState()` writes the state at once, and only the render is scheduled.
- **An event that never reaches `window`** takes the frame, as before: a handler that calls `stopPropagation()`, the `:stop` modifier, `focus`, `blur`, `mouseenter`, a `message` on a port. The scheduler's listener is removed either way.
- **`window.event` is not set for a listener inside a shadow tree.** An app mounted inside a shadow root gets its first render at the end of the microtask, which can be between two handlers. Nothing in this repo mounts an app there.
- `window.event` between two listeners of one event is checked in Chromium and WebKit with real input, and not yet in Firefox.
- A `setState()` made inside a `requestAnimationFrame` callback renders in that frame only when it is the first job. Code that must paint in the same frame calls `refresh()`.
- Hidden-tab delivery is delayed by browser timer throttling (≥1s, ~1/min after 5 min), never dropped.
- rAF-driven work outside the scheduler (animation flights) still freezes in hidden tabs, so browser checks run in a background tab can't be trusted for timing.
- The rule's state is module-level. In jsdom, `element.click()` is an event that script dispatched, so a handler's job waits for the frame. A test that throws away fake timers while a job is waiting leaves the next jobs of that file waiting for the frame too. `tests/scheduler.test.js` loads a fresh copy of the module for each test.
