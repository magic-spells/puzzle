---
name: Dev performance instrumentation tests
status: verified
path: tests/devperf.test.js
language: javascript
summary: Vitest coverage for render/mutation profiling, loop stopping, and measureRenders
connections:
  - DECISION-D121-DEV-PERFORMANCE-PROFILING
  - DOC-TESTING
  - FILE-DEVPERF
  - FILE-TESTING-RENDER-PROFILE
  - TEST-DEV-RUNTIME-TOOLING
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
---

# devperf.test.js

Covers [[DECISION-D121-DEV-PERFORMANCE-PROFILING]]: actual render-entry counts, zero-mutation (wasted) renders, bounded `data()`/store feedback loops, and the immutable `measureRenders` report from `./testing`.
