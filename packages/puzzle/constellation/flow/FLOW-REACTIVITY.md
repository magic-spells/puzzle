---
name: Reactivity flow
status: verified
triggers:
  - { kind: event }
  - { kind: manual }
connections:
  - COMPONENT-STORE
  - COMPONENT-PUZZLE-VIEW
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-PUZZLE-MODEL
  - FILE-STORE
  - FILE-PUZZLE-VIEW
  - FILE-VIEW-MANAGER
  - DECISION-D62-HANDLER-CACHING
  - DECISION-D161-AUTO-FETCHING-FINDS
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D188-TICK
  - DECISION-D197-SHARE
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
---

# Reactivity flow

Two intentionally asymmetric update paths:

1. **Model path**: a store notification, prop change, route-param change, or a
   change to a `shared` key the last run read ([[DECISION-D197-SHARE]]) reruns
   `data({ params, props, shared })`. The settled result REPLACES the derived layer,
   then the view renders and patches. A view that read a changed `shared` key
   re-runs inside the sharer's update, after its patch and before its `afterUpdate()`.
2. **Local path**: `setState()` writes the persistent state layer and schedules a
   render. When the write touches a key the last committed `data()` read through
   `getData()` or `getState()`, that render re-runs `data()` first, once for the
   whole burst of writes ([[DECISION-D23-REFRESH-PATTERN]]); any other key only
   re-renders. `refresh()` re-runs `data()` on purpose, for inputs the runtime
   cannot track.

Implicit two-way binding ([[DECISION-D147-IMPLICIT-TWO-WAY-BINDING]]) uses both: a
bound local writes through `setState` + `refresh`; a bound record writes through
validated `update()`, which comes back as a store notification. The
controlled-property echo compares against the live DOM, so a keystroke patches
nothing back.

## Steps

1. Queries inside `data()` subscribe the view in [[COMPONENT-STORE]]; each run
   replaces the previous subscriptions. With the adapter capability, a tracked
   miss queues a fetch and the run repeats until it settles; only the final warm
   pass's subscriptions commit, and a notification during an open settle window
   folds in as one more pass ([[DECISION-D161-AUTO-FETCHING-FINDS]]).
2. A mutation (`createRecord`, `update()`, adapter upsert, removal) notifies
   record and collection keys and stamps the record's render revision; keys batch
   into one flush on the shared scheduler: at the end of the task for the first write
   after a quiet frame, on the next frame for the writes that follow
   ([[DECISION-D63-HIDDEN-TAB-FLUSH]]).
3. The flush delivers each subscriber once, isolated from failures. Async `data()`
   is last-wins. A `data()` whose tracked find misses returns a promise; a sync
   hit-only first pass stays sync, which decides whether a skeleton shows
   ([[COMPONENT-PUZZLE-VIEW]]).
4. Render → diff → keyed patch in [[COMPONENT-VIEW-MANAGER]]. Children with equal
   props bail out; list blocks return the same vnodes for rows whose shown and
   handed-on values did not change, and the patcher leaves those alone;
   placeholders keep conditional child arity stable.

`this.renderTick()` resolves when steps 2–4 have drained everywhere
([[DECISION-D188-TICK]]); `app.idle()` also waits for async `data()`, fetches,
navigation and locale loads ([[DECISION-D185-APP-IDLE]]).

**One flush, one `data()` run.** A child that both receives a record prop and
queries it would be woken twice (parent's `applyParentUpdate` + its own
`onStoreChange`). Each refresh reads `_notifySeq` before `data()` runs and stamps
it at commit, and writes the record-prop revision snapshot as it begins, so
whichever wake-up lands second is skipped — the child's own notification by the
`seq <= _settleMark` early return, the parent's push by `propsEqual`
([[DECISION-D170-INCREMENTAL-VDOM-LISTS]] item 10).

## What a record prop observes

Records mutate in place, so a record prop compares by **render revision** as well
as reference: `<TodoItem todo={todo}/>` refreshes when that record changes through
`update()` or any store path. Not covered: a related record's fields, a computed
getter's inputs, a deep path, or a direct field assignment (`todo.title = 'x'`,
which the store never sees). For those, pass identity and re-query in the child's
own `data()`. A `{#for}` row draws a different line: it compares the values it
shows by value, so a related field or a getter it shows itself appears on the next
render of its view, and a record it hands on whole follows the revision rule above
([[DOC-SPEC-TEMPLATE]] §28).

## Cost

Propagation is O(1) in depth and forest size: updating any node of a deep tree
reruns `data()` only on that node, because children bail out on equal props
([[DOC-STRESS-EXAMPLE]] `deep-nest`). The unbounded cost is async `data()`, which
serializes store-wide ([[COMPONENT-STORE]]).
