---
name: Store
status: verified
connections:
  - COMPONENT-PUZZLE-MODEL
  - COMPONENT-PUZZLE-VIEW
  - COMPONENT-ADAPTER
  - COMPONENT-DEVSTATE
  - FLOW-REACTIVITY
  - FILE-STORE
  - DOC-SPEC-DATA
  - DECISION-D112-STORE-ID-KEY-NORMALIZATION
  - DECISION-D146-TRANSACTIONAL-ANCESTOR-REFRESH
  - DECISION-D161-AUTO-FETCHING-FINDS
  - DECISION-D184-STORE-OBSERVE
  - DECISION-D189-AGENT-HOOKS
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
notes:
  - kind: state
    text: >-
      The persistence key is the constant 'puzzle-store', so two apps with storage on one origin
      share it. Per-app keys are an open design question, not built.
  - kind: state
    text: >-
      `_load()` warns through an ungated `console.warn` in every build, not only in dev, for an
      unreadable storage read, unparseable JSON or a hydration throw.
    sha: 9b9c7687
---

# Store

Reactive record registry (`client-runtime/datastore/store.js`) for the configured model classes. The author contract is [[DOC-SPEC-DATA]] §8; server sync and fetching are [[COMPONENT-ADAPTER]], which wraps several of these methods.

## Records and identity

- `createRecord` applies defaults, generates or honors the pk, validates, rejects duplicates, indexes and notifies. A `.primary().required()` key is NOT generated on `createRecord` (so validation rejects a blank one, matching `Model.validate()`); hydration and server upserts call `_instantiate` with `validate = false` and still generate a missing key.
- **Identity is number/string-insensitive** ([[DECISION-D112-STORE-ID-KEY-NORMALIZATION]]): every id-keyed index access and both sides of `hasMany`'s FK filter go through model.js's `recordKey` (numbers → string; fields keep their type).
- `modelFor(type)` is public ([[DECISION-D189-AGENT-HOOKS]]) and resolves OWN properties only — a persisted key like `"constructor"` must not resolve to `Object`.
- `removeRecord` sets `_deleted` and clears `_store`, queues the notification, then deletes from the index — one terminal state shared by `destroy()` and confirmed delete, so stale references can't `save()` a copy back. The notification is queued while the index still holds the record, so the record itself is the pending entry ([[DECISION-D207-RECORD-PENDING-ENTRY]]); nothing runs between the two steps.
- Dev-only registration guards (reserved `__synced`, schema entries named after methods or reserved fields) live in the module-level `assertModelSchemas`, not in class methods — esbuild never drops class members, so only a module function behind the `__PUZZLE_DEV__` probe tree-shakes.

## Finds and tracking

- `findOne`/`findMany` on the core Store are plain local reads (`_findOneLocal`/`_findManyLocal`). The fetching pair `_findOneTracked`/`_findManyTracked` is grafted on by the adapter and only a view's store handle calls it ([[DECISION-D161-AUTO-FETCHING-FINDS]]). Core's share of D161 is the `HANDLE_CTX` symbol and its install/restore in `withTracking`/`unsubscribe`. Core's share of D193 is one development warning: a `query` passed to core's `findMany` (no adapter capability) is ignored and warns once per type; the adapter overrides `findMany` for capability-bearing stores ([[DECISION-D193-SERVER-QUERIES]]).
- **`this._a = options.adapter`** is the per-store gate. The adapter installs its methods on the prototypes once per realm and never removes them, so method presence can't say whether THIS app opted in. `withTracking` installs a request map only when `_a` is set. **Tests of the fetch path must pass `adapter` in Store options AND read through `store._handleFor(subscriber)`** — a raw `store.findOne` is always local.
- `withTracking(subscriber, fn, expectsAsync, pending, requests)` records collection and record-key reads; each run replaces the subscriber's previous set, transactionally (a failing run drops only its own additions). `pending` is the D146 held eval: reconcile is parked for the caller, and `_heldKeys` (refcounted) fences those keys from other evals ([[DECISION-D146-TRANSACTIONAL-ANCESTOR-REFRESH]]). `requests` goes on `subscriber[HANDLE_CTX]` with save/restore stack discipline — the Store has no ambient request slot. `unsubscribe()` clears it; the restore is skipped only when the subscriber `isDestroyed` (read live — `playOut()` unsubscribes a view that may come back).
- **Async tracking serializes**: sync evals run inline even while an async eval is suspended, but one store-wide `_asyncTrackingChain` lets only one async `data()` run at a time. A sync-shaped function that returns a Promise while another async eval is active is dropped and retried behind the chain, so `data()` must be safe to rerun.
- Relationship getters (installed on the shared class prototype at construction, once per class) use the local reads through the record's own `_store`: reactive, never fetching. A record holds the raw Store, so a getter has no handle.

## Notification delivery

- `_notify(type, id)` bumps `_notifySeq` and stamps it into `_pendingKeys` (`Map<entry, seq>`) twice: under the collection key, and under the changed record itself ([[DECISION-D207-RECORD-PENDING-ENTRY]]). An id with no record behind it (a save response moving a record off its old id) is queued under its key string. Anything sampling pending entries (`testing/settled.js`, devperf) iterates `.keys()` and must expect records among the strings.
- `_deliverNotifications` gathers first (`subscriber → highest seq`), then calls `sub.onStoreChange(seq)`; function subscribers are called with no argument. A record entry gets its key at gather time, from the id it has then. A batch larger than the subscription table first collects, in one pass over the table, the types whose records someone watches, and skips the record entries of every other type. Subscribers are called in the order their keys were first queued; when a first save moves a queued record to a new id before the flush, the new id's subscribers come before the old id's (D207). Subscribers added mid-delivery are not notified for that batch; subscribers removed mid-delivery are re-checked against the key set they were gathered from and skipped — the only guard a `store.observe()` callback has.
- **`observe(type, [id,] fn)`** ([[DECISION-D184-STORE-OBSERVE]]) links a fresh wrapper closure straight into `subscribersByKey`/`keysBySubscriber` — a function subscriber outside `withTracking`, so no reset, no request map, no fetch. The wrapper clears `_tracking` while `fn` runs, so reads inside it are never credited to a suspended async `data()`. The key is spelled as `_findOneLocal` and the flush spell it. `stop()` is `_dropSubscription(key, wrapper)`. There is no observe-specific emission. DevTools reports observers as `'fn'`.
- `flush()` delivers each subscriber once in isolation (sync throws and function-subscriber rejections are logged, delivery continues) and (dev) reports the batch to devperf and the DevTools bridge behind inline probes, then writes pending persistence. Scheduling is the shared `scheduler.js` frame (rAF plus a 220 ms fallback timer; a timer alone when hidden).
- **Render revision** (D170, `renderRev.js`): `_notify` stamps its sequence onto the record under the `RENDER_REV` Symbol. The record holds it in a private field ([[DECISION-D206-RECORD-HIDDEN-STATE]]), and `_instantiate` sets it to 0. The revision never advances apart from a notification. A record being removed is found but not stamped, because it is already detached (`_store` is null). The lookup uses `recordsByType`, not `_typeMap` (which would create a collection). `MUTATION_REVISIONS` (D125, model.js) answers a different question — which fields changed since a request went out.
- **`_notifySeq` is also the dedupe mark** (D161, D170). Every mutation path (`update`, `createRecord`, `removeRecord`, `_upsert`, the save response) mutates and calls `_notify` in one synchronous step (`removeRecord` queues just before it deletes from the index), so a `data()` run has seen every sequence at or below `_notifySeq` as read when it starts. Core refresh/prepare and the adapter's settle pass read it there; the committing view stamps it on `_settleMark`, and delivering a batch at or below the mark is skipped. Read before `data()`, the mark can only under-stamp: a change queued during the run is delivered.

## Persistence

Opt-in `options.storage`. `_load()` runs in the constructor and is fail-soft including the `_hydrateAll` walk (an escape would blank the page on every reload): what hydrated is kept, the rest dropped with a warning. The HMR restore calls `_hydrateAll` directly (`{ replace: true }`, in place) and propagates errors. The wire shape is `type → [toJSON() + __synced]`; the out-of-band `__synced` marker restores provenance, and a markerless blob hydrates as synced. Mutations only mark dirty; the O(store) write runs once per `flush()` after delivery, and `PuzzleApp` flushes on `pagehide` and at teardown. All merges use [[COMPONENT-PUZZLE-MODEL]]'s safe merge helper.

**Cost:** `_persistNow()` serializes every record of every type per dirty flush. At 10,000 records that is tens of milliseconds per painted frame, and a sustained write load spends most of its time serializing; a full-quota error is swallowed ([[DOC-STRESS-EXAMPLE]]).
