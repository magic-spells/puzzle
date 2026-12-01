/**
 * ViewNode — one node in the virtual tree (constellation/doc/DOC-VIEW-LIFECYCLE.md §1,
 * constellation/component/COMPONENT-VIEW-MANAGER.md, D20).
 *
 * Pure data: the ViewManager owns all DOM creation and patching. Compiled
 * render functions build these trees:
 *
 *   new ViewNode('div', { class: 'card', key: todo.id }, [
 *     new ViewNode('text', { value: todo.text }),
 *     new ViewNode('button', { '@click': (e) => this.events.remove(todo) }, [...]),
 *   ])
 *
 * These node kinds share this shape (plus the reserved '#'-prefixed tags below):
 * - Element/text — `tag` is a string. `'text'` WITH a `value` attr is a text
 *   node, its content is attrs.value; `'text'` without one is the authored SVG
 *   `<text>` element, and any other string is an HTML/SVG element name.
 * - Component — `tag` is a PuzzleView subclass (a function); `attrs` are the
 *   child's props and `children` are its slot content (call-site markup).
 *   The ViewManager instantiates the class rather than creating an element
 *   (constellation/component/COMPONENT-VIEW-MANAGER.md, "Components"). Reusable components render inline — no wrapper
 *   element around the child's root (D20).
 * - Slot marker — `tag === SLOT_TAG`. A child's render tree emits one where
 *   `<Children/>`/`<Outlet/>` appeared; the ViewManager substitutes the slot content
 *   captured at the call site (those vnodes carry parent-scope handlers).
 *
 * Conventions:
 * - attrs starting with '@' are event listeners (mirrors template syntax).
 * - attrs.key drives keyed reconciliation in lists.
 * - `el` links to the live DOM node the ViewManager transfers across renders
 *   (the prototype failed to); for a component vnode
 *   it tracks the child's current root so sibling insertion refs stay valid.
 * - `component` holds the child PuzzleView instance (component vnodes only),
 *   the way element vnodes hold `el`.
 * - `instance` (component vnodes only) pins a PRE-BUILT child instance the
 *   ViewManager must adopt instead of constructing one — the Router uses it to
 *   hand the layout a routed view whose `data()` already resolved pre-commit
 *   (constellation/doc/DOC-VIEW-LIFECYCLE.md §4).
 */

import { PuzzleModel } from '../model.js';

/** Reserved tag marking a composition-marker (`<Children/>`/`<Outlet/>`/`<Slot name="…"/>`) substitution point. */
export const SLOT_TAG = 'slot';

/** Reserved tag marking caller-provided <Snippet> content (D166). */
export const SNIPPET_TAG = '#snippet';

// Reserved tag marking a placeholder vnode — an empty, never-keyed comment node.
// Codegen pads the branches of a `{#if}`/`{#case}` so every branch contributes
// the SAME static vnode count: without it a variable-length branch shifts every
// trailing sibling's index, so the indexed patcher tag-mismatches and DESTROYS +
// remounts them (a toggled `{#if error}…{/if}` next to an <input> would blow away
// the input's focus/uncontrolled text). A placeholder holds the empty slot so the
// arity stays constant. No attrs, no children, never keyed. `new ViewNode('#')`.
export const PLACEHOLDER_TAG = '#';

// Reserved tag marking a portal (<Portal>…</Portal>): its children are mounted
// into the framework-created outlet element at the app root instead of at the
// vnode's own position, which keeps only a comment placeholder (so sibling
// insertion refs and conditional arity stay intact). Attribute-free by grammar;
// `children` are the teleported subtree.
export const PORTAL_TAG = 'portal';

// Reserved tag marking live HTML (D174): an interpolation whose chain ends in
// `raw` (`attrs.value` is sanitized) or `newline_to_br` (`attrs.br` is set; the
// value is escaped and its newlines become `<br>`). The ViewManager holds the
// position with a comment and owns the parsed nodes after it (views/html.js);
// the patcher never reconciles inside them. Codegen emits the literal
// `new ViewNode('#html', { value })`.
export const HTML_TAG = '#html';

/** Reserved range holding a <Component> selection (D180). */
export const COMPONENT_SLOT_TAG = '#component';

/**
 * The one diagnostic for a reserved '#'-prefixed metadata tag that reached a
 * rendering path (D89 boundary). Every such tag is consumed by expansion before
 * mount/serialize; one that survives means the vnode came from somewhere the
 * feature-usage scan never read — in practice a COMPILED component package,
 * which is not a supported input for the gate (pieces ship as source, compiled
 * by the app's own build). The browser used to answer that with a DOM
 * InvalidCharacterError and the SSG serializer with silent empty output, neither
 * of which names the cause.
 *
 * THROWING is ungated — the check at each call site is a bare `startsWith('#')`
 * on a string already in hand, and a metadata tag must fail loudly in every
 * build. The EXPLANATION is not: it is a paragraph about an unsupported build
 * shape, so it sits behind the inline `__PUZZLE_DEV__` probe (hoisting the
 * probe into a module const stops esbuild folding it — see build_test.go) and
 * production keeps a short line naming the tag. Development is where anyone
 * reads the long form anyway. Both are built only on the throw path.
 *
 * @param {string} tag the reserved '#'-prefixed tag that reached a rendering path
 * @returns {Error}
 */
export function metadataTagError(tag) {
	if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
		return new Error(
			`[puzzle] vnode tag "${tag}" reached the DOM — it is framework metadata; ` +
				(tag === HTML_TAG
					? '`raw`/`newline_to_br` support was compiled out of this build (__PUZZLE_HAS_RAW_HTML__ is false). '
					: tag === COMPONENT_SLOT_TAG
						? '<Component> support was compiled out of this build (__PUZZLE_HAS_COMPONENT_SLOT__ is false). '
					: 'snippet support was compiled out of this build (__PUZZLE_HAS_SNIPPETS__ is false). ') +
				'The build reads feature usage from .pzl source only: the app\'s own, and installed packages that ' +
				'list @magic-spells/puzzle in peerDependencies. Pre-compiled component JavaScript is not supported; ' +
				'import the package\'s .pzl files instead.'
		);
	}
	return new Error(`[puzzle] metadata tag "${tag}" reached the DOM (compiled out)`);
}

// A row whose key resolves to null/undefined drops the whole list to positional
// diffing (silently, pre-v1.26). Warn at most once per session — a bounded
// global, like viewManager's warnDuplicateKey and animate.js's malformed-spec
// warning — so a loop of keyless rows stays quiet after the first.
let warnedNullKey = false;
/** @param {unknown} item the keyless {#for} row value */
function warnNullKey(item) {
	if (warnedNullKey) return;
	warnedNullKey = true;
	const shape = item?.constructor?.name || typeof item;
	console.warn(
		`[puzzle] {#for} item (${shape}) has no usable key (no primary key / .id) — ` +
			'falling back to positional diffing; add key={ … } to the row root.'
	);
}

export class ViewNode {
	/**
	 * @param {any} tag an element/text tag name, a reserved tag, or a PuzzleView
	 *   subclass (component vnode)
	 * @param {Record<string, any>} [attrs] attributes, listeners, or a component's props
	 * @param {any[] | string} [children] child vnodes, or a raw HTML string for an
	 *   island-frozen subtree
	 */
	constructor(tag, attrs = {}, children = []) {
		this.tag = tag;
		this.attrs = attrs || {};
		this.children = children || [];
		this.key = this.attrs.key != null ? this.attrs.key : null;
		this.el = null;
		this.component = null;
		// A pre-built child instance the ViewManager adopts (Router-preloaded
		// views); null means construct a fresh instance on first encounter.
		this.instance = null;
		// Slot expansion (viewManager.js, expandNode) sets this once it has walked
		// the subtree and found no slot marker in it. A later render that reuses
		// the vnode (a list row, a cached static subtree) is handed it back
		// without the walk. Nothing adds a marker below a vnode after it is
		// built, so the fact holds for as long as the vnode lives.
		this.noSlot = false;
		// SSG/static takeover preparation may pin a NON-routed instance too. The
		// ownership flag keeps mount-failure recovery distinct from Router-owned
		// routed instances, while takeoverFailed carries the same recoverable blank
		// position as an ordinary first-mount rejection.
		//
		// Gated on the build define (probed INLINE — hoisting it into a module const
		// stops esbuild propagating it into method scopes; see build_test.go): a
		// bundle that can never take over stops paying two stores per vnode per
		// render. The define folds to a LITERAL, so every ViewNode in a given build
		// still gets the same shape — this must stay an all-or-nothing block, never
		// lazy per-vnode assignment, which would fragment the hidden class.
		if (typeof __PUZZLE_TAKEOVER__ === 'undefined' || __PUZZLE_TAKEOVER__) {
			this.takeoverPreloaded = false;
			this.takeoverFailed = false;
		}
	}

	// A text node is `tag === 'text'` CARRYING a `value` attr — the shape codegen
	// always emits for an interpolation (`in`, not `!== undefined`: interpolating
	// undefined is still a text node). The attr test disambiguates the authored
	// SVG `<text>` ELEMENT, which compiles to the same tag but has no `value`.
	get isText() {
		return this.tag === 'text' && 'value' in this.attrs;
	}

	/** A component vnode when `tag` is a class rather than an element name. */
	get isComponent() {
		return typeof this.tag === 'function';
	}

	get isSlot() {
		return this.tag === SLOT_TAG;
	}

	get isSnippet() {
		return this.tag === SNIPPET_TAG;
	}

	// Internal surface (like SLOT_TAG): the compiled render() calls this for an
	// item-form {#for}'s synthetic key; app code shouldn't. Resolves a row's
	// reconciliation key when the real object is in hand — a store record keys by
	// its model's primaryKey() (so `.primary()` and template keying agree), any
	// other value keys by `.id` (v1 behavior). A null/undefined result warns once
	// and returns null (positional fallback, now diagnosed instead of silent).
	/**
	 * @param {any} item the row value (author data)
	 * @returns {any} the row's key, or null
	 */
	static keyOf(item) {
		if (item instanceof PuzzleModel)
			return /** @type {Record<string, any>} */ (item)[/** @type {typeof PuzzleModel} */ (item.constructor).primaryKey()];
		const key = item?.id;
		if (key == null) {
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) warnNullKey(item);
			return null;
		}
		return key;
	}

	/** Component-vnode alias: a component's props ARE its attrs. */
	get props() {
		return this.attrs;
	}
}
