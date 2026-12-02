---
name: PuzzleModel and field builders
status: verified
connections:
  - COMPONENT-STORE
  - COMPONENT-ADAPTER
  - DOC-MODELS
  - DOC-SPEC-DATA
  - FILE-PUZZLE-MODEL
  - DECISION-D48-SCHEMA-VALIDATION
  - DECISION-D114-CALENDAR-DATE-FORMATTERS
  - DECISION-D125-SAVE-RECONCILE-REVISION
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
notes:
  - kind: gotcha
    text: >-
      Each schema object is normalized once into one cached entry (a module WeakMap keyed on the
      schema: fields, relationships, primary key, `date()` fields), so `normalizedSchema()` and
      `relationshipDefs()` return the same shared maps on every call. Callers must never write to
      them; a subclass that inherits its parent's `schema` object shares the parent's entry.
---

# PuzzleModel and `Puzzle.*`

`client-runtime/model.js`. Store records are instances of their registered `PuzzleModel` subclass, so getters and methods work everywhere. The author surface (builders, modifiers, relationships) is [[DOC-SPEC-DATA]] §7/§20/§21 and [[DOC-MODELS]].

## Base class behavior

- Schema normalization, primary-key discovery (`primaryKey()`: the first `.primary()` field, else `'id'`), per-record defaults (object/array defaults `structuredClone` per record), `update`, local-only `destroy`, static and instance `validate`, `toJSON`. Adapter-backed `save`/`delete` are installed by [[COMPONENT-ADAPTER]].
- Validation returns `{ valid, errors }`; static `validate` applies defaults and accepts `{ fields }` for partial checks. It exempts a nullish primary key (`createRecord` generates it) — but only the `required` that `.primary()` implies: `.required()` sets a separate `explicitRequired` flag, so a user-supplied mandatory key reports the error, matching the Store. `min`/`max` on `number()`/`date()` fields fail with a type-mismatch message rather than measuring string length.
- `update(patch)` throws on a pk change while attached, validates only the patched keys, then applies them through the tracked assign (D125 revision stamps land only on applied keys) and calls `store.recordChanged`.
- After `removeRecord` sets `_deleted`, `save()` rejects and `delete()` resolves idempotently; a never-added instance rejects both, asynchronously.
- Relationships are excluded from defaults, validation and JSON; the Store installs their lazy getters.

## Payload safety

- **Hidden state** ([[DECISION-D206-RECORD-HIDDEN-STATE]]): a record keeps its store, type name, synced flag, removed flag and render revision in private fields. `_store`, `_type`, `_synced`, `_deleted` and `[RENDER_REV]` are getters and setters on `PuzzleModel.prototype`, not properties of the record, so no key listing, spread, `toJSON()` or equality check sees them. Each getter reads `undefined` on an object the class did not build, so a clone that keeps the prototype (lodash `cloneDeep`, Ramda `clone`) is a copy outside any store. A `Proxy` around a record and `Object.create(record)` read `undefined` too, so they do not reach the store.
- Pollution-safe copies: every write path, the constructor included, copies through one skip set (`MERGE_SKIP`): `__proto__`/`constructor`/`prototype`, and the hidden names `_store`, `_type`, `_synced`, `_deleted`, which are setters a payload key would otherwise reach.
- **A payload key never shadows a method or getter**: a key resolving to a getter-only accessor or a function anywhere on the prototype chain up to `Object.prototype` (`update`, an author method, `toString`) is dropped on every write path. An own data property, or an accessor with a setter (relationships), stays assignable. At registration `assertSchemaNames` (dev) throws for a schema entry that is a reserved field or a prototype method, before relationships are installed.
- **`update()` drops reserved keys instead of throwing mid-patch.** Collision warnings are dev-only.

## Dates and render revisions

- **Declared `date()` fields** revive through `client-runtime/dates.js` ([[DECISION-D114-CALENDAR-DATE-FORMATTERS]]) at every JSON boundary (`_upsert` — so loads, upserts and fetches — save responses, storage restore). A bare `YYYY-MM-DD` becomes a `CalendarDate`, a `Date` subclass whose `toJSON` re-emits the local calendar date; a subclass (not a flag) survives spreads and keeps `instanceof Date`. Without it a date-only field would serialize as a UTC instant and users east of UTC would save the previous day.
- **Render revision** (D170): a number the Store writes in `_notify`, held in a private field and read under the `RENDER_REV` Symbol (D206). It is `undefined` until a store holds the record. The Symbol lives in `renderRev.js`, NOT model.js, because PuzzleView must never import model.js (D147's duck-typed record test); model.js imports it to declare the accessor. It is invisible to `toJSON`, `Object.keys`, merges and schema checks, and is not public API. A child given a record as a prop renders again when that record's own revision moves, that is, on a store mutation of it. A direct field assignment advances no revision and notifies nobody. A list row compares the values it shows by value, so a field read through a relation or a computed getter is compared like any other.
