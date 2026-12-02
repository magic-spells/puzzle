---
name: >-
  D170 — Persistent list blocks and an incremental virtual DOM (keep the VDOM; rebuild a row only
  when a value it shows changed)
status: verified
connections:
  - DECISION-D17-RENDER-FUNCTIONS-VDOM
  - DECISION-D58-LIST-KEYING
  - DECISION-D62-HANDLER-CACHING
  - DECISION-D147-IMPLICIT-TWO-WAY-BINDING
  - DECISION-D161-AUTO-FETCHING-FINDS
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-CODEGEN
  - COMPONENT-PUZZLE-VIEW
  - COMPONENT-STORE
  - COMPONENT-PUZZLE-MODEL
  - FLOW-REACTIVITY
  - DOC-VIEW-LIFECYCLE
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# D170 — Persistent list blocks and an incremental virtual DOM

Keep the virtual DOM and make it incremental: a list row is built again only
when a value it shows has changed, static subtrees are built once, and records
carry a render revision. All the work is in the compiler and the runtime. There
is no `.pzl` syntax for it and no change to hybrid or static output. The todos
fixtures (`tests/fixtures/todos/*.compiled.js`) are the byte contract for what
the compiler emits. [[DECISION-D17-RENDER-FUNCTIONS-VDOM]] is the rendering
decision this qualifies; [[DECISION-D62-HANDLER-CACHING]] is the handler half.
[[DECISION-D204-ROW-PROOF]] is the safety net that checks the row rule, and
[[DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES]] is the leave-path rule that lets
a kept vnode be mounted again. [[DECISION-D166-SNIPPETS]] applies the same rule
to a snippet stamped at a slot marker.

## Context

A plain VDOM builds and diffs the whole tree on every update. A `{#for}` pays N
row builds and N row diffs per parent update, and a static-heavy template
builds thousands of vnodes for zero DOM writes. Selecting one row of a
1,000-row list is the case that matters: two rows change, and the other 998
should cost almost nothing.

## Decision

1. **An item-form `{#for}` is a persistent list block.** Each site compiles to
   `__l(this, owner, id, coll, (s) => …, __L<id>, inputs)` instead of `.map`,
   backed by `listRows` in `client-runtime/views/listBlock.js`. `listRows as __l`
   is imported **only by a file that lowers a site**, so a loop-free app does
   not bundle it, and `PuzzleView` must never import it. The block keeps one
   row state per key (key, item, index, the values it last read, the revisions
   of records it hands on, the last vnode subtree, handler slots, static caches
   and nested blocks) and returns the **same vnode subtree** for a row that did
   not change. The array is spliced where `.map()`'s was, so keyed patching,
   mixed keyed/unkeyed pairing, leaving rows and FLIP are untouched. A row's
   item and index are written on every pass, built or not, because cached
   handlers read them when they fire. The site meta const is
   `{ key, ctrl?, p? }`: the key function, `ctrl` when the body holds a
   controlled form value, and `p`, how many inputs are handed on.
2. **A row is built again when a value it shows has changed since it was last
   built, and at no other time.** The compiler writes the row's inputs
   function, the last argument of `__l`, which fills an array with every value
   the row shows or hands on: `(s, v) => (v[0] = s.item?.id === __d.selected,
   v[1] = s.item?.label)`. `changed()` runs it on every pass and compares each
   value with the one stored at the row's last pass:
   - a primitive, `null`, `undefined` or a function: changed when it differs
     (`Object.is`, so `NaN` equals `NaN`);
   - a `Date` the row shows: changed when its time differs;
   - any other object the row shows, a store record included: always changed,
     because it can change in place and nothing would see it;
   - a value the row **hands on** (a component prop value, a slot marker's
     argument, a two-way bind target): changed when it is another object, or
     when its `RENDER_REV` moved. This is how `propsEqual` compares a prop,
     applied one step earlier. Handed-on values come first in the array;
     `meta.p` counts them.
   A read that throws counts as changed and drops the stored values, so no
   later pass can match values from before the throw. A row with no vnode
   (new, or its last build threw) is built. A row with a null key is built on
   every pass, on a throwaway row state that is not kept, and the patcher
   pairs it by position ([[DECISION-D58-LIST-KEYING]]). So is each repeat of a
   key in one pass, while the first occurrence keeps the row state, and
   development warns once. Repeats keep their key, so the patcher's
   duplicate-key rule applies.
3. **What the compiler lists** (`codegen/rowinputs.go`). From each value
   position it takes the largest sub-expressions that contain no call, no
   arrow function and no object or array literal, whose names are all view
   data or loop variables of this row or a row around it, and that read at
   least one name. Where an expression does not qualify, its parts are looked
   at the same way. So a call is never run by the check, only its operands are
   listed (`{ money(row.price) }` lists `row.price`), and an operator
   expression stays whole (`row.id === selected` is one boolean, so a
   selection change rebuilds two rows, not all of them). A value under
   `{#if}`, `{#case}`, `&&`, `||`, `??` or `?:` is listed under the same guard,
   so the check reads only what the row would read; a guard that holds a call
   cannot be evaluated by the check, so the value under it is listed
   unguarded. The same text is listed once, as shown if it is both. The list
   is recorded where the row's render code is written: a value position
   (`valueInto`) and a bind target (`autoBindKV`). A handler adds nothing to
   the list: it is cached and reads its arguments when it fires, or the row
   is not described (item 4). A value cannot reach the render function
   without passing the lister. Module bindings the lister cannot read
   (imports and constants in a `<Component is>` selector) are taken as fixed.
4. **Rows the compiler does not describe** get no inputs function and are
   built on every pass. The reasons (`decline*` in `rowinputs.go`): the row
   holds another list (when an outer row is reused its inner list does not
   run); it declares a `<Snippet>`; it holds a handler that is not cached (one
   that reads view data, calls a function, closes over a range-loop variable,
   or picks its handler with `? :`), slot fallback content that reads view
   data, or an arrow passed to an app function (each runs later with the view
   data of the render that built it); it calls a clock function (`timeago`);
   it selects a `<Component>` from a reassignable module binding; it holds an
   island whose seed is not fixed (a remount needs a fresh seed). A snippet
   declared inside a loop that is not a list is not described either
   (`declineLoopVariable`). The rows of an inner list are described like any
   other, so in a rows-by-columns table every outer row is rebuilt and only
   the cells whose values changed are.
   Limit: a declined row of store records is built on every render of its
   view, where the record revision alone would have kept it. A child in it
   runs `data()` again only when that build hands it a new prop value (a
   handler closure that reads view data is new every build); with equal props
   it renders again only if it takes slot content.
5. **`patch()` short-circuits when old and new are the same object.**
   `reuse()` holds every duty of an identical vnode: a live component's `el`
   is refreshed from the instance (a child can replace its root) and a routed
   pin is marked placed; controlled form values are re-asserted
   (`reassertControls`); and it declines, sending the vnode down the ordinary
   path, for a component with no live instance or one marked `__walk`, and for
   any element while a `__walk` render is on (after a view failed, a failed
   takeover, or an errorView retry). `patchKeyedChildren` first tries
   **nothing moved**: same length, each new child the same object as the old
   one at its index or a rebuilt vnode with the same key and tag and no `el`,
   and no `flip` row. Then it patches index by index, back to front, and an
   identical child returns at `patch()`'s first test, `reuse()`. Any move,
   insert, removal or `flip` row takes the full keyed path. Slot expansion
   marks a vnode `noSlot` the first time it finds no marker below it, so a
   reused row or static subtree is not walked again.
6. **Controlled values in a row.** The block collects the controlled form
   vnodes below the row's root into `controls` when it builds the row
   ([[DECISION-D147-IMPLICIT-TWO-WAY-BINDING]]). `collectControls` stops at an
   `island`'s children and walks through `<Portal>` children and a
   component's slot content. `reassertControls` puts a vnode's own value back
   and then the values in its list: every vnode answers for itself, so a row
   that is itself a control is not in its own list. A slot-expansion clone
   carries the list (`carryLinks`), and the element patch and the component
   patch both end with `reassertControls`, because a row holding a slot
   marker reaches the patcher only as a clone, never as the same object. A
   kept snippet build collects its controls the same way.
7. **Static subtrees are built once** per instance (`this.__c[n]`) or per row
   or snippet state (`s.c[n]`): a maximal fully static subtree of 3 or more
   vnodes, or a fully static `island`'s children at any size. A handler the
   emitter caches, on the instance or on the row, counts as static, so a cell
   holding a row-cached handler is cached with the row. A dynamic island seed
   is never cached ([[DECISION-D44-DOM-ISLANDS]] re-seeds on remount). Never
   cached: inside a non-lowered loop body, a subtree holding a controlled
   `value`/`checked`, or the render root.
8. **Records carry a render revision**: the store notification sequence of
   the last mutation, under the `RENDER_REV` Symbol from
   `client-runtime/renderRev.js` (an import-free module shared by `store.js`
   and `views/`, which may not import each other). A record holds it in a
   private field ([[DECISION-D206-RECORD-HIDDEN-STATE]]); it is set to 0 at
   `_instantiate` and written in `Store._notify`. A child
   with a record prop compares against a **snapshot** (`__propRevs`, written as
   each refresh begins, before `data()` runs), never the old prop object, which
   after an in-place change is the same advanced record.
9. **Loop handlers are identity-stable**: a handler whose arguments read only
   site-owned bindings (a row's item or counter, a snippet's parameter) and
   `event` is cached on that state (`(s.h<n> ??= …)`) and reads the current
   item when it fires. A handler reading view data or calling a library
   function gets a fresh closure per render, and the row holding it is not
   described (item 4). One rule, `rowStable` in `codegen/listblock.go`, is
   asked by both the handler emitter and the static-subtree classifier.
10. **One flush, one `data()` run** for a child that both receives a record
    prop and queries it, in either delivery order. A refresh reads
    `Store._notifySeq` and the prop revisions before `data()` runs, and
    `#commit` stamps the sequence on `_settleMark`; whichever wake-up comes
    second is skipped: the parent's push by `propsEqual`, the child's own
    notification by [[DECISION-D161-AUTO-FETCHING-FINDS]]'s early return.

**A child component in a row renders again** when one of its props changed
(`propsEqual` in `patchComponent`, which re-runs its `data()`), when its own
state or store data changed, or, if it takes slot content, when its row was
rebuilt (`applyParentUpdate` re-renders it with the new slot content, without
`data()`). A child with no slot content and equal props is not rendered when
its row is rebuilt. So a field the child reads off a plain object that was
changed in place does not reach the child until the object is replaced, even
when the row shows that field too. Pass a new object, or pass the field
itself as a prop.

**A list drawn through a snippet** (a list component owns the `{#for}`, and
the caller supplies each row's content as `<Snippet row>`) follows the same
rule. The component's row hands the marker's arguments on, so it is kept while
they are the same objects, and the marker keeps the snippet's last build while
nothing the body shows or hands on changed ([[DECISION-D166-SNIPPETS]]). A row
component inside the snippet renders only when its own row changed.

**Functions are taken as pure.** A reused row or a kept snippet build does
not call its functions again, and the check never runs them. An app function
that reads the clock, a module variable or the store shows a stale value
there; compute such values in `data()`. `timeago` is the one clock function
the compiler knows (`clockFunctions`), and a row or snippet calling it is not
described.

**Non-lowered bodies.** A range `{#for}` body and an item loop that fell back to
`.map` lower nothing inside them and cache nothing (`mapDepth`): such a body is
emitted once and run per iteration, so a block or cache slot there would be
shared by every iteration. A loop inside a `<Snippet>` body keeps `.map` too:
the body's state is one build, which the receiving marker keeps or replaces
whole, and a body that loops over an array is never kept, because the
collection is a shown object. The snippet body itself is compiled like a
one-row list, with its own state that its handlers and static subtrees cache
on ([[DECISION-D166-SNIPPETS]]). An explicit `key=` is hoisted into the site
meta only if it reads nothing from `render()`; a key reading `__d` or `__f`
keeps `.map` for the site. The synthetic `ViewNode.keyOf(item)` key is always
hoisted.

**Row scope names are reserved by mangling**: rows use `s`, `s1`, …; an
authored binding with that spelling that stays bare in a lowered body becomes
`__pzl<name>`. `s` itself never moves; it is the fixture byte contract.

**Patcher invariants the caches need** (`viewManager.js`):

- A vnode present in both old and new unkeyed lists pairs with itself (a
  reused vnode can shift index behind a variable-length unkeyed run).
  `patchChildren` sees a reused vnode (`el != null`) away from its positional
  partner and hands the list to `patchKeyedChildren`.
- A reused vnode inside a fresh, shifted parent is reached by the incoming
  tree first; `keepOutgoing`/`outgoingOf` snapshot its links (`el`,
  component, instance, html nodes, portal range) so the old position releases
  or patches the copy it describes. The map lives for one outermost render.
- `patch()`'s replace arm unmounts before it mounts.
- A kept vnode is mounted again only after its earlier mount was torn down, or
  after the leaving tree that held it took copies
  ([[DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES]]).
- A failed child under a reused row, a kept snippet build or a static subtree
  is otherwise never revisited. A view that fails (`__showErrorView`, on its
  first mount or on an update) marks the view above it and every view above
  that with the one-shot `__walk` flag (`walkFrom`). A takeover-failed
  placeholder marks its owner the same way, and an errorView retry marks the
  owner it refreshes. The next render walks reused vnodes down to the dead
  child, and with no errorView in its place the patch mounts it again. The
  takeover-failed mark is cleared where the placeholder is parked, because a
  kept row hands the same vnode back.
- `mountComponent` ignores a destroyed pinned instance, a takeover pin is
  adopted once, and `unmount` nulls `component`/`instance`, so a reused vnode
  can unmount and mount again.

## Work gates

- `tests/list-gates.test.js` asserts rows built at 1,000 rows: select one row
  with the selection in view state, 2; update one plain row, 1; swap two, 0;
  an unrelated state change, 0; a row reading a relation or a getter on an
  unrelated render, 0; a row whose handler is not cached, 1,000; one cell of a
  rows-by-columns table, 1 inner row.
- The same file counts row components rendered in a list drawn through a
  snippet. At 1,000 rows: select one, 2; update one, 1; swap two, 0; an
  unrelated state change, 0. On the virtual-list piece (28 rows shown,
  compiled from `../puzzle-pieces`): 2, 1, 2, 0 (its row component is handed
  the index). A snippet declared in a keyed row, on an unrelated render: 0. A
  row that holds a slot marker, on an unrelated render: 0 rows built.
- `npm run bench`, asserted exactly: `keyed-list/update-one/1000`
  klRowsTouched 1, childDataRuns 1; `update-all` 1000 / 1000; `reorder` 0 / 0;
  `route-churn` navigate-burst rcAncestorRenders 1,200, params-burst 600;
  `listener-churn/count-listeners/10000/churn` 0 add/removeEventListener;
  `islands/shell-renders/20000` islandViolations 0,
  islandChildVnodesPerRender 20,000; `deep-nest` nodeDataRuns 1 of 1,536.

No byte gate; `npm run measure:size` reports bundle size. A loop-free app pays
for `__c`, `__propRevs`/`propsEqual`, `RENDER_REV`, `reuse()` and the
nothing-moved branch, `reassertControls`, `noSlot` and the leave-path copies,
not for `listBlock.js`. A loop-free app that uses a snippet also pays for
`stamp`, `changed` and `collectControls`.

## Alternatives rejected

- **Reuse a row while its item and the view state it reads are unchanged.**
  The rejected rule: a record row is reused while its identity and revision
  hold, a plain-object row is always rebuilt, and a per-render root dirty
  mask over the view-state keys the body reads (`Class.__roots`, capped at
  31) rebuilds every row of a site when one of them changes. Relations,
  getters and deep paths make a site "conservative" and never cached. It lost
  on measurement: selecting one row of 1,000 plain rows rebuilt and diffed all
  1,000 (9.3 ms against Vue's 2.1 at 4x CPU slowdown), and 57% of that went to
  comparing the 998 rows that did not change. The mask is also a per-render
  difference, so a site that skips a render needs a "missed a render" guard
  and a render counter on every view. Comparing each shown value needs
  neither.
- **Row blocks: a row with no virtual DOM, cloned from a template.** Of 228
  real list bodies the long data lists are a single row component or hold a
  slot, so they have no element skeleton to clone. In real bundles a block row
  is 34 to 90 bytes gzip larger than its vnode form, the runtime adds 0.35 to
  0.55 KB, and nothing can be deleted in return. Once unchanged rows are
  skipped it adds nothing to select or swap; its only gain is creating plain
  rows. A block can still be added later without changing what the compiler
  lists.
- **Compiled direct-DOM output (Svelte 5 / Solid).** Measured 25 to 27%
  larger gzipped on real templates, and it meant rewriting router
  composition, takeover, prerender and DevTools.
- **Signals, proxies or per-row store subscriptions.** Against the
  plain-class model, and they push reactivity onto authors. The parent's
  `data()` can sort or filter on any field, so skipping it safely needs read
  tracking, which is signals by another name.
- **Run app functions inside the check and compare their results.** Every
  function would run for every row on every update, changed or not.
- **Never cache a row that calls an app function.** A hidden cliff: adding
  `plural()` to a long list would silently bring back a full rebuild.
- **A list-to-patcher "dirty positions" protocol.** It helps only a loop that
  is its parent's only child, and an early return would skip control
  re-assertion and the error-view walk. The nothing-moved branch reads the two
  children arrays the patcher already has and works with siblings.
- **A second skip for identical rows on a reorder.** Dropped so that one
  function, `reuse()`, holds every duty of an identical vnode.
- **A compiler stamp for "this template has no slot marker".** In a view with
  one marker outside the list it saves nothing; `noSlot` on the vnode saves
  44 of 46 calls per unchanged row and changes no compiled output.
- **An author-written memo attribute (`v-memo`).** Leaks the optimisation into
  app code; the compiler can derive it.
- **Observing direct field assignment** (schema accessors). Changes record
  shape (`toJSON`, `Object.keys`, hydration).
- **Full-depth pre-scan or pass-stamp release for shifted nested vnodes.**
  O(tree) per level, or cannot tell a vnode's own old element from an adopted
  one.

## Consequences

- Contracts ([[DOC-SPEC-TEMPLATE]] §28/§31/§64, [[DOC-SPEC-ANATOMY]] §4): a row
  shows a changed field on the parent's next render however the field
  changed, a direct field assignment included. A record handed to a child
  refreshes that child on the record's own store mutations only; related
  records must be queried by the child.
- **Library functions must be pure** (above).
- **Creating rows** costs what a `.map` did plus one inputs call per row. A row
  that shows an object or array whole, or passes one to a function, is rebuilt
  on every pass. A row whose item is a fresh object on every `data()` run and
  is handed to a component is rebuilt, correctly: compute
  `selected={ row.id === selected }` in the template rather than baking it into
  fresh row objects.
- Reserved names: `__lists`, `__c`, `__walk`, `__propRevs` on instances are
  unenforced reservations (SPEC §4). The module-scope `__L<n>` metas, the
  `__P<n>` snippet parameter lists and the `__l` import are enforced by
  `scriptcollide.go`, only in files that emit them. `__pzl<name>` is the
  mangling space.
- Tests: `list-block`, `list-changed` (the `changed()` table), `list-gates`,
  `list-rows-contract`, `list-cache-invalidation`, `list-control-replay`,
  `patch-identity`, `slot-expansion-skip`, `component-prop-bailout`,
  `static-cache-shift`, `patch-replace-ordering`,
  `failed-child-under-cached-vnode` (vitest); `rowinputs_test.go`,
  `listblock_test.go`, `static_cache_test.go` (Go). Dev counters in
  [[FILE-DEVPERF]] report rows cached and built per pass and static sites
  allocated.
- **Possible follow-up, not built:** a dynamic island seed as a thunk
  evaluated at mount only (one closure instead of N vnodes, correct on
  remount), which would let a row with a dynamic seed be described.
