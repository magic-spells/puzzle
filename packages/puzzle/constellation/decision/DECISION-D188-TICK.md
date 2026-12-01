---
name: D188 — this.renderTick() waits for scheduled renders
status: built
connections:
  - COMPONENT-PUZZLE-VIEW
  - COMPONENT-STORE
  - COMPONENT-PUZZLE-APP
  - DECISION-D63-HIDDEN-TAB-FLUSH
  - DECISION-D185-APP-IDLE
  - DECISION-D94-TESTING-EXPORT
  - DOC-SPEC-ANATOMY
  - DOC-TESTING
  - DOC-RELEASE-SURFACE
  - TEST-RUNTIME-LIFECYCLE
---

## Context

`setState()` and store mutations schedule a render without returning a promise. View code that reads a ref or measures the DOM after the change needs to wait for that render to land.

## Decision

`view.renderTick()` (`await this.renderTick()`) returns `Promise<void>` with no import. It resolves once no store flush or view render is scheduled anywhere in the runtime, including the jobs those schedule.

`client-runtime/scheduler.js` holds the rule for when a scheduled job runs ([[DECISION-D63-HIDDEN-TAB-FLUSH]]). `schedule(job)` takes store flushes and view renders: the first job after a quiet frame runs as soon as the code that scheduled it is done, and every job scheduled after that waits for the next frame. `frame(run)` is the wait for a frame: requestAnimationFrame when visible with a 220 ms fallback timer, and a timer directly when hidden or without rAF; whichever fires first runs. The `app.idle()` checks use `frame` too. `schedule()` keeps a module-level pending count; the scheduler's internal `tick()` waits until the count is zero, and `renderTick()` returns it. So after a `setState()` in a quiet app `renderTick()` resolves at the end of the task, and when the render had to wait for the frame it resolves on that frame. A job is not canceled when the work is done early (a manual `flush()`, an immediate render, a destroyed view): its turn still comes, it finds nothing to do, and it releases the count, so `renderTick()` can wait up to one frame longer in those cases.

`renderTick()` only observes. It does not force a flush, and does not wait for a paint, async `data()`, adapter fetches, navigation, locale loading, animations or user timers — `app.idle()` (D185) covers app quiescence with a timeout, and the testing `settled()` (D94) drives tracked work to convergence.

`renderTick()` is on views only. Component code, where refs live, has no handle on the app; app-level code has `app.idle()`. The queue is runtime-wide, so a view's `renderTick()` also covers other views and stores sharing the runtime.

## Alternatives rejected

- **`tick()`** — collides with authors' own `tick` methods on the view class (a clock view's `tick(): void` fails TS2416 against the base class).
- **An importable `tick` function** — built-ins don't need an import; a built-in should not need wiring by every caller.
- **`app.renderTick()` as well** — a second spelling of the same runtime-wide wait, for code that already has `idle()`.
- **Wait one frame** — misses work queued by store delivery and update hooks.
- **Reuse `idle()` or `settled()`** — adds async work and quiet-frame checks, or test instrumentation and forced flushes.
- **Cancellable jobs** — return closures and per-store/per-view handles just to resolve a frame sooner.

## Consequences

The pending count is one increment per scheduled job, not per mutation. A self-scheduling update loop never drains; `renderTick()` has no timeout.
