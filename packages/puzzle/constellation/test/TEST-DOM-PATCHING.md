---
name: ViewManager DOM patching, events, and bindings
kind: unit
status: verified
framework: vitest
connections:
  - COMPONENT-VIEW-MANAGER
  - FILE-VIEW-MANAGER
  - FILE-VIEW-NODE
  - FILE-LIST-BLOCK
  - DECISION-D17-RENDER-FUNCTIONS-VDOM
  - DECISION-D18-PER-NODE-LISTENERS
  - DECISION-D38-EVENT-MODIFIERS
  - DECISION-D44-DOM-ISLANDS
  - DECISION-D46-INLINE-SVG
  - DECISION-D58-LIST-KEYING
  - DECISION-D62-HANDLER-CACHING
  - DECISION-D86-OUTSIDE-MODIFIER
  - DECISION-D115-MOUNT-FAILURE-RECOVERY-CONTRACT
  - DECISION-D143-MOUNT-THROW-OWNERSHIP
  - DECISION-D147-IMPLICIT-TWO-WAY-BINDING
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - DECISION-D204-ROW-PROOF
  - DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES
  - FEATURE-VIRTUAL-SCROLLING
  - DOC-EVENTS
  - DOC-THIRD-PARTY-DOM
  - DOC-TESTING
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
---

# ViewManager DOM patching, events, and bindings

The node-level contract of [[COMPONENT-VIEW-MANAGER]]: what the patcher does to real DOM,
and what it promises not to touch. Run with
`npx vitest run tests/vdom tests/patch- tests/svg-text-element tests/inline-svg tests/keyed tests/list- tests/random-ops tests/slot-expansion-skip tests/leaving-tree tests/static-cache tests/component-prop-bailout tests/component-slot tests/raw-html tests/dom-islands tests/event- tests/outside-modifier tests/url-safety tests/binding tests/bind-plain-object-containment tests/mount- tests/first-mount-throw tests/failed-child-under-cached-vnode tests/virtual-scroll-example`.

**Proof mode is on in every suite** ([[DECISION-D204-ROW-PROOF]]): `tests/setup.js` sets
`globalThis.__PUZZLE_PROVE_ROWS__` to collect reports, and an `afterEach` and an
`afterAll` fail the test that produced one. A suite that counts row builds or function
calls switches it off (`globalThis.__PUZZLE_PROVE_ROWS__ = undefined`, or
`vi.stubGlobal` in one test), because the second build would be counted too.

- **Patching** (`vdom*`, `patch-*`, `svg-text-element`, `inline-svg`): attributes,
  properties and children; form values set as properties; controlled `select` values;
  conditional-arity placeholder padding so trailing siblings keep their slots; the
  `patch()` identity short-circuit and `reuse()`'s duties (`patch-identity`); an
  authored SVG `<text>` element is not mistaken for the text-node marker; inline SVG
  arriving as string children.
- **Keyed lists** (`keyed-reconciliation`, `keyed-move-el`, `list-*`, `static-cache*`,
  D58/D170): reconciliation on `(tag, key)` pairs, auto-keys including custom primary
  keys, the null-key warning, persistent row blocks, static-subtree caching, and control
  values replayed into cached rows (including a component's slot content and a row
  cloned by slot expansion).
- **The row rule** (D170): `list-changed` pins `changed()` value by value (primitives,
  dates, records, handed-on values, a throwing read); `list-rows-contract` runs compiled
  fixtures (`tests/fixtures/rows/`) through the rule; `list-gates` holds the work gates
  (rows built, child `data()` runs) over `tests/fixtures/row-gates/`; `list-proof` checks
  that proof mode catches a stale row and reports where (`tests/fixtures/list-proof/`).
- **Random operations** (`random-ops`, D204): fixed fixtures in
  `tests/fixtures/random-ops/` take a seeded run of operations, and after each one the
  live DOM must equal a fresh mount of the same state. `PUZZLE_RANDOM_OPS_SEED` replays a
  seed.
- **Slot expansion** (`slot-expansion-skip`): a reused vnode with no marker below it is
  not walked again (`noSlot`).
- **Leaving trees** (`leaving-tree`, [[DECISION-D205-LEAVING-TREE-OWNS-ITS-VNODES]],
  `tests/fixtures/leaving-tree/`): a component replaced while its out animation runs
  keeps the new component's rows, refs and slot content when the leave ends, including
  a view inside the leaving one that renders again.
- **Component prop bailout** (`component-prop-bailout`): the shallow-equality boundary
  that decides whether a child re-renders at all.
- **`<Component>` ranges** (`component-slot`, D180): stable comment-bracketed positions
  for empty and selected output, keyed moves of whole ranges, conditional replacements
  in the right order, current props/events, cleanup on a constructor change, and a
  compiled-out diagnostic naming `<Component>` and its build gate.
- **Raw markup** (`raw-html`): live-HTML ranges from `raw` and `newline_to_br` move with
  their keyed rows without disturbing unrelated siblings.
- **Islands** (`dom-islands`): children frozen after mount while the element's own attrs
  and listeners keep patching.
- **Events** (`event-modifiers`, `event-options`, `event-key-filters-parity`,
  `outside-modifier`): per-node listeners, `@event` modifiers, `passive`/`capture`
  (D187), key filters, the portal-aware `outside` modifier.
  `event-key-filters-parity` pins the runtime key-filter table to the compiler's, so
  adding a filter on one side alone fails.
- **URL safety** (`url-safety`, D186): dynamic URL bindings drop script schemes.
- **Two-way binding** (`binding`, `bind-plain-object-containment`, D147): local state,
  record, plain object and primitive bind roots, the coercion matrix, handler
  memoization. A `change`-committed write is rendered before a `submit` in the same
  task (the handler sees the new derived total and an enabled submit button), which
  fails if every bound write waits for a frame. The block "a change fired inside a
  patch" mocks `Element.prototype.remove` to act like Chromium's, which jsdom never
  does: removing a subtree that holds the focused, edited field fires `change` on it
  first, and throws `NotFoundError` if a listener already took the node out. A render
  removing the edited field (local and plain-object arms) and a wrapper hiding its
  slot over a field its parent owns each keep the view alive and render the write;
  the wrapper case is the one a per-view "patch running" flag fails.
- **Mount-failure ownership** (`mount-*`, `first-mount-throw`,
  `failed-child-under-cached-vnode`): a throwing enter hook leaves the mounted tree
  alone; first-mount recovery survives a same-turn parent re-render, a superseding
  refresh and a router-preloaded replacement; a failed child under a reused element vnode
  is still reached by errorView retry or the next parent patch (`walkFrom`).
- **Acceptance** (`virtual-scroll-example`): the DOM window stays bounded while the
  backing list does not ([[FEATURE-VIRTUAL-SCROLLING]]).

Gotcha: `binding`, `raw-html`, `url-safety`, `component-slot`, the row suites
(`list-rows-contract`, `list-gates`, `list-proof`, `random-ops`, `leaving-tree`) and
`virtual-scroll-example` read compiled fixtures that `npm run pretest` generates
(`npm test` runs it). The committed ones go stale after a codegen change until pretest
runs again; `tests/fixtures/virtual-scroll/` is gitignored, so a bare `npx vitest run`
on a fresh clone fails `virtual-scroll-example` until pretest has run once.
