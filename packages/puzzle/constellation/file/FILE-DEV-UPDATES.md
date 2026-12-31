---
name: page updates
status: built
path: compiler/internal/dev/updates.go
language: go
summary: Revisioned updates for open pages, and the injected client.
connections:
  - COMPONENT-DEV-SERVER
  - DECISION-D209-HOT-UPDATES
  - DECISION-D92-DEV-ERROR-OVERLAY
---

# updates.go

The record of what an open page has to do to match the source, `/__puzzle/updates?rev=N`,
and the injected client (`client.js`, embedded) ([[DECISION-D209-HOT-UPDATES]]).

- A page further behind than the record reaches gets a reload.
- `waitLanded` holds a static page request until the rebuild behind a hot update lands or
  fails. After a failure `since` answers a page at the landed revision with nothing, or it
  would reload into the same broken update.
- `errorPageRev` (0) marks the error shell, so it reloads as soon as a build lands.
- The client asks for missed updates when the document is parsed, when a stream opens, and
  after `clear`. Until the bundle has run it applies nothing.
