---
name: Render-function codegen
status: verified
connections:
  - COMPONENT-TEMPLATE-PARSER
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-ESBUILD-PLUGIN
  - COMPONENT-FORMATTERS
  - FILE-CODEGEN
  - FILE-CODEGEN-EXPRESSIONS
  - DECISION-D176-EXPRESSION-LANGUAGE
  - DECISION-D173-CORE-SEMANTICS
  - DECISION-D174-FUNCTION-LIBRARY
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D62-HANDLER-CACHING
  - DECISION-D133-RESERVED-SCRIPT-BINDINGS
  - DECISION-D180-COMPONENT-SLOT
  - DECISION-D197-SHARE
  - DECISION-D199-UPGRADE-PASS
  - DECISION-D209-HOT-UPDATES
  - FILE-CODEGEN-HOT
verified_at: '2026-12-02T01:36:09.048Z'
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# Render-function codegen

`compiler/internal/codegen` turns the parser AST into one ES module: the user's script bytes
(never rewritten), a compiler import line, and `ClassName.prototype.render = function () { … }`
(plus `renderSkeleton`). Mode comes from the app-relative path: views/layouts keep the
`<puzzle-view>` root with its attributes; inline components need exactly one render root and
emit no wrapper. A script-less file gets an empty synthesized class; the base `data()` returns
the props ([[DECISION-D173-CORE-SEMANTICS]] V15). A dev SPA build also ends each module with a
registration that lets `puzzle dev` swap its template ([[FILE-CODEGEN-HOT]]).

## The script stream (`scriptcollide.go`, `classname.go`, `sharekey.go`)

These three files have no FILE card; this section is their contract. The `<script>` body is
tokenized ONCE (`tokenizeJS`) and feeds class-name extraction, the import-collision warning
and the reserved-binding check. Tokens carry a `comment` bit and remember line terminators in
preceding whitespace/comments for selector ASI. A comment is whitespace to the class-keyword
adjacency rule (`export default /* x */ class Foo {}` is a declaration); a string or regex
breaks it. Class extraction requires a real named `export default class … extends …`
([[DECISION-D24-CLASS-NAME-EXTRACTION]]).

- **Reserved module-scope bindings** ([[DECISION-D133-RESERVED-SCRIPT-BINDINGS]]) are exactly
  what this file's import line binds plus what it declares: `ViewNode`, `SLOT_TAG`,
  `SNIPPET_TAG`, `PORTAL_TAG`, `__s`, `__l`, `__e`, `__r`, `__u`, `__dc`, the hoisted
  `__L<n>` list-block metas, the `__P<n>` snippet parameter arrays and the `__svg_N`
  shared-asset locals — each only in a file that
  emits it. A clash is a positioned error naming the emission (`reservedBindingEmission`); the
  scan is conservative and never parses the script, so a miss falls through to esbuild's
  duplicate-binding error. Function-scope scratch names (`__d`, `__f`, `__ev`, `__i`, …) are
  not reserved — they only shadow.
- Declaration scans treat comments as whitespace before class/function names and around a
  generator's `*`; those names stay module bindings for `<Component is>` and keep their
  authored offsets for diagnostics.
- **Names are Unicode JS identifiers** ([[DECISION-D176-EXPRESSION-LANGUAGE]] rule 8,
  `jsident.IsIDStart`/`IsIDContinue`). `parser.LexSkip` (script only; template expressions
  never pass through a text scanner) reads only ASCII, so `identRunEnd`/`startsNonASCIIIdent`
  carry a run through non-ASCII runes.
- **`share()` and the one-object `data()`** ([[DECISION-D197-SHARE]], `sharekey.go`). A
  script that declares a `share` member (a method or a class field, not a property access)
  gets `Name.__share = '<camelCaseName>';` after its class, because a production build
  minifies class names and the runtime keys `shared` by that name; a script without one gets
  no stamp. `shareKey` must stay the same rule as the runtime's in `PuzzleView.js`. Two
  out-of-band warnings, never errors: a `data()` or `share()` method declared in a class body
  (any class in the script, so a local base class counts) still written positionally (a
  top-level comma in its parameter list, or a lone `params` / `_params`), and a component
  named `Params`, `Props` or `Shared`. A call named `data` or `share`, or an object's method
  of that name, is not a declaration; `puzzle check` reads the same rule
  (`PositionalDataDecls`).
- A script-less file's class comes from its filename (`classNameFromFilename`: bad runes →
  `_`, `_` prefix when the first rune can't start an identifier or is reserved).
- **A class name the scan can't read to its end is a positioned error** (`nameCut`): a `\u`
  escape or a non-space non-ASCII byte right after it (e.g. a rune newer than Go's Unicode
  tables) would bind the render tail to a cut name. `puzzle check` takes the name from
  `Result.ClassName`, never from the emitted JS.

## Expressions (`lower.go`)

The parser attaches a tree (`puzzle-lang/expr`) to every expression position and codegen
lowers the tree; nothing reads source strings except `startsWithObjectLiteral`. The lowering
table in `lower.go`'s header comment is the contract; the language rules are D176 and
[[DOC-LANGUAGE-CORE]].

- **scopeMap** maps an in-scope binding to its JS: `""` = bare (range var, a binding of a
  non-lowered loop), otherwise a rewrite (row `todo` → `s.item`, counter → `s.i`, snippet
  param `user` → `s.a.user`, mangled `__pzl<name>`). Arrow
  params shadow bindings, which shadow a handler's `event`; every other name is
  `__d.<name>` — including `event` outside a handler.
- **`exprFacts`** is what one lowering reports: `dataRead` (it read view data), `locals`
  (the template bindings it read), `libRead` (it called a library function) and `inputs`
  (its value positions, for the row lister, [[FILE-CODEGEN-ROWINPUTS]]).
- **A `<script>` import read as data warns** (out of band; the read still compiles to
  `__d.<name>`, undefined at render): `ident`'s data arm calls `noteImport`, which warns once
  per name at the first read's own position — the same hook shape as `noteEvent`.
- **Selector scope ([[DECISION-D180-COMPONENT-SLOT]]):** only `<Component>` `is` sees module
  imports and simple declared identifiers, below loop/snippet/arrow bindings and above data.
  The token scan includes later `const`/`let`/`var` declarators (an uninitialized final name
  ended by a line break or EOF through ASI) but not destructuring patterns. A selector read of
  a module `let`/`var` declines the innermost row (`declineSelector`); imports and `const`
  keep the row described, so in-place edits to a const map's entries are not seen by a
  reused row.
- **`event` read both as data and as the DOM event in one template is an error**
  (`checkEventUses`, after render + skeleton emission). A loop/snippet/arrow binding named
  `event` counts as neither; the DOM param is renamed `__ev` when a binding owns `event`.
- **Guards** (D173 V4): every member, index and method step is written optional, handler
  arguments included — except a handler's free `event` chain, written as authored.
  `Object.keys/values/entries` get `(<arg> ?? {})` (`objectGlobalArgs`, render only).
- **Calls**: a bare call is the library, `__f.get("name")(…)`
  ([[DECISION-D43-FUNCTION-MISSING-GUARD]]; `const __f = this.ctx.formatters` only when used); methods and allowed
  globals are verbatim. Parentheses come from precedence, never source spacing. An expression
  position that STARTS with an object literal is an error (ambiguous with interpolation
  braces).
- **Handlers** (`lowerer.handler`): `h` → `(event) => this.events.h(event)`; `h(a, b)` → the
  view's handler, never the library (D176 rule 4); a conditional of those or `null`; or
  `null`. `HandlerForms` is the ONE definition of an @event value's own calls, shared by the
  lowering, `checkHandler` and `plugin.handlerOwnCalls` — a second copy would let the usage
  scan count a view handler as a library call.
- **Check target** (`WriteCheckValue`/`WriteCheckEvent`; `ExprWriter` maps every token back to
  its `.pzl` offset): no added guards or `?? {}`; standard call → `__puzzle_fn.name(…)`; app
  call → `__puzzle_app_fn("name")(…)` (a call, not an index signature, so it passes
  `noUncheckedIndexedAccess`); arrow-taking method receivers via `__puzzle_check_list(…)`;
  an `Object.keys`/`values`/`entries` argument through `__puzzle_check_list(…)` (the render
  target's `?? {}` position); bare handler → `this.events.name`.

**Lists that must move together:** `codegen.LibraryFunctionNames` (21 names: the runtime's 19
built-ins + `link` + `t`), `check.libraryFunctionSignatures`
(`TestLibrarySignaturesMatchCodegen`) and `LibraryFunctions` in `types/index.d.ts`; the
runtime mirrors them in `STANDARD_FORMATTERS` + `PUZZLEKIT_FORMATTERS` ([[COMPONENT-FORMATTERS]]).
`clockFunctions` (`timeago`) is the only clock-reading built-in.

## Checks before emission (`markup.go`, `presets.go`, `a11y.go`)


`checkTemplateExprs` walks template + skeleton first so emitters can trust every tree:

- **Markup placement** ([[DECISION-D174-FUNCTION-LIBRARY]]): `raw`/`newline_to_br` only as
  the outermost call of a text interpolation with one argument; an error anywhere else,
  inside a raw-text element (`<script>`, `<style>`, `<textarea>`, `<title>`, …) and in foreign
  content (`<svg>`/`<math>` down to `<foreignObject>`). Context carries through component
  children and snippet bodies; only `<Portal>` resets it. Lowered by `emitMarkup` to
  `new ViewNode('#html', { value, br? })`; the name never reaches `__f`.
- **Literal presets** (`checkLiteralArgs`): an unknown literal preset for
  `date`/`time`/`datetime`, or an impossible literal `in_timezone` zone, is a **warning** (an
  app may register its own function under those names).
- **`this`**: safety net behind the parser; `thisMsg` must stay word-for-word equal to
  puzzle-lang's `expr.msgThis`.
- **Handler/library collision** (`checkHandler`): non-fatal warning.
- **Router outlet** ([[DECISION-D199-UPGRADE-PASS]], `outletwarn.go`): an `<Outlet/>` in a
  component warns, since the router never fills one there (spell it `<Children/>`). A file
  named `Outlet.pzl` is a positioned error: `Outlet` is a reserved tag.
- **a11y** ([[DECISION-D82-A11Y-WARNINGS]]): five conservative warnings on the pre-`{#svg}`
  AST; output unchanged.

## Emission

**The import line is built per file from what it uses** — the tree-shaking contract:
`ViewNode` always; then, only when emitted and in this order, `SLOT_TAG`, `SNIPPET_TAG`,
`PORTAL_TAG`, `displayValue as __s`, `listRows as __l`, `loopItems as __e`,
`loopRange as __r`, `urlValue as __u`, `dynamicComponent as __dc`. So inside
`client-runtime/`, apart from the package root's re-export of `listRows`, `loopItems` and
`loopRange`, only `viewManager.js` imports `views/listBlock.js`, and only `stamp`, whose one
call sits behind the snippet gate ([[FILE-LIST-BLOCK]]).

- **Display coercion**: interpolations route through the runtime's `displayValue` as `__s(…)`
  ([[DECISION-D127-DISPLAY-COERCION-OWNER]]); text nodes give structural injection safety.
- **Dynamic URL attributes** (`url.go`, [[DECISION-D186-DYNAMIC-URL-SAFETY]]): `attrKV` passes
  each brace-only or mixed DOM attribute through `urlAttr`, which wraps a URL attribute's
  value as `__u(value, mode)` — mode bits from tag and attribute (1 = image position,
  2 = candidate list). A mixed value whose literal head fixes the scheme (`schemeFixed`:
  `/users/{ id }`, `mailto:{ x }`) is left bare; static values, component props and marker
  args never reach it.
- Markers emit `ViewNode(SLOT_TAG)` with `name`, per-render `args` and a lazy
  `fallback: () => […]` thunk ([[DECISION-D141-MARKER-FALLBACK-BODIES]]) that a filled marker
  never runs. A marker with `args` also names its cell, `st: (s.c[n] ??= {})` on the row
  around it or `st: (this.__c[n] ??= {})` on the view, from the static-cache counter and
  only where `cachingAllowed()` holds; the snippet that fills it keeps its last build there.
  The arguments are compiled as component props (`attrKVs(…, true)`), so the row around the
  marker hands them on. `<Snippet>` emits `SNIPPET_TAG` with `fits`, `params: __P<n>` (the
  parameter names, hoisted to module scope), `o`/`p`/`ctrl`/`in` when described, and
  `fn: (s) => […]`, whose body reads each parameter as `s.a.<name>` and keeps caller scope
  ([[DECISION-D166-SNIPPETS]]). `o` is the owner the body's cached handlers are bound to:
  the state of the row the snippet is declared in (`rowScope()`), else `this`. `ctrl` is
  `forBodyHasControl(body)`, as for a list meta. `<Portal>` emits one `PORTAL_TAG`; a Portal
  as a component's ROOT is an error.
- **`<Component>`** (`component.go`, [[FILE-CODEGEN-COMPONENT]]): emits `__dc(…)`; children are
  normal default-slot content; other attrs (including `name` and `from`) are data-scoped
  props/events plus source-ordered `SpreadAttr` emission. Non-component literal `is`, an
  authored `flip`, and a user `Component` file/tag binding get positioned errors.
  `puzzle check` reads a selector's data and module names like any template data, untyped;
  a typed sub-expression inside it is still checked ([[DECISION-D165-PUZZLE-CHECK]]).
- **Loop domain is guarded** (D173 V12): `__e(coll).map(…)` / `__r(from, to).map(…)`, so a
  missing collection loops zero times. Integer-literal ranges fold: an array literal up to 16
  items, `Array.from` beyond, `[]` when end < start — no `loopRange` import.
- **Whitespace** ([[DECISION-D168-TEXT-RUN-WHITESPACE]]): `processChildren` classifies one
  children list; each coalesced run knows whether each edge borders a sibling node or the
  parent edge, and `buildTextRun` restores one space at every stripped edge except a parent
  edge. Only ASCII space, tab, CR and LF are whitespace; a non-ASCII space (U+00A0, …) is
  content. `<pre>`/`<textarea>` bodies are verbatim under the `preserveWS` counter. **Every
  walker that descends into children and calls `processChildren` must raise it for those
  tags** — today `emitElement` and `staticSubtree` — or the static-cache look-ahead counts
  different text vnodes than emission. `preservedBody` drops the one newline after the start
  tag; `forBodyRoot` zeroes the counter for the loop body's own list. A `#html` markup vnode
  is a non-text sibling for D168 and dynamic to the static cache.
- Synthetic loop keys use a compiler-only binding no authored identifier can spell. Generated
  `__i`, the row-key sentinel and `ViewNode` never become template bindings; same-named data
  fields keep data scope. Attribute object literals emit `__proto__` as a computed key, so
  every attribute is an own property.

## List blocks (`listblock.go`)

Item-form loops lower to persistent list blocks ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]],
[[FILE-CODEGEN-LISTBLOCK]]): `__l(this, owner, id, coll, (s) => …, __L<id>, inputs)` in
place, with the site's fixed facts in a module-scope `const __L<id> = { key, ctrl?, p? }`
(non-default fields only). `inputs` is the row's inputs function, `(s, v) => (v[0] = …, …)`,
written by [[FILE-CODEGEN-ROWINPUTS]]; a row the compiler does not describe has no inputs
argument and is built on every pass. The key function is hoisted; a key that reads view data
or a library call can't live at module scope, so that site keeps `.map`. The row root gets
`key: s.k` after prop spreads, so the resolved row key wins over any spread key; nested loops
take the enclosing row as owner and name scopes `s1`, `s2`, ….

- **A row is not described** when it holds another list, declares a snippet, holds a handler
  that is not cached (it reads view data, calls a function, closes over a range-loop
  variable, or picks its handler with `? :`), holds slot fallback content that reads view
  data, passes an arrow to an app function, calls a clock function, selects a `<Component>`
  from a mutable module binding, or holds an island whose content is not fixed. The
  `decline*` constants hold the reasons; the first one stands. A row that only holds a slot
  marker is described: the marker's arguments are handed-on inputs.
- **A `<Snippet>` is a site too**, on the same `c.loops` stack: its body is compiled like a
  one-row list, with handlers and static subtrees cached on its state and an `in` function
  beside `fn` (`emitSnippet`). The runtime's `stamp()` runs `in` to decide whether the
  marker keeps its last build ([[DECISION-D166-SNIPPETS]]). The same decline reasons apply
  to the body; a snippet inside a non-lowered loop is declined too
  (`declineLoopVariable`). A declined snippet emits no `o`, `p`, `ctrl` or `in`.
- **Not lowered, nor anything nested inside:** range bodies, `.map` fallbacks and loops in a
  snippet body — tracked as `mapDepth`. A non-lowered body is emitted once and evaluated per
  iteration, so a block or cache slot inside it would be shared by every iteration.
- An authored binding spelled like a row scope (`s`, `s1`, …) that would stay bare inside a
  lowered body is mangled to `__pzl<name>`. `s` itself never moves — it is the byte contract
  in the todos fixtures.

## Static subtrees and handler caching (`staticcache.go`)

Maximal static subtrees of ≥3 vnodes emit `(this.__c[n] ??= new ViewNode(…))`, or `s.c[n]`
on a row's or a snippet build's state. An `@event` counts as static when the handler emitter
caches it, on the instance or on the state, so a cell holding a row-cached handler is cached
with its row. A STATIC `island` children array is cached at any size
([[DECISION-D44-DOM-ISLANDS]] never patches it); a dynamic seed is not, since D44 re-seeds on
remount, and it declines its row (`declineIsland`). Excluded: nested subtrees of a cached one,
`mapDepth` bodies, subtrees holding controlled `value`/`checked`, and the render root. The
`??=` prefix counts toward `startCol` in the `emitAttrs` width decision.

Handler caching ([[DECISION-D62-HANDLER-CACHING]]): arguments are lowered into a scratch
`exprFacts`; `cacheable` = no template binding, no view data, no library call → `this.__h`;
`rowCacheable` = template bindings only, and `rowStable(ev, scope)` (`listblock.go`) returns
the state to cache on when every binding is `owned` by a site (a row's item or counter, a
snippet's parameter) → `(s.h<n> ??= …)`, reading the state's current values at fire time. The
emitter (`attrKV`) and the static-subtree classifier (`staticElementAttrs`) both ask
`rowStable`, so the two cannot disagree about a cell. A range-var capture stays fresh; a
handler-valued conditional is never cached; a row holding an uncached handler is declined
(`declineHandler`). Modifiers stay in the attribute name for the ViewManager.

## Two-way binding, conditional arity, inline SVG, scoped CSS

- **Binding** ([[DECISION-D147-IMPLICIT-TWO-WAY-BINDING]], `binding.go`): `classifyBindExpr`
  accepts an `Identifier` or a non-computed, non-optional `Member` on one (a bare loop
  variable never; a loop-var-rooted path yes); `detectAutoBind` applies the element
  conditions. Emitted as `'@<event>:bind': this.__bind(target, field, spec)`; it consumes no
  `__h` index. A member-path target is `root ?? 0` — `null` is
  reserved for the bare-local form. Attr names match case-sensitively (`VALUE=` stays
  one-way).
- **Conditional arity**: `if`/`unless`/`case` branches are padded with `ViewNode('#')` to the
  max static count only when every branch is stable; an item loop, a range body with an
  explicit `key`, or a slot marker makes the whole conditional unpadded. A stable conditional
  whose padded branches are each exactly one vnode emits that vnode (`cond ? a : b`), not a
  list. A children list that is exactly one list-valued child (a loop, or a conditional that
  emits lists) is that child's expression, not an array spreading it.
- **Inline SVG** ([[DECISION-D46-INLINE-SVG]]): reads one asset, validates a literal root,
  emits an island vnode, and registers the file as a watch input. Root attrs are literals:
  reserved names (`ref`, `island`, `key`, `flip`) dropped, `@@name` escapes decoded. Scans are
  memoized in the build-scoped `SVGCache` (shared with the plugin's shared-asset loader); the
  scan runs even in dedup mode (validity is defined by it) and hands out a COPY of the attr
  slice, since `forBody` rewrites `key`.
- **Scoped CSS**: `ScopedCSS(filename, styles)` owns the
  [[DECISION-D59-SCOPED-STYLES]] `@scope ([data-<id>])` wrapper next to `ScopeID`; the esbuild
  plugin and the playground WASM compiler both call it, so they cannot drift.

## Tests

Golden tests byte-compare fixtures and the canonical todos output (the byte contract the
emitter matches) and `node --check` the emitted JS. Focused `*_test.go` suites sit beside each
file; the check emitter's tests live in `compiler/internal/check`.
