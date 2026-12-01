---
name: D147 — implicit two-way form binding
status: verified
connections:
  - DECISION-D04-EVENT-HANDLER-CONVENTION
  - DECISION-D16-COMPOSITION-SLOTS-CALLBACKS
  - DECISION-D18-PER-NODE-LISTENERS
  - DECISION-D23-REFRESH-PATTERN
  - DECISION-D38-EVENT-MODIFIERS
  - DECISION-D44-DOM-ISLANDS
  - DECISION-D48-SCHEMA-VALIDATION
  - DECISION-D62-HANDLER-CACHING
  - DECISION-D85-FLIP-ATTRIBUTE
  - DECISION-D125-SAVE-RECONCILE-REVISION
  - DECISION-D133-RESERVED-SCRIPT-BINDINGS
  - DECISION-D145-ERROR-BOUNDARIES
  - DECISION-D146-TRANSACTIONAL-ANCESTOR-REFRESH
  - DECISION-D167-COMPONENT-FAMILIES
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - COMPONENT-CODEGEN
  - COMPONENT-PUZZLE-VIEW
  - FLOW-REACTIVITY
  - DOC-SPEC-TEMPLATE
  - COMPONENT-TEMPLATE-PARSER
  - DECISION-D172-ONE-LANGUAGE-TWO-DIALECTS
  - DECISION-D192-FORMS-MODULE
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
code_refs:
  - client-runtime/views/PuzzleView.js
  - client-runtime/views/viewManager.js
  - compiler/internal/codegen/binding.go
---

# D147 — implicit two-way form binding

## Context

`value={ draft }` reads state into a form control, but nothing writes the
user's edit back; a one-line mirror `@input` handler was the most repeated glue
in Puzzle apps. The grammar has no attribute namespaces
([[DECISION-D85-FLIP-ATTRIBUTE]]) and `.pzl` scripts are opaque to Go, so the
answer has to be decidable from the template alone.

## Decision

The compiler synthesizes the write-back handler — zero new syntax. A classifier
in `compiler/internal/codegen/binding.go` inspects the element; the runtime
supplies one memoized dispatcher, `PuzzleView.__bind`. `viewManager.js`'s
controlled props and caret-safe live-DOM compare (`syncControl`, which also
re-asserts a `<select>`'s value once its options are patched) carry the rest.

### Trigger — all must hold

1. Tag is a plain `<input>`, `<textarea>` or `<select>` — never a component
   (component `value` is a plain prop, [[DECISION-D16-COMPOSITION-SLOTS-CALLBACKS]]).
2. The `value`/`checked` attr name is spelled exactly (lowercase: the runtime's
   controlled-prop lookup is case-sensitive) and its expression is a plain
   path: `ident`, or an identifier followed by any number of plain `.name`
   steps (`draft`, `profile.hue`, `form.values.title`). Literals, calls,
   operators, `this`, and computed (`a[k]`) or optional (`a?.b`) steps
   anywhere in the chain never classify. A bare `{#for}` variable doesn't
   classify; a loop variable as the root of a member path (`todo.completed`,
   `row.meta.done`) does.
3. No author `@input` or `@change` (any modifiers) — the author owns the write.
   Other events (`@keydown:enter`, `@blur`) do not suppress.
4. No static `readonly` or `disabled`; no `<select multiple>`.
5. `type` absent or a static string the matrix covers; dynamic or valueless
   `type` never binds. `checked` binds only on static `type="checkbox"`.

Anything else compiles as a one-way binding, silently. Escapes are existing
syntax: write your own handler, use a non-path expression
(`value={ x ?? '' }`), or add static `readonly`.

### Matrix

| Control | Event | Write | Spec |
|---|---|---|---|
| `<input>` no type, or text/search/email/password/url/tel/color | `input` | string | `v` |
| `type="number"` | `change` | `'' → null`; `Number(v)`; NaN skips | `vn` |
| `type="range"` | `input` | `Number(v)`; NaN skips | `vn` |
| `type="checkbox"` (`checked=`) | `change` | boolean | `c` |
| date/time/month/week/datetime-local | `change` | string | `v` |
| `<textarea>` | `input` | string | `v` |
| `<select>` (single) | `change` | string | `v` |

Other input types (file, radio, submit, button, reset, image, hidden) never
bind. Number commits on `change`, so state only ever holds a finished number,
never a half-typed one (`-` and `1e` read as `''`). A re-render never respells a
field that already holds the bound number (`"1.20"` while state is `1.2`), as
React does. Date kinds yield `''` mid-entry. `''` writes `null` so a cleared
field isn't rewritten to `"0"`; `Number('-')` is NaN and would render `"NaN"`,
so it is skipped.

### Emission

A render-time call under a distinct listener key, riding the modifier channel:

```js
'@input:bind': this.__bind(null, 'draft', 'v')              // local state
'@change:bind': this.__bind(s.item ?? 0, 'completed', 'c')  // {#for} member (D170 row item)
'@change:bind': this.__bind(__d.profile ?? 0, 'hue', 'vn')  // data-root member
'@input:bind': this.__bind(__d.form?.values ?? 0, 'title', 'v')  // deeper path
```

The target is the path minus its last step and the key is that last step, so
`a.b.c` writes `c` on whatever `a.b` is at render time. Steps after the root
read with `?.`, so a missing link anywhere in the chain is as inert as a
missing root. It consumes no `__h` handler-site index ([[DECISION-D62-HANDLER-CACHING]]).
Inside a lowered `{#for}` the target is `s.item`, the row's current record at
write time, so a bind after a reorder writes the live record. The `?? 0`
coalesce keeps a missing root inert instead of falling into the local arm.

### Runtime

`__bind` memoizes on (target, key, spec) — Map for locals, WeakMap-of-Maps for
member targets — so listener identity is stable across renders
([[DECISION-D18-PER-NODE-LISTENERS]]). A primitive root (`value={ title.length }`)
returns a shared inert handler. The handler returns early on
`event.isComposing`, coerces, then writes:

- **Local** (`null`): `setState` + `refresh()` — so a bound filter feeding
  `data()` narrows as you type ([[DECISION-D23-REFRESH-PATTERN]]).
- **Record** (duck-typed `update` + string `_type`): strict
  `record.update({ [key]: v })`. Validation is never bypassed
  ([[DECISION-D48-SCHEMA-VALIDATION]]); `update()` throws before mutating, so a
  rejected write changes nothing and reports through
  [[DECISION-D145-ERROR-BOUNDARIES]] with `phase: 'bind'`.
- **Plain object**: `target[key] = v` + `refresh()`. A throwing assign (frozen
  `route.query`, getter-only) reports `phase: 'bind'` and stops.

The local and plain-object refresh is synchronous, so what `data()` derives
from the write is on screen before the next event in the same task. Enter in a
`change`-bound number field fires `change`, then implicit submission checks
the default button and fires `submit`: the handler reads the new total, and a
`disabled={ !valid }` submit button is already enabled. The refresh routes
sync throws and async rejections into the D145 funnel (`phase: 'bind'`).

A write that arrives while a render is on the stack is the one exception. When
the view manager's `passes` counter is non-zero (any view's `render()`, not
only the writer's), the write still lands at once, but instead of refreshing
it marks the `data()` re-run and schedules a render for the view
([[DECISION-D23-REFRESH-PATTERN]]): rendering there would re-enter the patch in
progress (see "A write from inside a patch" below). A scheduled render never
runs inside the code that asked for it ([[DECISION-D63-HIDDEN-TAB-FLUSH]]), so
it lands after that patch. That re-run reports a
`data()` failure as `phase: 'refresh'`, and a view mid-settle folds it into the
running pass ([[DECISION-D161-AUTO-FETCHING-FINDS]]). The record arm needs no
exception, because the store's flush is scheduled the same way and renders
after the patch anyway.

A cached clean `{#for}` row skips `patchAttrs`, so the row block re-asserts its
collected control vnodes through the same `syncControl` compare.

### Gotchas

- **Layer clobber** — `#recompose` lays the `data()` result over state, so
  binding a bare key that `data()` also derives is reverted next commit. Bind
  the path you want written (`value={ profile.name }` for records, bare
  `value={ draft }` for drafts). A dev-only diagnostic warns once per key when
  a `data()` commit reverts a bound state key.
- **Rebuilt member root** — `data() { return { form: { name: '' } } }` returns a
  new object each run, so every keystroke is erased. Dev-only diagnostic (armed
  on the write, checked at the end of the next render; fires only when the old
  object vanished and exactly one replacement lacks the value). Fix: a stable
  object (`this.memo(...)`), a record, or a bare local.
- **Constrained fields** — a `required()` field can't be cleared via bind; bind
  a local draft and commit on submit, using `record.validate()` for form UX.
  The optional `/forms` module ([[DECISION-D192-FORMS-MODULE]]) holds that draft
  and binds as `value={ form.values.title }`.
- **IME** — only the write side is guarded. A re-render from elsewhere
  mid-composition still re-asserts the stale value into the composing element;
  a patch-side guard is not implemented.
- **Islands** — a bind inside a [[DECISION-D44-DOM-ISLANDS]] subtree attaches at
  mount and survives the freeze.
- **Display-only paths write back** — a handler-less path-shaped `value=` binds
  at any depth (`settings.theme.name` included) even when meant for display or
  paired only with key/blur handlers. An edit
  buffer needs a non-path expression (`value={ playlist.name ?? '' }` in
  `examples/music` Playlist). Grep compiled output for `__bind(` to audit.
- **A write from inside a patch.** Chromium fires `change` on a focused
  control that holds typed, uncommitted text (a number or date field, say)
  from inside the DOM call that removes it or an ancestor, moves it (a keyed
  move, parking off-document) or sets `disabled` on it; every engine does when
  a hook that runs inside a render (a child's `afterUpdate()` during its
  parent's patch) calls `focus()` or `blur()`. The ordinary paths: an inline
  editor closed with Escape, a `{#for}` row dropped while its number field is
  focused, and a dialog or disclosure closing itself over a field its parent
  owns (the field sits in the wrapper's slot, so the wrapper's own render
  removes it, and the wrapper is the view at risk). A synchronous refresh there
  would render inside the patch that is removing the field; the resumed
  `remove()` throws `NotFoundError` and D145 tears the view down. The `passes`
  exception above is the guard. WebKit fires nothing on removal, and jsdom
  imitates none of it: `tests/binding.test.js` mocks `remove()` to act like
  Chromium's, and `tests-browser/bind-reentry.spec.js` runs the editor case in
  real Chromium and WebKit.

## Alternatives

- `bind:value` / directive namespace — re-opens D85. Attribute namespaces are a
  positioned parse error (except `xml`/`xlink`/`xmlns`, event attrs exempt);
  directive-shaped halves (`bind`, `model`, `v-model`, `sync`, `value`,
  `checked`) get a message teaching the keyword-free form, other prefixes are
  steered to stripping or `{#svg}`.
- A `bind` marker word or `bind={{ … }}` — new grammar for what the classifier
  infers.
- A framework `<Input>` component — no attr forwarding; collides with native
  element names ([[DECISION-D167-COMPONENT-FAMILIES]]).
- Lowering to `__d.x = v` — `getData()` is a copy; writes are lost.
- Running the author handler and the auto-write — double writes stomp clamping
  handlers.
- Warning on non-classifying expressions — spam on legitimate display bindings.
- Capping paths at two steps (`ident.ident`). It kept the classifier trivial,
  but a nested plain object (`user.address.city`) or a form controller's
  `form.values.title` then needed a hand-written `@input`, and the runtime's
  plain-object arm already writes any object, so the cap bought nothing.
- Deferring every bound write to the next frame, with no synchronous refresh.
  It also ends the patch re-entry, but breaks ordinary forms. Enter in a number
  field fires `change` and `submit` in one task, so the submit handler reads
  stale derived data, or the browser finds a `disabled={ !valid }` submit
  button still disabled and submits nothing. Search-as-you-type over a server
  query folds each keystroke that lands during a fetch into the running D161
  settle loop until its 10-round cap throws and the view is lost. The todos
  example's fill-then-Enter flow stops adding.
- A per-view "my patch is running" flag. A view can stay alive after its
  render throws (`refresh()` from app code, an errorView retry), so the flag
  needs its own try/finally or it sticks and every later write defers. It also
  misses a parent-owned field in a wrapper's slot, which the wrapper's render
  removes while the parent's flag is down (a dialog closing on Escape). The
  view manager's counter already counts every view's render and is
  decremented in `render()`'s existing `finally`.
- A guard at the render level that refuses or queues any re-entrant render.
  Wider than the bug, which is one write the framework makes from a DOM event
  that can fire mid-patch.

## Consequences

- Controls with an author `@input`/`@change` compile byte-identically; adopting
  the feature means deleting the mirror handler.
- The `:bind` suffix is greppable and visible in DevTools listener listings.
- SSG output strips `@` attrs, so prerendered markup carries only the initial
  value; hydration and `mountStatic` attach listeners on mount.

## Other frameworks' spellings

The `bind:value` answer above covers every attribute another framework uses for
events, binding or conditionals: a positioned parse error at the name that
gives the Puzzle spelling, never an alias. Where each check runs, and the full
list, is in [[COMPONENT-TEMPLATE-PARSER]] "Attributes and markup".

- **Plain names** (`className`, `htmlFor`, `v-if` … `v-html`) are checked on
  lowercase tags only. On a component they are ordinary prop names a library
  may declare.
- **Colon names** (`:x`, `v-bind:x`, `on:x`, `v-on:x`, `class:x`) are checked on
  every tag, components included: the namespace reservation already rejects
  them as props, so a component loses no valid spelling.
- **Brace-valued `on…` is checked on standard elements only** (lowercase, no
  hyphen). The runtime sets a non-prop attribute with `setAttribute`, so
  `onClick={ save }` compiled to a plain attribute and never a listener; it is a
  compile error from 0.10.0 (breaking). Custom elements are exempt: their
  `on…` attributes can be the element's own API, and separating those from
  mistakes needs a DOM event-name table, rejected as weight for a guess.
  Components are exempt because `onSelect={ x }` is an ordinary prop.
- **The event is the rest of the name, lowercased.** React's camelCase lowers
  to the DOM name for every event but one, so `onDoubleClick` → `@dblclick` is
  the single rename; a React-to-DOM event table was rejected for the same
  reason. A static `onclick="…"` is plain HTML on every tag.
- **Accepted false positive:** `<p once={ x }>` is rejected. A standard element
  has no non-event attribute starting with `on`, so only a made-up one hits it.
- **One host switch for the family** (`SkipForeignSyntaxCheck`,
  [[DECISION-D172-ONE-LANGUAGE-TWO-DIALECTS]]): the steers name PuzzleKit-only
  spellings, so a host without them turns them all off. A host that wants some
  must split the switch first.
