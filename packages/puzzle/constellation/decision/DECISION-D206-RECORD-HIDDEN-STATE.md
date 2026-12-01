---
name: D206 — A record's hidden state lives in private fields, with the old names as accessors
status: built
connections:
  - COMPONENT-PUZZLE-MODEL
  - COMPONENT-STORE
  - STATE-RECORD
  - FILE-PUZZLE-MODEL
  - FILE-RENDER-REV
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - TEST-DATASTORE
---


# D206 — A record's hidden state lives in private fields

## Context

Every record carries five values that are not data: the store that holds it,
its type name, whether it has been synced, whether it has been removed, and its
render revision ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]). They must stay out
of `Object.keys`, `for…in`, spread, `toJSON()`, `JSON.stringify` and equality
checks. The store, the adapter and devtools must still read them as
`record._store`, `_type`, `_synced`, `_deleted` and `record[RENDER_REV]`.

Each used to be a non-enumerable property made with its own
`Object.defineProperty` call: three in the `PuzzleModel` constructor and two in
`Store._instantiate`. One such call costs about 110 ns in V8, far more than a
plain write, and the five took about a third of the time it takes to create a
record.

## Decision

**`PuzzleModel` declares the five values as private fields and keeps the names
as getters and setters on its prototype.**

- A private field is not a property. Nothing that lists, copies or compares a
  record's properties can see it, so there is nothing to mark non-enumerable.
- The store writes the state with plain assignments (`record._store = this`,
  `record._type = type`, `record[RENDER_REV] = 0`).
- The names are setters, so a payload key called `_store` would reach the
  hidden state. One skip set (`MERGE_SKIP` in `model.js`) guards every payload
  path, the constructor included.
- `model.js` imports `renderRev.js` to declare the revision accessor.
  `renderRev.js` still imports nothing, so the views still never import
  `model.js`.

Creating 10,000 three-field records takes 11.9 ms, where it took 17.7 ms. A
record is the same size or smaller: one of 8 to 10 fields is 16 to 32 bytes
smaller, every other width is unchanged.

## Alternatives rejected

Times are for creating 10,000 three-field records. The old form took 17.6 ms.

- **One hidden holder object per record**, made with one `defineProperty`, the
  names being accessors that read through it: 13.2 ms, and 32 bytes more per
  record (271 against 239).
- **Private fields for the four names, the revision still defined as a
  property:** 13.4 ms.
- **A property under a Symbol key, written with a plain assignment:** spread
  and `toJSON()` copy Symbol keys, so the state would leak into copies and
  equality checks.
- **A side table (a `WeakMap` keyed by record):** a slower write for every
  record, and more memory.
- **A check in each getter (`#store in this`)**, so that an object the class
  did not build reads `undefined`: 85 bytes more code (about 30 gzipped), which
  makes the bundle larger than it was before this change, to serve objects
  nothing in the framework creates.

## Consequences

- **Only an object built by the model class has the state.** A `Proxy` around
  a record, `Object.create(record)`, or a deep clone that keeps the prototype
  throws a `TypeError` when a hidden name is read. That includes passing such
  an object to a component as a prop, because the prop comparison reads the
  revision. They used to read through, or read `undefined`. Copy a record with
  spread or `toJSON()`.
- The hidden names are not own properties: `Reflect.ownKeys(record)` lists
  only fields, and `'_store' in record` is true through the prototype.
- `new Model({ _type: 'x' })` outside a store drops `_type`, as a record in a
  store always did.
- `_type` has a setter, so the store can write it. No payload path reaches it.
- `Object.freeze(record)` does not stop the store from writing the state.
- **Field layout in V8.** The five private fields take the first slots inside
  the object, so a record keeps its first 10 fields inside the object, where
  it kept 12. In a model with more than 10 fields, reading the 11th or 12th
  costs one more memory read (about 0.7 ns). The hidden names now always sit
  inside the object; in a model of 8 fields or more they used to sit outside.
- Tests: `tests/model.test.js` ("hidden state stays out of every listing, copy
  and comparison", "a record no store holds reads the empty state", "a payload
  cannot write hidden state, at construction or in a store").
