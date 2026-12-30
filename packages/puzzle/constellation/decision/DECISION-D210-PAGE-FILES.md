---
name: D210 — build.pageFiles merges lazy pages into a few files
status: built
connections:
  - DECISION-D160-SPA-CODE-SPLITTING
  - DECISION-D163-LAZY-ROUTE-VIEWS
  - DECISION-D181-HASHED-OUTPUT-NAMES-AND-MODULEPRELOAD
  - FILE-BUILD
  - FILE-BUILD-SHELL
  - FILE-CONFIG
  - DOC-SPEC-BUILD
  - TEST-BUILD-AND-DEV-PIPELINE
code_refs:
  - compiler/internal/build/page_files.go
---

# D210 — build.pageFiles merges lazy pages into a few files

## Context

With `build.splitting`, esbuild writes one file per `import()` and one per distinct
set of files that share code. Sites (32 lazy pages) got 125 JavaScript files, 38 of
them at startup and 59 on one page load. Cory asked for four or five. esbuild has no
minimum chunk size and no manual grouping.

## Decision

`"build": { "splitting": true, "pageFiles": 3 }`, opt-in, production only. After the
splitting pass, a second esbuild pass runs in memory over the finished chunks and
regroups them; it never reads the app's source again. Each lazy target becomes a named
export of a generated group module, and its `import()` becomes
`import(group).then(e => e.Name)`.

- **Every group imports all startup chunks, and every chunk two groups need.** esbuild
  splits by which files reach a module, so each of those two sets becomes one chunk.
- **The entry is not imported by the groups.** A page file that waited for the entry
  would deadlock an `app.js` with a top-level `await` on the first navigation.
- **A page is a `.pzl` file imported by a script** (where `lazy()` is written). Merging
  joins the pair that makes the smallest file until the count is reached.
- **Other imports under 50,000 minified bytes share one file**; larger ones, such as an
  editor, keep their own.
- **Exports are named after the source file** (`Theme`), so a post-build script can still
  find which file holds a page.

## Alternatives

- A minimum chunk size of 20 KB: 31 files on Sites.
- Splitting off: one file, but about 50% slower on simulated 4G.
- Folding small imports into startup code: grew Sites' startup code from 114 to 147 KB gzip.

## Consequences

Sites goes from 125 files to 11, and from 59 requests to 5 on its Theme page. Over
simulated HTTP/2 that was no faster: about the same on a fast connection, 30–50 ms slower
on 4G, because a page brings its group along. On the live host (HTTP/3,
fetching existing Sites files of equal total size, 20 rounds), 52 files took a median
358 ms and 5 files 324 ms; 38 and 2 files took 318 and 311 ms. A merged page's code downloads with its group, so D163's rule that a
refused route never downloads its code does not hold here.
