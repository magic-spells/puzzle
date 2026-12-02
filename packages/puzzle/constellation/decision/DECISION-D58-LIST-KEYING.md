---
name: 'D58 — List keying: pk-aware auto-key, explicit key override, dev null-key warning'
status: verified
connections:
  - DECISION-D29-LOOP-COUNTER
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
  - COMPONENT-CODEGEN
  - COMPONENT-VIEW-MANAGER
  - COMPONENT-PUZZLE-MODEL
  - DOC-SPEC
  - DOC-SPEC-TEMPLATE
  - TEST-TODOS-INTEGRATION
verified_at: '2026-12-02T01:36:09.048Z'
code_refs:
  - client-runtime/views/ViewNode.js
  - client-runtime/views/listBlock.js
  - compiler/internal/codegen/listblock.go
verified_sha: 3d4656e46cbc13f1a4bd7462803946ae5a5d5696
---

# D58 — List keying: pk-aware auto-key, explicit key override, null-key warning

Every item-form `{#for}` row gets a key without the author writing one, and the key agrees with the store's notion of identity. See [[DOC-SPEC-TEMPLATE]] §28.

## Decision


- **Runtime-resolved auto-key: `ViewNode.keyOf(item)`.** An item-form `{#for}` keys each row through this static helper, which resolves when the real object is in hand:
  - a store record (`item instanceof PuzzleModel`) → `item[item.constructor.primaryKey()]`, so template keying agrees with `.primary()`;
  - anything else → `item?.id`;
  - null/undefined → a dev-only warn-once naming the item, and `null` (positional fallback).
- **Explicit key wins.** A `key` attribute (static or dynamic) on the `{#for}` body root replaces the synthetic key; `keyOf` is not applied to it. This is the override for non-record data with other identity fields. Keys must be stable and unique.
- **Range loops** key on the generated number — unique within their loop, not within the parent element.
- **One key space per parent element.** A loop's rows are spread into the parent's children list, so two sibling loops share one key space: two range loops of `<span>` (a star rating, both keying 1, 2, 3…), two item loops whose ids overlap, or a loop beside a keyed element can hand the patcher the same (tag, key) twice.
- **What the patcher guarantees for rows sharing a key** ([[COMPONENT-VIEW-MANAGER]]): the DOM is right after every render — each old child is claimed by at most one new row, the first claim keeps the element and a repeat mounts fresh. It does **not** guarantee stable identity: rows sharing a key can trade elements, component state and focus, and because the key map keeps the last twin, a row that stays can be unmounted and mounted again (its exit animation plays, `destroyed()`/`mounted()` run, local state is lost). The dev duplicate-key warning names the two fixes: give one loop its own keys (`{#for 1...count, n}<span key={ 'off' + n }>`) or wrap each loop in its own element.
- **Where the key lives** ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]): for a lowered list block the key function sits in the hoisted module-scope site meta (`const __L<n> = { key: ViewNode.keyOf, … }`); an explicit key becomes `(item) => <expr>` (or `(item, i) => …`) there. A key that reads view data or calls a library function (`__d`, `__f`) cannot be a module-scope arrow, so that site — like range loops and loops inside a `<Snippet>` body — keeps the `.map(…)` emission with the key on the row root.
- **Warnings are dev-only** (`__PUZZLE_DEV__`): the null-key and duplicate-key warnings each fire once per session. A list block also warns once when two rows share a key in one pass, since a shared key would put two rows on one row state: the first occurrence keeps the row state, and each repeat, like a row with a null key, is built on every pass on a throwaway row state.
- `keyOf` rides the already-imported `ViewNode` and is internal (like `SLOT_TAG`).

## Gotchas
- A store record whose primary key is null/undefined returns that value with **no** warning — the null-key diagnostic covers only the non-record path — so such rows fall back to positional reconciliation silently.

## Alternatives rejected

- A compile warning only — custom-pk models would still silently lose keyed reconciliation, and non-`.id` data would have no override.
- Compile-time pk resolution from `models/` — the compiler never parses JS, and collections are arbitrary expressions.
- A new `__key` export — grows the public surface and churns every emitted import line.
- Duck-typing `primaryKey` instead of `instanceof` — false positives on user classes with a same-named static; the real import is cycle-free.
- **A key space per loop** (scoping each `{#for}`'s keys so sibling loops never collide) — rejected for now: a compiler change larger than the bug warranted. Claiming each old child once already keeps the DOM right, and the warning names the two author-side fixes for stable identity.
