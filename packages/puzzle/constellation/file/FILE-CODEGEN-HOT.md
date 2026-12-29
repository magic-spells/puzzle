---
name: hot template patches
status: built
path: compiler/internal/codegen/hot.go
language: go
summary: Render members as a patch, and the registration a dev module ends with.
connections:
  - COMPONENT-CODEGEN
  - DECISION-D209-HOT-UPDATES
  - FILE-HOT
---

# hot.go

Builds `Result.Hot` when `Options.Hot` is set ([[DECISION-D209-HOT-UPDATES]]): the render
members with every module-scope name read through a getter, the names they need, and a hash
of everything a render swap cannot change. A template whose component selector reads a
mutable binding gets no patch.
