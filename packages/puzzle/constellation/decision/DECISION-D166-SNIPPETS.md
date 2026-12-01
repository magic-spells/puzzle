---
name: 'D166 — Snippets: a `<Snippet>` declares a parameterized body a component stamps with data'
status: verified
connections:
  - DECISION-D53-NAMED-SLOTS
  - DECISION-D71-SLOT-FORWARDING
  - DECISION-D134-CAPITALIZED-COMPOSITION-MARKERS
  - DECISION-D141-MARKER-FALLBACK-BODIES
  - DECISION-D89-FEATURE-USAGE-TREESHAKE
  - DECISION-D62-HANDLER-CACHING
  - DECISION-D44-DOM-ISLANDS
  - COMPONENT-TEMPLATE-PARSER
  - COMPONENT-CODEGEN
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-SSG
  - TEST-COMPOSITION-MARKERS
  - DOC-SPEC-TEMPLATE
  - DOC-RELEASE-SURFACE
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D204-ROW-PROOF
  - DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES
  - FILE-LIST-BLOCK
  - FILE-VIEW-MANAGER
verified_at: '2026-12-01T15:22:01.729Z'
verified_sha: fa965b930fec8d04260b6838e50ebeac63246959
---

# D166 — Snippets

Slots render the caller's markup once with no arguments; a snippet renders it repeatedly, with data.

```html
<!-- caller: parameters are bare attributes; fits routes to a named Slot -->
<UserList users={ users }>
  <Snippet user><img src={ user.avatar } /> <b>{ user.name }</b></Snippet>
</UserList>
<GroupedList groups={ groups }>
  <Snippet fits="heading" group>{ group.title }</Snippet>
  <Snippet fits="row" user group>…</Snippet>
</GroupedList>

<!-- component: markers hand values out per stamp; the body is the D141 fallback -->
{#for user in users}
  <li key={ user.id }><Children user={ user }>{ user.name }</Children></li>
{/for}
<Slot name="row" user={ user } group={ group }>fallback…</Slot>
```

## Context

A component that owns its loop — data table, virtual list, combobox, tree, multi-select — otherwise can't let the caller decide what one item looks like. The benefit lands mostly on pieces; app components usually loop on the page instead.

## Decision

**Grammar**
- `<Snippet>` is caller-side, paired-only (self-closing is an error), and legal only as a direct child of a component invocation (the `slot="x"` position rule, including rejection inside control flow).
- `fits="x"` (static, non-empty) routes to `<Slot name="x">`; omitted, it fills `<Children>`.
- Every other attribute is bare and declares a parameter: an identifier, unique, not `fits`. A valued attribute is a positioned error steering to the bare form.
- On `<Slot name>` and `<Children>`, any valued attribute other than `name` is a per-stamp argument; a bare one is an error steering to `<Snippet>`. Binding is **by name**, so the two files compile independently; declaring a subset is legal.
- Paired marker bodies stay D141 fallbacks, so adding a snippet point breaks no caller.
- Lowercase `<snippet>` carrying `fits` or a bare attribute steers to `<Snippet>`; an unmarked `<snippet>` and `<template>` stay ordinary HTML.

**Guardrails**
- A snippet body is a composition leaf: no `<Children>`, `<Outlet>`, `<Slot>` or `<Snippet>` at any depth, including a `<Snippet>` on a component invocation inside the body — positioned errors steering to extraction (move the inner invocation and its snippet into their own component). Component invocations and `<Portal>` are fine (a marker inside the portal is still rejected).
- `ref=` in a snippet body is an error (stamped N times).
- Marker-name uniqueness skips args-bearing markers (one `<Slot name="row" …>` in `{#for}` is the N-stamp case); args-bearing markers stay rejected inside `island` subtrees.
- One snippet per `fits` name per invocation (default included); a snippet and a `slot="x"` element can't share a name; a default snippet can't coexist with plain default content.
- A snippet body is a new caller-owned body: caller scope plus its parameters; D141's nested-fallback rule doesn't fire on it.

**Compiled form**
- A snippet compiles to `new ViewNode(SNIPPET_TAG, { fits, params: __P<n>, o?, p?, ctrl?, in?, fn: (s) => [ …vnodes… ] })` in the invocation's **children** array (`SNIPPET_TAG = '#snippet'`, `ViewNode.js`; `fits: ''` is default). The parameter names are a hoisted module-scope array (`__P<n>`, reserved by `scriptcollide.go` in a file that emits one), and the body reads each parameter by name off its state (`s.a.user`), which is what makes by-name binding work.
- A snippet body is compiled like a one-row list ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]): its handlers and static subtrees cache on its state (`s.h<n>`, `s.c[n]`), and the same lister as a list row's writes `in` (the values the body shows or hands on) and `p` (how many are handed on). `ctrl` says the body holds a controlled form value. `o` is the snippet's owner: the state of the row it is declared in, or `this`. A body the compiler does not describe has none of `o`, `p`, `ctrl` and `in`.
- A marker that hands over arguments names a slot, `st: (s.c[n] ??= {})` on the row around it or `st: (this.__c[n] ??= {})` on the view, from the same counter as static subtrees. A marker with no arguments has none, and neither has one inside a range loop or a `.map` body (`cachingAllowed`), where one slot would serve every pass of the loop.
- A marker's arguments are **handed-on** inputs of the row around it, compared by identity and record revision as a component prop is. The stamp compares what the body shows of them itself, so a list drawn through a snippet keeps its rows like a plain list.
- Children, not props, because `fn` closes over caller `__d` and loop variables and can't be identity-cached like D62 handlers; as a prop it would break the shallow compare and re-run the child's `data()` every caller render. The children channel is rebuilt every render and rides the slot-only parent-update path.
- A `{#for}` inside the body keeps `.map`. A list row that declares a snippet is not described, so it is built on every pass; the snippet it builds is still described, and the receiving marker can keep its build.

**Keeping a stamp** (`stamp()` in `client-runtime/views/listBlock.js`, called by slot expansion for every marker a snippet fills)
- The marker's slot holds the compared values (`v`, `r`, `t`), the current arguments (`a`) and the last build (`s`). The slot is the row `changed()` compares, and its own block.
- One state is one build: `{ a, c, params, o }` and the nodes it made (`n`). The handlers and static subtrees the body caches belong to that build only.
- A build is made again only when a value the body shows or hands on changed (shown by value, handed-on by identity and revision, as for a row), on the first stamp, after the last build threw (the new state is in the slot before `fn` runs), or when another declaration (`params`) or another owner (`o`) takes the marker. A change of declaration or owner also clears the compared values.
- Otherwise the last build's nodes are returned. They are the same objects, so the patcher skips them and the components under them.
- A kept build gets the current arguments (`s.a`), so its cached handlers read the current stamp's arguments when they fire. A replaced build is never written to again: a child torn down with it, or one that calls back later, acts on the arguments it was built for.
- `in` and `fn` are always the current vnode's: they close over the caller's data of its last render.
- A snippet names its owner because its cached handlers are bound to the owner. A row with no key has a new state on every pass, so a snippet declared there is never kept, and its handler can never fire with another row's item.
- A kept build is not patched. With `ctrl`, each root of a new build gets its `controls` list (`collectControls`), and `reuse()` puts the control values back, as for a row.
- A marker with no slot, and a snippet with no `in` (not described, or a vnode written by hand), are stamped on a new state every time.
- The slot lives on the receiving row's state or view and dies with it.
- A kept build is one more vnode a leaving tree can hold ([[DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES]]). A build kept during a takeover's preload pass is the one the following render shows; that is safe because a takeover pin is adopted once.
- In proof mode a kept build is built a second time and compared ([[DECISION-D204-ROW-PROOF]]).

**Never kept** (built on every stamp; the output is still right): a marker with no arguments; a snippet the compiler does not describe (the D170 decline reasons, such as a handler that reads view data or a call to `timeago`, and a snippet declared inside a range or `.map` loop); a body with a `{#for}` over an array (the collection is a shown object, which always counts as changed); a snippet declared in a row with no key.

**Limits an app author can meet**, the same as for rows: an app function that is not pure keeps its old value in a kept build; a plain object changed in place and handed to a child does not refresh the child.

**Other mechanics**
- Partitioning puts snippets in a third bucket keyed by `fits`; an args-bearing marker with a matching snippet stamps it. N markers give N stamps, each with its own slot, patched through keyed reconciliation with no cloning.
- SSG and the static kernel share expansion. A `SNIPPET_TAG` vnode reaching the serializer or element mount throws the metadata-tag diagnostic (it came from a build the D89 scan couldn't see). A prepared takeover tree expands once, the recovery route included: `ViewManager.render()` expands every other tree before it routes to `renderFresh()`.
- Dev-only warnings, once per (component, position): a declared param the marker does not hand over; an args-bearing marker that got plain content; a snippet `fn` that returned a marker. No unused-snippet warning (a marker in a false `{#if}` or empty `{#for}` is indistinguishable from a mistake).
- Gated by `__PUZZLE_HAS_SNIPPETS__` (D89), which the usage scan turns on for a `<Snippet>` or a marker with arguments: an inline `typeof` probe at each site, never hoisted to a module const, so non-users pay nothing. The `stamp` call sits behind it, so an app with neither bundles none of `listBlock.js` through it.

**Forwarding.** A bare `<Children/>` inside a nested component invocation forwards the caller's snippets alongside default content (D71's rule), untouched and transitively; the inner component's partitioning consumes them. An args-bearing marker stamps locally and never forwards; a wrapper may do both. Runtime-only, behind the same probe.

## Alternatives rejected

- `<Template>` — names the category (everything in a `.pzl` is template). `Piece` — collides with `puzzle-pieces`.
- `let:user` / `v-slot="{ user }"` — parameters in attribute costume; Svelte itself deprecated `let:`.
- `{#snippet row(user)}…{/snippet}` — `{#…}` blocks are in-place control flow; composition is marker territory.
- `<Snippet row(user)>` — breaks "everything in a tag is an attribute".
- `data={ user, other }` — `={ }` means "pass in"; using it for received names lies about direction.
- `name=` for routing — reserves a plausible parameter name.
- A nested `<Snippet>` inside a snippet body — the runtime would cope, but three marker levels stop being readable; extraction is one obvious shape.
- Compile-time cross-file shape checking — the compiler is per-file; the dev warning covers it.
- Explicit forwarding syntax — a bare `<Children/>` already says it (D71).
- A new state and a new build on every stamp — every row component under a marker rendered on every render of the receiving component: 1,000 in a 1,000-row list on an unrelated state change, where a kept build renders none.
- The kept state on the marker vnode — a marker is a new vnode whenever its row is rebuilt.
- The compared values on the build's state, with one state shared by every build — the next build wrote into the state the replaced build's nodes still read, so a child torn down with the old build, or calling back later, acted on the new arguments. With the compare on the slot, nothing writes to a replaced build.
- Not caching a snippet handler that reads its declaring row (in place of `o`) — no runtime bytes, but it gives up the keep for every such snippet.
- Never keeping a snippet whose body holds a control (in place of `ctrl`) — a snippet row with a checkbox would be built on every stamp.
- A slot on every marker, arguments or not — about 30 bytes and one object per marker per instance, for a parameterless snippet no template in the repo declares.

## Consequences

Pieces can expose per-item rendering. `puzzle check` walks snippet bodies with `any` parameters (D165). Sites rejects `<Snippet>` and marker arguments today (D172).
