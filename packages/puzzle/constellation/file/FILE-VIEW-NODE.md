---
name: ViewNode representation
status: verified
path: client-runtime/views/ViewNode.js
language: javascript
summary: VNode values, slot/placeholder/Component-range constants, and list-key helpers.
connections:
  - COMPONENT-VIEW-MANAGER
  - DECISION-D170-INCREMENTAL-VDOM-LISTS
verified_at: '2026-12-01T15:37:07.446Z'
verified_sha: 30ac55793a306a1f101205767da52c1d32daac9e
---

# ViewNode.js

The vnode class compiled `render()` functions build ([[COMPONENT-VIEW-MANAGER]]) — pure data; the ViewManager owns all DOM. A string `tag` is an element (`'text'` with a `value` attr is a text node, without one the SVG `<text>` element), a class `tag` is a component, and reserved tags mark framework metadata: slot markers (`'slot'`), portals (`'portal'`), and the `'#'`-prefixed snippets, placeholders, live HTML and `<Component>` ranges. `instance` pins a pre-built child the manager must adopt (the Router's preloaded routed view). `ViewNode.keyOf` derives list keys.

`noSlot` is set by slot expansion on a vnode with no marker below it, so a reused vnode (a cached row, a static subtree) is not walked again ([[DECISION-D170-INCREMENTAL-VDOM-LISTS]]). It is declared in the constructor so every vnode keeps one hidden class.

A `'#'`-prefixed tag that reaches a DOM path throws `metadataTagError` — long message in development, a short one in production.
