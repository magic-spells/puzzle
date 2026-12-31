---
name: type check in dev
status: built
path: compiler/internal/dev/types.go
language: go
summary: Runs puzzle check behind the dev loop.
connections:
  - COMPONENT-DEV-SERVER
  - DECISION-D165-PUZZLE-CHECK
---

# types.go

`typeChecker` runs `check.RunDev` after each save that built
([[DECISION-D165-PUZZLE-CHECK]]). Runs never overlap, since they share a workspace: a new
one cancels the last and waits for it to end.
