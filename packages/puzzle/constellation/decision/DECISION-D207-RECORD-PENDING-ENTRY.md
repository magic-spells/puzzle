---
name: D207 — A changed record is its own pending notification entry; the flush spells its key
status: built
connections:
  - COMPONENT-STORE
  - FILE-STORE
  - DECISION-D161-AUTO-FETCHING-FINDS
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D184-STORE-OBSERVE
  - DECISION-D206-RECORD-HIDDEN-STATE
  - TEST-DATASTORE
---


# D207 — A changed record is its own pending notification entry

## Context

`_notify(type, id)` queued two entries for every change: the collection key
and the record key `"<type> <id>"`. The record key is a new string each time,
and the first use of a new string as a `Map` key is slow in V8 (about 190 ns:
the string is flattened, hashed and put into a growing table). In a batch of
10,000 creates that was about 3.4 ms of 11. Most of the time nobody is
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
- **A batch larger than the subscription table** first asks, once per type,
  whether any subscribed key names a record of that type. When none does, the
  batch spells no key of that type. A smaller batch spells its keys: that costs
  less than walking the table.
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

For 10,000 records (median, ms): create 11.1 → 7.7, update every 10th
0.85 → 0.63, destroy all 5.5 → 2.3.

## Costs

- About 250 bytes of code, 105 to 113 gzipped.
- A flush that carries one change costs about 20 ns more (3 to 5%), because
  the key is worked out from the record again.

## Alternatives rejected

- **Spell every record key at flush, with no test of who is subscribed.** No
  gain: the cost only moves from the write to the flush.
- **Decide at `_notify` time whether anyone is subscribed.** It misses a
  subscription added between the write and the flush.
- **Count record subscriptions per type**, kept in step by subscribe and
  unsubscribe. A cache that must be kept in step, and tests write
  `subscribersByKey` directly.
- **Hand the record to `_notify` as a third argument** (saves the lookup,
  about 0.5 ms per 10,000). The adapter and the tests call `_notify(type, id)`,
  and tests assert its two arguments.
- **Walk the subscription table when the batch is larger**, turning each
  subscribed key back into a record. Two gather paths, and a removed record
  cannot be found from its key.

## Consequences

- Whatever reads `_pendingKeys` must expect records among the strings.
  `testing/settled.js` already tests `typeof key === 'string'`; devperf reads
  only `.size`. The adapter's `notifyKey` still writes key strings.
- Tests: `tests/store-observe.test.js` ("a record observation added after the
  write, before the flush, is still called", "a batch larger than the
  subscription table reaches exactly the records observed", "a large batch of
  a type nobody observes by id calls only its collection observers", "is
  called once when a record is removed and another created under its id in one
  batch") and `tests/devtools-bridge.test.js` ("lists each changed key once,
  record keys spelled out, however the record changed").
