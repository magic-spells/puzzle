---
name: hot template swaps
status: built
path: client-runtime/hot.js
language: javascript
summary: Dev-only runtime half of a template swap.
connections:
  - COMPONENT-DEVSTATE
  - DECISION-D209-HOT-UPDATES
---

# hot.js

The page's half of [[DECISION-D209-HOT-UPDATES]], published as `@magic-spells/puzzle/hot`
for compiled dev modules only.

- `hotModule()` files a class with the getters of its template's bindings. A lazy module
  that loads after its patch arrived takes the patch then.
- `applyHotModules()` applies all the patches or none, and answers false when the page has
  to reload. It re-renders live instances synchronously through `setState({})` and
  `flushUpdates()`.
- The wrapped render clears `__c`, `__h` and `__lists` once per view, because their slots
  are numbered by template position. A new per-view render cache must be added there.
- `KIT` lists every runtime name codegen may import. A new one must be added there too;
  `TestHotPatchForEveryGolden` fails otherwise.
