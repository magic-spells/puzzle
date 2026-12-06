---
name: PuzzleModel runtime
status: verified
path: client-runtime/model.js
language: javascript
summary: Model base class, schema builders, validation, relationships, and safe assignment.
connections:
  - COMPONENT-PUZZLE-MODEL
  - FILE-RENDER-REV
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# model.js

`PuzzleModel` and the `Puzzle.*` field builders ([[COMPONENT-PUZZLE-MODEL]]).
Records are instances of the user's model class, so getters and methods work
wherever a record is read.

- Validation enforces at the local write boundary: `createRecord`/`update` throw
  `PuzzleValidationError`; `validate()` returns `{ valid, errors }`.
- Identity is normalized at every index/comparison boundary, never on a record's
  fields (D112).
- Date classification goes only through `dates.js` ([[FILE-DATES]]) at every JSON
  boundary.
- A record's hidden state (store, type name, synced and removed flags, render
  revision) is five private fields of `PuzzleModel`, read and written through
  accessors on its prototype ([[DECISION-D206-RECORD-HIDDEN-STATE]]).
- Its only imports are `dates.js` and `renderRev.js` ([[FILE-RENDER-REV]]); it
  must stay DOM-free so the store and prerender can load it under Node.
