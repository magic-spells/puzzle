---
name: PuzzleModel runtime
status: verified
path: client-runtime/model.js
language: javascript
summary: Model base class, schema builders, validation, relationships, and safe assignment.
connections:
  - COMPONENT-PUZZLE-MODEL
verified_at: '2026-11-29T03:12:29.786Z'
verified_sha: a19268bcccd98b30ae3facce7b1a27be3937df02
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
  boundary. Its only import is `dates.js`; it must stay DOM-free so the store and
  prerender can load it under Node.
