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

Creating 10,000 three-field records takes 11.1 ms (18.1 ms with
`defineProperty`). The figure includes walking the schema in place, which
ships with this change. A record of 8 to 10 fields is 16 to 32 bytes smaller
than with `defineProperty`; every other width is the same size.

## Alternatives rejected

Times are for creating 10,000 three-field records.

- **Five non-enumerable properties, one `Object.defineProperty` call each**
  (three in the constructor, two in `Store._instantiate`): 18.1 ms. One such
  call costs about 110 ns in V8, far more than a plain write.
- **One hidden holder object per record**, made with one `defineProperty`, the
  names being accessors that read through it: about 1.3 ms slower than private
  fields, and 32 bytes more per record (271 against 239).
- **Private fields for the four names, the revision still defined as a
  property:** half the gain.
- **A property under a Symbol key, written with a plain assignment:** spread
  and `toJSON()` copy Symbol keys, so the state would leak into copies and
  equality checks.
- **A side table (a `WeakMap` keyed by record):** a slower write for every
  record, and more memory.
- **A check in each getter (`#store in this`)**, so that an object the class
  did not build reads `undefined`: 85 bytes more code (about 30 gzipped) for
  all five, which makes the bundle larger than it was before this change, to
  serve objects nothing in the framework creates. A check on the revision
  alone is about 8 bytes gzipped but leaves binding and `update()` on a copy
  throwing; `_store`, `_type` and the revision together are about 24. With a
  check, a `Proxy` reads `_store` as null and its `update()` notifies nobody.

## Consequences

- **Only an object built by the model class has the state.** A `Proxy` around
  a record, `Object.create(record)`, or a deep clone that keeps the prototype
  throws a `TypeError` when a hidden name is read. That includes passing such
  an object to a component as a prop (the prop comparison reads the revision),
  binding it to a form control, and calling its `update()`. Copy a record with
  spread or `toJSON()`.
- The hidden names are not own properties: `Reflect.ownKeys(record)` lists
  only fields, and `'_store' in record` is true through the prototype.
- `new Model({ _type: 'x' })` outside a store drops `_type`, as a record in a
  store always did.
- `_type` has a setter, so the store can write it. No payload path reaches it.
- `Object.freeze(record)` does not stop the store from writing the state.
- **Field layout in V8.** The five private fields take the first slots inside
  the object, so a record keeps its first 10 fields inside the object. In a
  model with more than 10 fields, each field after the 10th costs one more
  memory read (about 0.7 ns).
- Tests: `tests/model.test.js` ("hidden state stays out of every listing, copy
  and comparison", "a record no store holds reads the empty state", "a payload
  cannot write hidden state, at construction or in a store").
