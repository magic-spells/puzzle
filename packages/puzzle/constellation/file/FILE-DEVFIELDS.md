---
name: typed text across dev updates
status: built
path: client-runtime/devfields.js
language: javascript
summary: Dev-only read and refill of unbound form controls.
connections:
  - COMPONENT-DEVSTATE
  - DECISION-D209-HOT-UPDATES
---

# devfields.js

Reads the form controls no template binding owns before a template swap or a dev reload,
and refills their counterparts after it ([[DECISION-D209-HOT-UPDATES]]). `viewManager.js`
reports a bound control through `noteBoundField` and a password field through
`noteFieldType`. A key whose count changed is left alone:
text in the wrong field is worse than none. Only DEV-gated code calls it, so production
drops it.
