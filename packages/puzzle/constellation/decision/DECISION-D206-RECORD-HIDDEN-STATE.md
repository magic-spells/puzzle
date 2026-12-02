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
- Each getter first checks that the object has the field
  (`#store in this ? this.#store : undefined`). An object that has a record's
  prototype but was not built by its class reads `undefined`, which is what it
  read when the state was five own properties. So a clone that keeps the
  prototype acts as a record outside any store. The setters have no check:
  only the store and the adapter write these names, and only on records they
  hold.
- The store writes the state with plain assignments (`record._store = this`,
  `record._type = type`, `record[RENDER_REV] = 0`).
- The names are setters, so a payload key called `_store` would reach the
  hidden state. One skip set (`MERGE_SKIP` in `model.js`) guards every payload
  path, the constructor included.
- `model.js` imports `renderRev.js` to declare the revision accessor.
  `renderRev.js` still imports nothing, so the views still never import
  `model.js`.

Creating 10,000 three-field records takes 8.6 ms, where 0.10.1, which used
`defineProperty`, took 16.1 ms (median of 9 runs on a shared machine; D207
takes it to 6.6 ms). The figure includes walking the schema in place, which
ships with this change. A record of 8 to 10 fields is 16 to 32 bytes smaller
than with `defineProperty`; every other width is the same size. The getter
checks cost 85 bytes, 26 to 30 gzipped; reading `_store` 10,000 times takes
the same time with or without them.

## Alternatives rejected

Times are for creating 10,000 three-field records.

- **Five non-enumerable properties, one `Object.defineProperty` call each**
  (three in the constructor, two in `Store._instantiate`), as in 0.10.1:
  16.1 ms. One such call costs about 110 ns in V8, far more than a plain write.
- **One hidden holder object per record**, made with one `defineProperty`, the
  names being accessors that read through it: about 1.3 ms slower than private
  fields, and 32 bytes more per record (271 against 239). It is the only shape
  that keeps a `Proxy` or `Object.create(record)` reaching the store.
- **Private fields for the four names, the revision still defined as a
  property:** half the gain.
- **A property under a Symbol key, written with a plain assignment:** spread
  and `toJSON()` copy Symbol keys, so the state would leak into copies and
  equality checks.
- **A side table (a `WeakMap` keyed by record):** a slower write for every
  record, and more memory.
- **Getters with no check**, reading the private field straight away: about
  26 to 30 bytes gzipped smaller, but a clone that keeps the prototype (lodash
  `cloneDeep`, Ramda `clone`) then throws a `TypeError` as a prop, in a bound
  input and in `update()`. Cloning a record for an edit form is a common habit.
- **A check in fewer getters:** the revision alone leaves binding and
  `update()` on a clone throwing; the revision and `_type` still leave
  `update()` throwing.

## Consequences

- **A clone that keeps the prototype is a copy outside the store.** lodash
  `cloneDeep` and `clone`, Ramda `clone`, and
  `Object.assign(Object.create(Object.getPrototypeOf(record)), record)` read
  `_store`, `_type`, `_synced`, `_deleted` and the revision as `undefined`. It
  can be passed as a prop, bound to a form control, and changed with
  `update()`, which edits only the copy and tells nobody.
- **A `Proxy` around a record and `Object.create(record)` no longer reach the
  store.** They read the hidden names as `undefined` too. A proxy's `update()`
  writes through to the record but notifies no view; `Object.create(record)`'s
  `update()` writes only the new object. Copy a record with spread or
  `toJSON()`, or edit it through `/forms`.
- The hidden names are not own properties: `Reflect.ownKeys(record)` lists
  only fields, and `'_store' in record` is true through the prototype.
- `new Model({ _type: 'x' })` outside a store drops `_type`, as a record in a
  store always did.
- `_type` has a setter, so the store can write it. No payload path reaches it.
  Writing a hidden name on a clone throws a `TypeError`; nothing in the
  framework does that.
- `Object.freeze(record)` does not stop the store from writing the state.
- **Field layout in V8.** The five private fields take the first slots inside
  the object, so a record keeps its first 10 fields inside the object. In a
  model with more than 10 fields, each field after the 10th costs one more
  memory read (about 0.7 ns).
- Tests: `tests/model.test.js` ("hidden state stays out of every listing, copy
  and comparison", "a record no store holds reads the empty state", "a payload
  cannot write hidden state, at construction or in a store") and
  `tests/record-clone.test.js` (a prototype-keeping copy read directly, as a
  component prop, and in a bound input).
