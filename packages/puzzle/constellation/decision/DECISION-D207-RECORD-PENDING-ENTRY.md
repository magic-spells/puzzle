---
name: D207 — A changed record is its own pending notification entry; the flush spells its key
status: verified
connections:
  - COMPONENT-STORE
  - FILE-STORE
  - DECISION-D161-AUTO-FETCHING-FINDS
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D184-STORE-OBSERVE
  - DECISION-D206-RECORD-HIDDEN-STATE
  - TEST-DATASTORE
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# D207 — A changed record is its own pending notification entry

## Context

`_notify(type, id)` queued two entries for every change: the collection key
and the record key `"<type> <id>"`. The record key is a new string each time,
and the first use of a new string as a `Map` key is slow in V8 (about 190 ns:
the string is flattened, hashed and put into a growing table). In a batch of
10,000 creates that was about 2 ms of 8.6. Most of the time nobody is
subscribed to any of those keys: a list view subscribes to the collection.

## Decision

**`_pendingKeys` holds the changed record itself, not its key string.**
`_notify` already looks the record up to stamp its revision
([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]), and an object is a cheap `Map` key
(about 35 ns).

- **The flush spells the key**, `type + ' ' + id`, as `_findOneLocal` and
  `observe()` spell it. So a subscription made after the write and before the
  flush is still found: `createRecord('task', { id: 7 })`, then
  `observe('task', 7, fn)`, then `flush()` calls `fn`.
- **A batch larger than the subscription table** first makes, in one pass over
  the table, the set of types whose records someone watches (the part of each
  record key before its first space; a type name never contains a space). It
  spells no key of any other type. A smaller batch spells its keys: that costs
  less than the pass.
- **An id with no record behind it** is still queued under its key string: a
  save response that moves a record off its old id.
- **A removal is queued as the record too.** `removeRecord` detaches the record
  (`_deleted`, `_store = null`), queues the notification, then deletes the
  record from the index. `_notify` finds the record and, because it is
  detached, does not stamp a revision on it. Nothing runs between the two
  steps: delivery is always a later flush.
- **Two entries can spell one key** (a removed record, and the record created
  under its id in the same batch). Delivery keeps the highest sequence per
  subscriber, as before, and the development key list names each key once.

For 10,000 three-field records, with a list view watching the collection
(median of 9 runs, ms): create 8.6 → 6.6, update every 10th 0.64 → 0.48,
destroy all 3.7 → 1.9. The machine was shared (load 3 to 5); the run-to-run
spread was about ±8%.

## Costs

- 233 bytes of production code, 102 to 109 gzipped (todos and hello-world).
- A flush that carries one change costs about 30 ns more (429 → 459 ns),
  because the key is worked out from the record again.

## Alternatives rejected

- **Spell every record key at flush, with no test of who is subscribed.** No
  gain: the cost only moves from the write to the flush.
- **Decide at `_notify` time whether anyone is subscribed.** It misses a
  subscription added between the write and the flush.
- **Count record subscriptions per type**, kept in step by subscribe and
  unsubscribe. A cache that must be kept in step, and tests write
  `subscribersByKey` directly.
- **Ask once per type whether any subscribed key starts with `type + ' '`**,
  each answer kept in its own map. Same speed as the one pass, more code.
- **Hand the record to `_notify` as a third argument** (saves the lookup,
  about 0.5 ms per 10,000). The adapter and the tests call `_notify(type, id)`,
  and tests assert its two arguments.
- **Walk the subscription table when the batch is larger**, turning each
  subscribed key back into a record. Two gather paths, and a removed record
  cannot be found from its key.
- **Keep the old call order when a first save moves a record to a new id**
  (see Consequences) by rebuilding the queue at the move, the record's entry
  turned back into its old key string. Correct, but a rebuild per move: 1,000
  first saves answered before one flush took 126 ms, against 3 ms. Keeping the
  order without a rebuild needs a second record of moved records that both
  `_notify` and the flush consult.

## Consequences

- Whatever reads `_pendingKeys` must expect records among the strings.
  `testing/settled.js` already tests `typeof key === 'string'`; devperf reads
  only `.size`. The adapter's `notifyKey` still writes key strings.
- **Call order when a first save moves a record to a new id before the
  flush.** A queued record stands for the key it has at the flush. So the
  subscribers of the new id are called in the place of the record's first
  change, and the subscribers of the old id after them. Queuing the key string
  at the write gives the other order. The same subscribers are called, with
  the same sequence numbers; only the order within that flush differs.
  Example: observe task 1 and task 1000, create task 1, save it (the server
  answers with id 1000), flush: the task 1000 observer runs first.
- Tests: `tests/store-observe.test.js` ("a record observation added after the
  write, before the flush, is still called", "a batch larger than the
  subscription table reaches exactly the records observed", "a large batch of
  a type nobody observes by id calls only its collection observers", "is
  called once when a record is removed and another created under its id in one
  batch") and `tests/devtools-bridge.test.js` ("lists each changed key once,
  record keys spelled out, however the record changed").
