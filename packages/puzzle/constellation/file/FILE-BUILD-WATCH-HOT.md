---
name: hot updates in the watch builder
status: built
path: compiler/internal/build/watch_hot.go
language: go
summary: Which saves the open page can take without a reload.
connections:
  - FILE-BUILD-WATCH
  - COMPONENT-DEV-SERVER
  - DECISION-D209-HOT-UPDATES
---

# watch_hot.go

`HotUpdate` answers from the saved `.pzl` files alone, before the bundle
([[DECISION-D209-HOT-UPDATES]]); its cost does not grow with the app. It must run before a
`Rebuild` of the same batch, and declines after a failed one (`refused`), since the page may
not match the last bundle. `compareOutputs` answers for every other save from what the
finished bundle changed.

`watch_static_hot.go` is the same for `StaticWatchBuilder`: `HotUpdate` before the rebuild,
`Landed` after it.
