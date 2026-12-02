/**
 * ViewManager — render → diff → patch for ViewNode trees (constellation/doc/DOC-VIEW-LIFECYCLE.md §1,
 * constellation/component/COMPONENT-VIEW-MANAGER.md, D20).
 *
 * Rewritten from the prototype:
 * - DOM links (`el`) transfer from old to new tree on every patch, so updates
 *   keep working forever (the prototype froze after ~2 renders).
 * - Real keyed reconciliation: children with `key` are matched and MOVED,
 *   preserving their DOM nodes (checkbox/focus state) across reorders.
 * - `value`/`checked`/`disabled`/`selected` are set as PROPERTIES; boolean
 *   attributes are removed when falsy (setAttribute('checked', false) was
 *   truthy-present in the prototype).
 * - '@event' attrs attach listeners; patching swaps the handler without
 *   leaking the old one.
 * - Insertion uses childNodes-accurate reference nodes (text siblings counted).
 *
 * Composition (constellation/component/COMPONENT-VIEW-MANAGER.md, "Components"): a component vnode (class `tag`) is not
 * an element — the manager instantiates the child with the owner's `ctx`,
 * mounts it inline at the vnode's position (D20, no wrapper), reuses the
 * instance across re-renders (refresh only on prop change), and destroys it
 * when the vnode leaves the tree. composition markers in a child's tree are
 * substituted with the slot content captured at the call site before diffing.
 */

import {
	ViewNode,
	PLACEHOLDER_TAG,
	PORTAL_TAG,
	SNIPPET_TAG,
	HTML_TAG,
	COMPONENT_SLOT_TAG,
	metadataTagError,
} from './ViewNode.js';
import { mountHtml, patchHtml, htmlTail, unmountHtml } from './html.js';
import { stamp } from './listBlock.js';
import { mountComponentSlot, patchComponentSlot, moveComponentSlot, unmountComponentSlot } from './componentSlot.js';
import { beginFlip, playFlip } from './flip.js';
import {
	mountPortal,
	patchPortal,
	portalAwareContains,
	unmountPortal,
} from './portal.js';
import { devperfComponentPatch, devperfMutation } from '../devperf.js';
import { displayValue as stringify } from '../display.js';
import { getErrorView, reportError } from '../errors.js';
import { RENDER_REV } from '../renderRev.js';

/** @import { PuzzleView } from './PuzzleView.js' */

/**
 * A slot expansion's partitioned call-site content (partitionSlots), plus the
 * snippet-only forwarding state expandNode threads through the walk.
 *
 * @typedef {{ default: ViewNode[], named: Record<string, ViewNode[]> | null,
 *   snippets?: Record<string, ViewNode> | null, snippetVnodes?: ViewNode[] | null,
 *   callSite?: { forwarded: boolean } | null, component?: Function | null }} SlotParts
 */

/**
 * An element carrying its patch-managed listener record: '@event…' attr name →
 * live handler, plus the `once`-spent flags (see LISTENERS / ONCE_SPENT).
 *
 * @typedef {Element & { [LISTENERS]?: Record<string, any> }} ListenerHost
 */

// these must be assigned as element properties, not attributes
const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'muted']);

const SVG_NS = 'http://www.w3.org/2000/svg';

const LISTENERS = Symbol('puzzle-listeners');

// The view that owns an element's plain `@event` handlers (see plainListener).
const OWNER = Symbol('puzzle-owner');

// Suffix for the `once`-modifier "spent" flag stored alongside the handler on the
// LISTENERS object, keyed by the full attr name (D38). It deliberately SURVIVES the
// per-patch handler swap; it is cleared only when the listener is actually removed.
const ONCE_SPENT = '\x00once';

// `outside`-modifier (v1.52, D86) listeners attach to document in the CAPTURE
// phase. One shared options object so add and remove always pass the same
// capture flag — a mismatched remove silently leaves the document listener live.
const OUTSIDE_OPTS = { capture: true };

// Whether the render in progress walks (walkFrom). A render takes the flag off
// its owner as it STARTS and holds it here for its own patch, putting the
// enclosing render's value back when it ends: a child component re-rendered from
// inside its parent's patch runs a render of its own, with its own flag.
let walking = false;

// Outgoing copies of reused vnodes (D170). A reused vnode (`this.__c[n]`, a
// row's `s.c[n]`, a list row, slot content) is the SAME object in the outgoing
// and the incoming tree. When the incoming tree reaches it first — mounted into a
// fresh parent, or adopting another old node's element — that overwrites the
// object's `el`/`component` while its outgoing copy still stands somewhere the
// outgoing tree has not been walked yet. keepOutgoing() snapshots the links just
// before they are overwritten, and every OLD-side consumer — patch()'s old
// vnode, unmount(), releaseSubtree()'s child walk — reads through
// outgoingOf(), so the outgoing position releases, patches or removes the copy
// it actually describes and never the live one. A snapshot whose old position
// was already consumed (a branch toggled back on) is simply never asked for.
// The map lives for one pass: renders nest (a child re-rendered inside its
// parent's patch), and the outermost one drops it.
/** @type {Map<ViewNode, ViewNode> | null} */
let outgoing = null;
// The render() calls on the stack (renders nest). Non-zero while any view's
// mount or patch is changing the DOM, which PuzzleView's bind write reads (D147).
export let passes = 0;

// Routed views (the router's `instance` pins) live as long as the routed chain,
// not as long as their outlet. Every pin found in a slotChildren list during the
// current outermost render pass maps to its newest vnode; null once this pass
// has placed it, so a wrapper torn down later in the pass cannot park it again.
/** @type {Map<PuzzleView, ViewNode | null> | null} */
let retained = null;

/**
 * Call `fn` for each topmost routed pin in `nodes`.
 * @param {ViewNode[]} nodes
 * @param {(pin: PuzzleView, node: ViewNode) => unknown} fn
 */
function eachPin(nodes, fn) {
	for (const node of nodes) {
		if (node.instance && !((typeof __PUZZLE_TAKEOVER__ === 'undefined' || __PUZZLE_TAKEOVER__) && node.takeoverPreloaded))
			fn(node.instance, node);
		else if (Array.isArray(node.children)) eachPin(node.children, fn);
	}
}

/**
 * Record a pin and its routed descendants as wanted by this pass.
 * @param {PuzzleView} pin
 * @param {ViewNode} node
 */
function retain(pin, node) {
	retained ??= new Map();
	if (!retained.has(pin)) retained.set(pin, node);
	eachPin(/** @type {ViewNode[]} */ (node.children), retain);
}

/** @param {PuzzleView} pin an outlet in this pass holds it */
function placed(pin) {
	if (retained?.has(pin)) retained.set(pin, null);
}

/**
 * Destroy a removed component, unless it is a pin this pass still wants.
 * @param {PuzzleView | null} child
 */
function release(child) {
	if (child && !parkRetained(child)) child.destroy();
}

/**
 * Release the routed pins in an owner's slot content.
 * @param {ViewNode[]} nodes
 */
export function releasePins(nodes) {
	eachPin(nodes, release);
}

/**
 * Detach a pin this pass still wants instead of destroying it.
 * @param {PuzzleView} child
 * @returns {boolean} whether the pin is retained
 */
function parkRetained(child) {
	if (!retained?.has(child)) return false;
	if (retained.get(child) && child.element) child.__moveTo(document.createDocumentFragment());
	return true;
}

/**
 * Move a manager's existing root without mounting it again (conditional outlets).
 * @param {ViewManager} vm
 * @param {Node} container
 * @param {Node | null} [ref]
 */
export function moveManager(vm, container, ref) {
	const tree = vm.currentTree;
	// A component root moves itself, so its own manager follows too.
	if (tree?.isComponent) tree.component.__moveTo(container, ref);
	else if (((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) ||
		(typeof __PUZZLE_HAS_RAW_HTML__ === 'undefined' || __PUZZLE_HAS_RAW_HTML__)) && tree && lastNode(tree) !== tree.el) {
		moveComponentSlot(container, tree, ref, lastNode(tree));
		if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) && tree.tag === COMPONENT_SLOT_TAG) {
			for (const child of /** @type {ViewNode[]} */ (tree.children)) child.component?.__moveTo(container, tree.slotEnd);
		}
	} else if (vm.element) container.insertBefore(vm.element, ref);
	vm.container = container;
}

/**
 * What a clone must carry to stay patchable: the live links of the vnode it
 * replaces (fresh, unmounted vnodes just copy nulls), and a list row's
 * `controls`. A row that holds a slot marker is cloned on every render, so the
 * clone is the only vnode of that row the patcher ever sees
 * (reassertControls).
 * @param {ViewNode & { controls?: ViewNode[] | null }} from
 * @param {ViewNode & { controls?: ViewNode[] | null }} to
 */
function carryLinks(from, to) {
	to.el = from.el;
	to.component = from.component;
	to.instance = from.instance;
	if (from.controls) to.controls = from.controls;
	if (typeof __PUZZLE_TAKEOVER__ === 'undefined' || __PUZZLE_TAKEOVER__) {
		to.takeoverPreloaded = from.takeoverPreloaded;
		to.takeoverFailed = from.takeoverFailed;
	}
}

/**
 * A copy of `vnode` that holds every link it has now: its DOM, its component
 * instance, and what a portal, live HTML or a `<Component>` range keeps.
 * @param {ViewNode} vnode
 * @returns {ViewNode}
 */
function linked(vnode) {
	const copy = new ViewNode(vnode.tag, vnode.attrs, vnode.children);
	carryLinks(vnode, copy);
	if (vnode.tag === HTML_TAG) copy.nodes = vnode.nodes;
	else if (vnode.tag === PORTAL_TAG) copy.portal = vnode.portal;
	else if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) &&
		vnode.tag === COMPONENT_SLOT_TAG) copy.slotEnd = vnode.slotEnd;
	return copy;
}

/** @param {ViewNode} vnode */
function keepOutgoing(vnode) {
	(outgoing ??= new Map()).set(vnode, linked(vnode));
}

// An old position is consumed once, so its snapshot is handed out once.
/**
 * @param {ViewNode} vnode
 * @returns {ViewNode}
 */
function outgoingOf(vnode) {
	const copy = outgoing.get(vnode);
	if (copy === undefined) return vnode;
	outgoing.delete(vnode);
	return copy;
}

/**
 * Resolve a range's end through component roots, including nested selections.
 * @param {ViewNode} vnode
 * @returns {Node | null}
 */
function lastNode(vnode) {
	if (vnode.isComponent) return vnode.component?.elementEnd ?? vnode.el;
	if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) &&
		vnode.tag === COMPONENT_SLOT_TAG) return vnode.slotEnd;
	if ((typeof __PUZZLE_HAS_RAW_HTML__ === 'undefined' || __PUZZLE_HAS_RAW_HTML__) &&
		vnode.tag === HTML_TAG) return htmlTail(vnode);
	return vnode.el;
}

export class ViewManager {
	/**
	 * @param {Node} container host node this manager renders into (an element, or
	 *   the parent node a component vnode mounts into)
	 * @param {object} ctx owner's { store, router, formatters } — passed to
	 *   any child components this tree instantiates (constellation/component/COMPONENT-VIEW-MANAGER.md, "Components")
	 * @param {import('./PuzzleView.js').PuzzleView|null} owner view whose render tree this manager patches
	 */
	constructor(container, ctx = {}, owner = null) {
		this.container = container;
		this.ctx = ctx;
		this.owner = owner;
		this.currentTree = null;
		// slot content injected at this component's composition markers (set by the
		// owning PuzzleView before each render; empty for views/layouts roots).
		/** @type {ViewNode[]} */
		this.slotChildren = [];
		// placeholder holding this subtree's DOM position until the first render
		// lands — needed because a child's mount() awaits async data() while the
		// synchronous parent patch must already have a stable insertion ref.
		this.anchor = null;
		// Set when a render threw partway — a patch(), or the very first mount(). The
		// DOM matches NEITHER currentTree nor the tree that was being applied, so
		// nothing may be diffed against it again: the next render routes through
		// renderFresh() while this is set (D145).
		//
		// `range` holds the two live siblings bracketing this manager's DOM range,
		// captured immediately before the render that threw. Both sit OUTSIDE the
		// range, so an aborted render cannot have moved or removed them — they are the
		// only trustworthy handles on the corrupt range. (A failed FIRST mount brackets
		// the anchor's slot: that is the only stretch of container it could have
		// dirtied.) It is null when there was no such handle.
		//
		// `trees` are the vnode trees involved — both of a patch's, or the single
		// incoming one of a failed first mount. Their DOM positions are lies, but their
		// INSTANCE bookkeeping is not: nested component instances, element refs and
		// document-level `outside` listeners are reachable only through them, and
		// clearing the range by DOM removal releases none of it.
		/** @type {{ range: { before: Node | null, after: Node | null } | null, trees: ViewNode[] } | null} */
		this.aborted = null;
	}

	/**
	 * Reserve a DOM position synchronously, before async data() resolves. A
	 * comment node marks the spot; the first render replaces it in place.
	 *
	 * @param {Node | null} [ref] the sibling to insert before (null/absent appends)
	 */
	anchorAt(ref) {
		this.anchor = document.createComment('puzzle');
		this.container.insertBefore(this.anchor, ref ?? null);
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
			devperfMutation();
	}

	/**
	 * Render a new tree: first call mounts, subsequent calls diff + patch.
	 * Slot markers are expanded against `slotChildren` before diffing.
	 *
	 * @param {ViewNode} rawTree the owner's render() output
	 * @param {boolean} [slotsExpanded] the tree is a takeover's already-expanded one
	 * @returns {ViewNode} the tree now current
	 */
	render(rawTree, slotsExpanded = false) {
		passes++;
		// Conditional outlets (D30) are gated on __PUZZLE_HAS_CONDITIONAL_SLOT__: an
		// app whose templates never hide a slot keeps one routed lifetime per outlet.
		if (typeof __PUZZLE_HAS_CONDITIONAL_SLOT__ === 'undefined' || __PUZZLE_HAS_CONDITIONAL_SLOT__) eachPin(this.slotChildren, retain);
		try {
			const tree = this.#render(rawTree, slotsExpanded);
			if ((typeof __PUZZLE_HAS_CONDITIONAL_SLOT__ === 'undefined' || __PUZZLE_HAS_CONDITIONAL_SLOT__) && passes === 1 && retained) {
				// A pin no outlet placed this pass still needs the newest chain below
				// it: a parked parent that later re-renders must not mount stale levels.
				for (const [pin, node] of retained) {
					if (node) {
						retained.set(pin, null);
						pin.applyParentUpdate({ children: /** @type {ViewNode[]} */ (node.children) });
					}
				}
			}
			return tree;
		} finally {
			if (--passes === 0) {
				outgoing = null;
				if (typeof __PUZZLE_HAS_CONDITIONAL_SLOT__ === 'undefined' || __PUZZLE_HAS_CONDITIONAL_SLOT__) retained = null;
			}
		}
	}

	/**
	 * @param {ViewNode} rawTree
	 * @param {boolean} slotsExpanded
	 * @returns {ViewNode}
	 */
	#render(rawTree, slotsExpanded) {
		// The one-shot walk (PuzzleView#__walk) is consumed as the render STARTS, so
		// no exit — the renderFresh() route, a throwing patch — can leave it set.
		const owner = this.owner;
		const walk = owner?.__walk;
		if (walk) owner.__walk = false;
		// SSG/static takeover preloads nested components by walking the expanded tree
		// and stores that exact tree for mount; re-expanding it would repeat that work
		// for no change in output. Only a takeover build can ever pass the flag, so
		// the branch is probed INLINE against the define (hoisting it into a module
		// const stops esbuild propagating it — see build_test.go) and folds away in a
		// plain SPA build. All ordinary renders expand here.
		const newTree =
			(typeof __PUZZLE_TAKEOVER__ === 'undefined' || __PUZZLE_TAKEOVER__) && slotsExpanded
				? rawTree
				: expandSlots(rawTree, this.slotChildren, this.owner?.constructor);
		// D145's "never patched over an unknown tree" is an invariant of the manager.
		// Route the next render through a fresh mount so it never diffs against
		// vnodes whose DOM links may be detached.
		if (this.aborted) return this.renderFresh(newTree);
		if (!this.currentTree) {
			// A FIRST mount throws too (a component's class-field initializer, a
			// `String(symbol)` in a text node), and it needs the same D145 machinery —
			// more so: `currentTree` is still null, so destroy() → clear() would walk
			// NOTHING while every component this mount already instantiated keeps its
			// store subscriptions, its document-level `outside` listeners and its
			// <Portal> range (portalCount is incremented BEFORE the portaled children
			// mount, so a throw under a Portal never lets the outlet go).
			//
			// The RANGE is the one asymmetry with the patch branch. mount() builds each
			// element's subtree detached and inserts the root into the container LAST,
			// so on a throw the container holds nothing this call put there — except
			// this manager's own anchor, and the local placeholder a <Portal> parks
			// before teleporting. Bracket the anchor's slot so renderFresh() sweeps
			// anything that did land; the anchor is the range's `after`, the EXCLUSIVE
			// stop, so the sweep can never eat the position marker it needs as an
			// insertion ref. With no anchor there is no trustworthy handle on an empty
			// range — null, exactly the patch branch's un-bracketed case, and
			// renderFresh() mounts without a sweep.
			const anchored = this.anchor != null && this.anchor.parentNode === this.container;
			const before = anchored ? this.anchor.previousSibling : null;
			try {
				mount(newTree, this.container, this.anchor, this.ctx, this.owner);
			} catch (err) {
				// ONE tree: a first mount has no outgoing tree. The incoming one is the
				// only record of what got instantiated before the throw, and
				// releaseAborted() is the only thing that can still reach it.
				this.aborted = { range: anchored ? { before, after: this.anchor } : null, trees: [newTree] };
				throw err;
			}
			if (this.anchor) {
				this.anchor.remove();
				if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
					devperfMutation();
				this.anchor = null;
			}
		} else {
			// Bracket the managed range BEFORE patching. A throw partway through the
			// patch leaves the DOM half-updated, and `currentTree` (assigned only
			// below) would then describe a tree that no longer exists — diffing the
			// error face against it resolves insertion refs to moved or removed
			// nodes. Record the corrupt range instead and leave `currentTree` alone:
			// neither tree is true, so the manager records the render as `aborted` and
			// the next render goes through renderFresh().
			const el = this.currentTree.el ?? null;
			const bracketed = el != null && el.parentNode === this.container;
			const before = bracketed ? el.previousSibling : null;
			const after = bracketed ? lastNode(this.currentTree)?.nextSibling ?? null : null;
			const outer = walking;
			walking = walk;
			try {
				patch(this.currentTree, newTree, this.container, this.ctx, this.owner);
			} catch (err) {
				// BOTH trees: the aborted patch may have mounted components from the
				// new one and left components from the old one live.
				this.aborted = { range: bracketed ? { before, after } : null, trees: [this.currentTree, newTree] };
				throw err;
			} finally {
				walking = outer;
			}
		}
		this.currentTree = newTree;
		return newTree;
	}

	/**
	 * Mount `newTree` over a DOM range this manager can no longer describe (see
	 * `aborted`). The vnode tree is untrustworthy, so the old content is
	 * cleared by DOM removal across the bracketed range rather than by an
	 * unmount() walk, then the new tree is mounted from scratch. The anchor
	 * comment, if this manager still holds one, survives the clear and is the
	 * insertion ref (mount()'s normal first-render contract).
	 *
	 * DOM position is the only thing those trees lie about, so the non-DOM release
	 * still runs over BOTH of them first (releaseAborted): nested component
	 * instances keep their store subscriptions, `outside` listeners live on
	 * document, and portaled content sits outside the range entirely — none of it
	 * is reachable again once currentTree becomes the error face.
	 *
	 * @param {ViewNode} newTree the slot-expanded tree to mount
	 * @returns {ViewNode}
	 */
	renderFresh(newTree) {
		const { range, trees } = this.aborted;
		releaseAborted(trees);
		let removed = false;
		if (range) {
			const { before, after } = range;
			const stop = after && after.parentNode === this.container ? after : null;
			let node =
				before && before.parentNode === this.container
					? before.nextSibling
					: this.container.firstChild;
			while (node && node !== stop) {
				const next = node.nextSibling;
				// The anchor is this manager's position marker, not content.
				if (node !== this.anchor) {
					node.remove();
					removed = true;
				}
				node = next;
			}
		}
		if ((typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) && removed) devperfMutation();

		const after = range?.after;
		const ref =
			this.anchor && this.anchor.parentNode === this.container
				? this.anchor
				: after && after.parentNode === this.container
					? after
					: null;

		this.currentTree = null;
		this.aborted = null;
		mount(newTree, this.container, ref, this.ctx, this.owner);
		if (this.anchor) {
			this.anchor.remove();
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) devperfMutation();
			this.anchor = null;
		}
		this.currentTree = newTree;
		return newTree;
	}

	/**
	 * Preserve this manager's exact position before a failed view is destroyed.
	 * For an aborted patch, release both lying vnode trees once, clear the trusted
	 * bracketed range by DOM removal, and place the recovery marker at that range.
	 *
	 * @returns {Comment} the recovery marker
	 */
	plantFailurePlaceholder() {
		if (this.aborted) {
			const tree = this.renderFresh(new ViewNode(PLACEHOLDER_TAG));
			this.currentTree = null;
			// A PLACEHOLDER_TAG vnode mounts as an empty comment.
			return /** @type {Comment} */ (tree.el);
		}
		const placeholder = document.createComment('puzzle');
		const at = this.element;
		this.container.insertBefore(placeholder, at?.parentNode === this.container ? at : null);
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) devperfMutation();
		return placeholder;
	}

	/** The DOM node currently occupying this subtree's position (or null). */
	get element() {
		return /** @type {Element | Comment | null} */ (this.currentTree?.component?.element ?? this.currentTree?.el ?? this.anchor ?? null);
	}

	/** The last DOM node occupying this subtree's position (or null). */
	get elementEnd() {
		return this.currentTree ? lastNode(this.currentTree) : this.anchor;
	}

	/** Remove everything this manager mounted. */
	clear() {
		// A destroy that arrives BEFORE any replacement render still has to release the
		// aborted patch's two trees — unmount(currentTree) below reaches only the old
		// one, and only through positions that may no longer be true.
		if (this.aborted) releaseAborted(this.aborted.trees);
		if (this.currentTree) unmount(this.currentTree);
		if (typeof __PUZZLE_HAS_CONDITIONAL_SLOT__ === 'undefined' || __PUZZLE_HAS_CONDITIONAL_SLOT__) releasePins(this.slotChildren);
		if (this.anchor) {
			this.anchor.remove();
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
				devperfMutation();
			this.anchor = null;
		}
		this.currentTree = null;
		this.aborted = null;
	}
}

// ---- slot expansion ---------------------------------------------------------

/**
 * Substitute the slot markers in `vnode`'s tree with the call-site content
 * captured in `slotChildren`. Named slots (v1.21, D53) partition the content
 * once per render (partitionSlots) by each direct child's stripped `slot`
 * attribute; <Children/> and <Outlet/> take the unattributed remainder.
 * Snippet-free AND slot-attr-free call sites take the same fast path they
 * always did — the default bucket is the original `slotChildren` array (no
 * clones) and no vnode changes unless a marker is actually present. A bare
 * default marker inside a nested component invocation forwards the caller's
 * snippet metadata with that bucket; the nested component owns the eventual
 * stamp.
 *
 * @param {ViewNode} vnode the component's rendered tree
 * @param {ViewNode[]} slotChildren the call-site content
 * @param {Function | null} [component] the component class (snippet diagnostics' owner)
 * @returns {ViewNode}
 */
export function expandSlots(vnode, slotChildren, component = null) {
	const parts = partitionSlots(slotChildren);
	if (
		typeof __PUZZLE_HAS_SNIPPETS__ === 'undefined' ||
		__PUZZLE_HAS_SNIPPETS__
	) {
		parts.component = component;
	}
	return expandNode(vnode, parts);
}

/**
 * Split captured call-site children into default, named, and snippet buckets.
 * A node carrying a non-empty static `slot` is routed to that named bucket,
 * CLONED minus the `slot` attr so it never reaches the DOM (and so the original
 * parent-owned vnode is never mutated); everything else is default content.
 * Snippet lookup stays keyed by `fits`, while `snippetVnodes` preserves every
 * original metadata vnode in call-site order for forwarding. When no child
 * carries routing metadata the fast path returns the original array as
 * `default` with `named` null — byte-identical to pre-D53.
 *
 * @param {ViewNode[]} slotChildren
 * @returns {SlotParts}
 */
function partitionSlots(slotChildren) {
	let named = null;
	let snippets = null;
	let snippetVnodes = null;
	let def = null; // null until the first named child forces a fresh default list
	for (let i = 0; i < slotChildren.length; i++) {
		const sc = slotChildren[i];
		if (
			(typeof __PUZZLE_HAS_SNIPPETS__ === 'undefined' ||
				__PUZZLE_HAS_SNIPPETS__) &&
			sc.tag === SNIPPET_TAG
		) {
			if (!snippets) snippets = Object.create(null);
			(snippetVnodes ??= []).push(sc);
			if (def === null) def = slotChildren.slice(0, i);
			snippets[sc.attrs.fits || 'default'] = sc;
			continue;
		}
		const name = sc.attrs && sc.attrs.slot;
		if (name != null && name !== '') {
			// Null-proto: a slot named "__proto__"/"constructor"/"toString" must key a
			// fresh bucket, not collide with an inherited Object.prototype value (which
			// would make `named[name] ??= []` skip the assignment and crash the .push).
			if (!named) named = Object.create(null);
			if (def === null) def = slotChildren.slice(0, i); // preceding = default
			(named[name] ??= []).push(stripSlotAttr(sc));
		} else if (def !== null) {
			def.push(sc);
		}
	}
	if (
		typeof __PUZZLE_HAS_SNIPPETS__ === 'undefined' ||
		__PUZZLE_HAS_SNIPPETS__
	) {
		if (named === null && snippets === null) {
			return { default: slotChildren, named: null, snippets: null };
		}
		return {
			default: def ?? [],
			named,
			snippets,
			snippetVnodes,
			callSite: null,
		};
	}
	if (named === null) return { default: slotChildren, named: null };
	return { default: def ?? [], named };
}

// Call-site vnode → its mounted clone, so a reused row's control list (which
// holds the call-site vnode, `el` never set) can reach the live element.
/** @type {WeakMap<ViewNode, ViewNode>} */
const slotClones = new WeakMap();

/**
 * Clone a call-site vnode without its `slot` routing attribute (D53). Mirrors
 * expandNode's clone: a fresh ViewNode over the same children, preserving key
 * and the live DOM/instance links so patch/teardown keep working. The original
 * (parent-owned) vnode is left untouched.
 *
 * @param {ViewNode} vnode
 * @returns {ViewNode}
 */
function stripSlotAttr(vnode) {
	/** @type {Record<string, any>} */
	const attrs = {};
	for (const k in vnode.attrs) {
		if (k !== 'slot') attrs[k] = vnode.attrs[k];
	}
	const clone = new ViewNode(vnode.tag, attrs, vnode.children);
	if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) && vnode.tag === COMPONENT_SLOT_TAG) {
		clone.children = /** @type {ViewNode[]} */ (vnode.children).map(stripSlotAttr);
		clone.slotEnd = vnode.slotEnd;
	}
	slotClones.set(vnode, clone);
	carryLinks(vnode, clone);
	return clone;
}

/**
 * Replace slot markers anywhere in `vnode` against the partitioned `parts`. Only
 * nodes on the path to a marker are cloned; everything else is returned untouched
 * so DOM links survive. A named marker substitutes its named bucket; the bare
 * marker substitutes the default bucket. When the selected bucket is empty, the
 * marker's own children expand as fallback content (D141). Supplied content wins
 * completely. Content is already parent-expanded — spliced in as-is.
 *
 * Component vnodes (v1.38, D71): the walk descends into a component's CALL-SITE
 * children — they are authored in THIS template, so this template's markers
 * there must be substituted (`<Card><Children/></Card>` in a layout forwards the
 * routed page into Card's default slot). The component's own TEMPLATE is never
 * entered — it expands its own slots against these children at render time.
 * Substituted content becomes ordinary slot content for the component; the
 * routed vnode's pinned `instance` rides along and is adopted at mount as usual.
 * The snippet-only `parts.callSite` context mirrors the parser's D71 descent so
 * the forwarding path can tell a call-site marker from an identical marker in
 * the wrapper's own template. Each component creates a nearest-owner context:
 * a marker nested under call-site markup still causes metadata to be appended
 * to the COMPONENT'S direct children, where its partition pass can see it. The
 * entire context state machine folds away with the snippets define; ordinary
 * D71 recursion keeps its original call shape.
 *
 * @param {ViewNode} vnode
 * @param {SlotParts} parts
 * @returns {ViewNode}
 */
function expandNode(vnode, parts) {
	if (vnode.noSlot || vnode.isText || vnode.isSlot) return vnode;
	// Inline-SVG seed (v1.14, D46): string children are verbatim markup, not a
	// vnode array — no slot marker can live inside them, so return the node as-is.
	if (typeof vnode.children === 'string') return vnode;

	let callSite = null;
	let parentCallSite = null;
	if (
		(typeof __PUZZLE_HAS_SNIPPETS__ === 'undefined' ||
			__PUZZLE_HAS_SNIPPETS__) &&
		parts.snippetVnodes &&
		vnode.isComponent
	) {
		parentCallSite = parts.callSite;
		callSite = { forwarded: false };
		parts.callSite = callSite;
	}
	let out = expandChildList(vnode.children, parts);
	if (
		(typeof __PUZZLE_HAS_SNIPPETS__ === 'undefined' ||
			__PUZZLE_HAS_SNIPPETS__) &&
		callSite
	) {
		parts.callSite = parentCallSite;
		if (callSite.forwarded) out = [...(out ?? vnode.children), ...parts.snippetVnodes];
	}
	if (!out) {
		vnode.noSlot = true;
		return vnode;
	}

	const clone = new ViewNode(vnode.tag, vnode.attrs, out);
	carryLinks(vnode, clone);
	if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) &&
		vnode.tag === COMPONENT_SLOT_TAG) clone.slotEnd = vnode.slotEnd;
	return clone;
}

/**
 * expandNode's child loop: substitute markers in `kids`, expanding non-marker
 * children recursively. Returns the new child array, or null when nothing
 * changed (the caller keeps the original vnode — the no-marker fast path).
 *
 * @param {ViewNode[]} kids
 * @param {SlotParts} parts
 * @returns {ViewNode[] | null}
 */
function expandChildList(kids, parts) {
	let out = null;
	for (let i = 0; i < kids.length; i++) {
		const k = kids[i];
		if (k.isSlot) {
			if (!out) out = kids.slice(0, i);
			const markerName = (k.attrs && k.attrs.name) || 'default';
			const bucket = markerName === 'default' ? parts.default : parts.named && parts.named[markerName];
			if (
				typeof __PUZZLE_HAS_SNIPPETS__ === 'undefined' ||
				__PUZZLE_HAS_SNIPPETS__
			) {
				const hasArgs = Object.prototype.hasOwnProperty.call(k.attrs, 'args');
				if (
					parts.callSite &&
					markerName === 'default' &&
					!hasArgs &&
					parts.snippetVnodes
				) {
					// D71-style implicit forwarding: a bare default marker authored in a
					// component invocation hands the caller's ordinary default content AND
					// every original Snippet vnode to that nested component. Default content
					// stays at the marker position; the nearest call-site context appends the
					// metadata to the component's DIRECT children after this descent, so a
					// marker nested under authored markup still reaches partitionSlots.
					fill(out, bucket, k, parts);
					parts.callSite.forwarded = true;
					// Forward every snippet even if a different marker in this wrapper already
					// consumed it — snippet functions are reusable, and two consumers may stamp
					// the same declaration. Forwarding leaves the original vnodes as they are.
					continue;
				}
				const snippet = parts.snippets && parts.snippets[markerName];
				if (snippet) {
					if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
						warnSnippetShape(snippet, k.attrs.args || {}, markerName, parts.component);
					}
					const stampedNodes = stamp(snippet.attrs, k.attrs);
					if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
						warnSnippetOutputMarker(stampedNodes, markerName, parts.component);
					}
					// A stamp that rendered nothing leaves the position unfilled, so the
					// marker's fallback shows for that stamp (D173 V14).
					fill(out, stampedNodes, k, parts);
					continue;
				}
				if (
					hasArgs &&
					bucket &&
					bucket.length &&
					(typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
				) {
					warnPlainScopedContent(markerName, k.attrs.args || {}, parts.component);
				}
				fill(out, hasArgs ? null : bucket, k, parts);
				continue;
			}
			fill(out, bucket, k, parts);
			continue;
		}
		const ek = expandNode(k, parts);
		if (out) out.push(ek);
		else if (ek !== k) {
			out = kids.slice(0, i);
			out.push(ek);
		}
	}
	return out;
}

/**
 * Splice what fills marker `k` into `out`: the supplied `nodes`, or the
 * marker's fallback body (D141) when the position is unfilled.
 *
 * Filled (D173 V14) means the content renders at least one node that is not
 * whitespace-only text. A false call-site `{#if}` contributes only its arity
 * placeholder and an empty `{#for}` nothing at all, so both leave the position
 * unfilled. An element or a component always counts — whether a child
 * component's own template renders anything is not knowable here. A text
 * node's value is already display text (codegen wraps every interpolation in
 * displayValue).
 *
 * The test runs only when the marker HAS a fallback. A marker without one
 * splices the supplied nodes through as they are, placeholders included, so a
 * toggling call-site `{#if}` keeps the marker's arity constant and the
 * positional patcher never shifts — and remounts — the siblings after it. A
 * fallback whose node count differs from the content's still shifts them on
 * each flip; SPEC §24 tells authors to keep such a fallback to one root.
 * `nodes` is null for an args-bearing marker filled with plain content, which
 * always renders its fallback. The shared expansion serves the browser and
 * both prerender modes, so SSG output agrees.
 *
 * Compiled markers carry the fallback LAZILY, as the `attrs.fallback` thunk:
 * it is neither evaluated nor built unless the fallback is needed, so a filled
 * position never runs its fallback's expressions (or their value-printing
 * diagnostics). It runs at most once per marker vnode: the built body moves
 * into the marker's otherwise empty `children` — where a hand-built marker
 * keeps an eager fallback — and the thunk is cleared, so a marker reused
 * across renders (a clean list-block row, D170) hands back the same fallback
 * vnodes and patch()'s identity short-circuit keeps them free. A body that
 * builds nothing (`{#for}` over an empty list) leaves the marker exactly as a
 * marker without a fallback: the supplied nodes pass through, placeholders
 * included, so the arity stays constant as it did when fallbacks were eager.
 *
 * @param {ViewNode[]} out
 * @param {ViewNode[] | null} nodes
 * @param {ViewNode} k the slot marker
 * @param {SlotParts} parts
 */
function fill(out, nodes, k, parts) {
	if (
		nodes &&
		((!k.attrs.fallback && !k.children.length) ||
			nodes.some(fillsSlot))
	) {
		for (const n of nodes) out.push(n);
		return;
	}
	const lazy = k.attrs.fallback;
	if (lazy) {
		// Built before the thunk is cleared, so a throwing body leaves the marker
		// as it was and the next render retries it.
		k.children = lazy();
		k.attrs.fallback = null;
	}
	if (nodes && !k.children.length) {
		for (const n of nodes) out.push(n);
		return;
	}
	for (const fb of k.children) out.push(expandNode(fb, parts));
}

/** @param {ViewNode} node @returns {boolean} */
function fillsSlot(node) {
	if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) &&
		node.tag === COMPONENT_SLOT_TAG) {
		return /** @type {ViewNode[]} */ (node.children).some(fillsSlot);
	}
	return node.tag !== PLACEHOLDER_TAG && (!node.isText || /\S/.test(node.attrs.value));
}

const UNKNOWN_SNIPPET_OWNER = {};
/** @type {WeakMap<object, Set<string>> | undefined} */
let snippetWarnings;

/**
 * @param {unknown} component the component class the warning is keyed under
 * @param {string} issue once-per-owner dedup key
 * @param {string} message
 */
function warnSnippet(component, issue, message) {
	const owner =
		(component != null && (typeof component === 'object' || typeof component === 'function'))
			? component
			: UNKNOWN_SNIPPET_OWNER;
	snippetWarnings ??= new WeakMap();
	let seen = snippetWarnings.get(owner);
	if (!seen) {
		seen = new Set();
		snippetWarnings.set(owner, seen);
	}
	if (seen.has(issue)) return;
	seen.add(issue);
	console.warn(`[puzzle] ${message}`);
}

/**
 * @param {ViewNode} snippet the `<Snippet fits>` vnode
 * @param {Record<string, unknown>} args what the marker hands over
 * @param {string} name the slot name
 * @param {unknown} component
 */
function warnSnippetShape(snippet, args, name, component) {
	/** @type {string[]} */
	const params = snippet.attrs.params || [];
	// A snippet may declare a SUBSET of what the marker hands over; only a
	// declared param the marker does not hand over is a mismatch.
	if (params.every((param) => Object.prototype.hasOwnProperty.call(args, param))) return;
	const handed = Object.keys(args);
	warnSnippet(
		component,
		`shape:${name}`,
		`snippet fits slot "${name}" declares (${params.join(', ')}); ` +
			`slot hands over (${handed.join(', ')}) — the shapes don't match`
	);
}

/**
 * @param {string} name the slot name
 * @param {object} args what the marker hands over
 * @param {unknown} component
 */
function warnPlainScopedContent(name, args, component) {
	warnSnippet(
		component,
		`plain:${name}`,
		`plain content cannot fill args-bearing slot "${name}" handing over ` +
			`(${Object.keys(args).join(', ')}) — provide a matching <Snippet>; rendering the fallback`
	);
}

/**
 * @param {ReadonlyArray<ViewNode | string | null | undefined>} nodes a snippet stamp's output
 * @param {string} name the slot name
 * @param {unknown} component
 */
function warnSnippetOutputMarker(nodes, name, component) {
	if (!snippetOutputHasMarker(nodes)) return;
	warnSnippet(
		component,
		`output-marker:${name}`,
		`snippet fits slot "${name}" returned a composition marker — markers inside ` +
			`<Snippet> bodies are compile errors and belong in the component's own template`
	);
}

/**
 * @param {ReadonlyArray<ViewNode | string | null | undefined>} nodes
 * @returns {boolean}
 */
function snippetOutputHasMarker(nodes) {
	for (const node of nodes) {
		if (node == null || typeof node === 'string') continue;
		if (node.isSlot || node.isSnippet) return true;
		if (
			typeof node.children !== 'string' &&
			node.children.length > 0 &&
			snippetOutputHasMarker(node.children)
		) return true;
	}
	return false;
}

// ---- mount ------------------------------------------------------------------

/**
 * Create the DOM for vnode and insert it into parent (before ref, or append).
 *
 * @param {ViewNode} vnode
 * @param {Node} parent
 * @param {Node | null} ref
 * @param {object} ctx the owner's { store, router, formatters }
 * @param {PuzzleView | null} [owner] the view whose render tree this is
 * @returns {Node} the node now holding vnode's position
 */
export function mount(vnode, parent, ref, ctx, owner = null) {
	// A fresh vnode's `el` is null; a mounted one may still stand in the outgoing
	// tree (see keepOutgoing).
	if (vnode.el != null) keepOutgoing(vnode);
	if (vnode.isComponent) return mountComponent(vnode, parent, ref, ctx, owner);
	if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) &&
		vnode.tag === COMPONENT_SLOT_TAG) {
		return mountComponentSlot(vnode, parent, ref, ctx, owner, mount);
	}

	if (vnode.tag === PORTAL_TAG) {
		if (typeof __PUZZLE_HAS_PORTAL__ === 'undefined' || __PUZZLE_HAS_PORTAL__)
			return mountPortal(vnode, parent, ref, ctx, owner, mount);
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) warnPortalCompiledOut();
		// A false-negative usage scan must not crash production. Preserve the
		// vnode's local position but leave its children inert, matching Portal's
		// ordinary placeholder shape without touching the compiled-out module.
		const placeholder = document.createComment('puzzle-portal');
		vnode.el = placeholder;
		parent.insertBefore(placeholder, ref ?? null);
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) devperfMutation();
		return placeholder;
	}

	// Live HTML (D174): a position comment plus the sanitized nodes after it.
	// Gated whole, so an app that never uses `raw`/`newline_to_br` ships none of
	// it; a '#html' vnode that reaches a build with the define false (a template
	// the usage scan never read) fails loudly at the metadata-tag guard below,
	// the snippet tag's posture.
	if (
		(typeof __PUZZLE_HAS_RAW_HTML__ === 'undefined' || __PUZZLE_HAS_RAW_HTML__) &&
		vnode.tag === HTML_TAG
	) {
		const start = mountHtml(vnode, parent, ref);
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) devperfMutation();
		return start;
	}

	let el;
	if (vnode.tag === PLACEHOLDER_TAG) {
		// Conditional arity-padding placeholder (see ViewNode.PLACEHOLDER_TAG): an
		// empty comment node holds a stable index slot so a variable-length
		// `{#if}`/`{#case}` branch can't shift its trailing siblings. No attrs, no
		// children — nothing else to do.
		el = document.createComment('');
		vnode.el = el;
		parent.insertBefore(el, ref ?? null);
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
			devperfMutation();
		return el;
	}
	if (vnode.isText) {
		el = document.createTextNode(stringify(vnode.attrs.value));
		vnode.el = el;
	} else {
		// Reserved framework tags all start with '#' and are consumed by expansion
		// long before this point; the placeholder, the only one this path handles,
		// returned above. One that arrives here is metadata that no expansion pass
		// claimed — say so instead of letting createElement raise an opaque DOM
		// InvalidCharacterError (D89 boundary; see metadataTagError).
		if (vnode.tag.startsWith('#')) throw metadataTagError(vnode.tag);
		el = inSvgNamespace(vnode.tag, parent)
			? document.createElementNS(SVG_NS, vnode.tag)
			: document.createElement(vnode.tag);
		// PUBLISH the node before the first side effect, not after the last one. Every
		// step below can throw — setAttr installs `outside` listeners on DOCUMENT, a
		// hand-written tree's ref can be any function, a child's mount() is the whole
		// recursion (a component constructor, a `String(symbol)` in a text node) — and
		// an unwind hands the half-built tree to releaseAborted(), whose releaseSubtree()
		// reaches an element's LISTENERS and its captured ref through `vnode.el` alone.
		// Assigned last, that read found null and the D86 document listener this element
		// had already parked outlived the render that made it. The node is still detached
		// here, which no reader minds: `el.remove()` on a parentless node is a no-op and
		// every devperf/insertion-ref site tests `parentNode` first.
		vnode.el = el;
		for (const name in vnode.attrs) setAttr(el, name, vnode.attrs[name], owner);
		// Element ref (v1.39, D72): populate this.refs[name] with the live element the
		// moment it is created, BEFORE children mount and BEFORE the owning view's
		// mounted() hook fires (mount completes fully before mounted()). setAttr above
		// never wrote `ref` to the DOM; the setter (PuzzleView.__ref) does the capture.
		// The island element captures here too — island freezes CHILDREN, not the
		// element itself, so a ref on the island element is honored.
		if (typeof vnode.attrs.ref === 'function') vnode.attrs.ref(el);
		// Inline SVG (constellation/doc/DOC-SPEC.md §18, D46): string children are a
		// verbatim compile-time markup seed (an inlined `{#svg}` file) rather than a
		// vnode array. Drop it in once via innerHTML — the element was created via
		// the createElementNS path above so the SVG namespace is already correct —
		// and treat the subtree as island-owned (D44) from here on: the patcher
		// never reconciles it (see patch()).
		if (typeof vnode.children === 'string') {
			el.innerHTML = vnode.children;
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
				devperfMutation();
			} else {
				for (const child of vnode.children) {
					mount(child, el, null, ctx, owner);
				}
		}
		// A control's `value` is applied by setAttr above in authored order: a
		// <select>'s BEFORE its <option> children exist (the browser silently falls
		// back to the first option), a range's before a later `min`/`max`/`step` (the
		// browser clamps it to the defaults). Re-assert it now that both are in (SPEC §5).
		syncControl(el, vnode, owner);
	}
	// Insertion stays LAST: mount() builds detached and attaches the finished subtree
	// in one move, so a throw leaves the container holding nothing this call put there.
	parent.insertBefore(el, ref ?? null);
	if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
		devperfMutation();
	return el;
}

/**
 * Have the next render of `owner`, and of every view above it, walk once
 * (PuzzleView#__walk). This is the whole account of the walk; the places that
 * take part point here.
 *
 * Why: a position whose child failed is filled again by the next patch that
 * reaches it. patch() returns at a vnode that is the SAME object as last render
 * (reuse), so it never reaches a position below a reused row, a kept stamp, a
 * static subtree or slot content. That vnode can stand at any level up to the
 * root: a list row around a wrapper whose slot content holds the child.
 *
 * Who marks: a view that fails (PuzzleView#__showErrorView) and a
 * takeover-failed placeholder (mountComponent) mark the view whose patch owns
 * the position and every view above it, through this function. An errorView
 * retry marks only the owner it refreshes (PuzzleView's #makeRetry): the failed
 * child is in the tree that owner patches.
 *
 * How it runs: a render takes the mark off its owner as it starts and holds it
 * in `walking` for its own patch. In that patch reuse() declines every vnode
 * that is not a live component, so the patch goes down through them, and
 * declines a live component that is marked too: patchComponent's parent update
 * renders it again (a wrapper with slot content), and its own walk goes on
 * down. A live component with no mark is still reused. The walk ends at the
 * failed component, where patch() mounts a fresh child or leaves the error
 * view that holds the position. A patch of a vnode against itself changes
 * nothing else: every compare sees equal values.
 *
 * @param {PuzzleView | null} owner
 */
export function walkFrom(owner) {
	for (let view = owner; view; view = view.__parent) view.__walk = true;
}

/**
 * First encounter of a component vnode: instantiate with the owner's ctx and
 * mount it at this position. mount() is async (awaits data()); the child's
 * anchor placeholder holds the slot synchronously, so `vnode.el` is a stable
 * node for sibling insertion refs even before data() resolves. On the next
 * render `vnode.el` is refreshed from the (now rendered) child root.
 *
 * A vnode carrying `instance` (a Router-preloaded view whose data() already
 * resolved) is adopted as-is and mounted with `preloaded: true`, so its
 * created()/data() are not run twice and its mount is synchronous — the
 * atomic-commit contract in constellation/doc/DOC-VIEW-LIFECYCLE.md §4.
 *
 * @param {ViewNode} vnode a component vnode
 * @param {Node} parent
 * @param {Node | null} ref
 * @param {object} ctx
 * @param {PuzzleView | null} owner
 * @returns {Node}
 */
function mountComponent(vnode, parent, ref, ctx, owner) {
	if ((typeof __PUZZLE_TAKEOVER__ === 'undefined' || __PUZZLE_TAKEOVER__) && vnode.takeoverFailed) {
		const placeholder = document.createComment('puzzle');
		vnode.el = placeholder;
		parent.insertBefore(placeholder, ref ?? null);
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
			devperfMutation();
		// The next render mounts a fresh child here, as it does after any failed
		// mount. This vnode may be the one that render gets again (a reused list
		// row keeps it), so it must not stay marked. It may sit below a reused
		// vnode too (walkFrom).
		vnode.takeoverFailed = false;
		walkFrom(owner);
		return placeholder;
	}
	// A pinned instance that is already DESTROYED counts as absent. Adopting the
	// corpse would mount a view whose #destroyed latch makes mounted(), setState()
	// and every refresh inert, with no diagnostic.
	// Construct fresh instead; `preloaded` follows, so the fresh instance runs its
	// own created()/data() exactly as a first mount does.
	const pinned = vnode.instance != null && !vnode.instance.isDestroyed ? vnode.instance : null;
	const preloaded = pinned != null;
	// Gated HERE rather than at the `preloaded && !takeoverPreloaded` use below, so
	// a non-takeover build folds this to `false` and that test collapses to plain
	// `preloaded` — the pre-takeover behavior, with the property read gone.
	const takeoverPreloaded =
		(typeof __PUZZLE_TAKEOVER__ === 'undefined' || __PUZZLE_TAKEOVER__) && vnode.takeoverPreloaded;
	/** @type {PuzzleView} */
	const child = pinned ?? new vnode.tag(ctx);
	child.__parent = owner;
	vnode.component = child;
	// A takeover pin is adopted once. A vnode that is mounted again (a list row
	// keeps it) gets a fresh instance, as it does on a page with no takeover.
	// Probed inline: esbuild does not fold `if (takeoverPreloaded)`.
	if ((typeof __PUZZLE_TAKEOVER__ === 'undefined' || __PUZZLE_TAKEOVER__) && vnode.takeoverPreloaded) vnode.instance = null;
	// A parked routed view (D30 conditional outlet) moves in instead of mounting.
	if ((typeof __PUZZLE_HAS_CONDITIONAL_SLOT__ === 'undefined' || __PUZZLE_HAS_CONDITIONAL_SLOT__) && (placed(child), pinned?.element)) {
		child.__moveTo(parent, ref);
		child.applyParentUpdate({ children: /** @type {ViewNode[]} */ (vnode.children) });
		vnode.el = child.element;
		return vnode.el;
	}
	child
		.mount(parent, { props: vnode.props, children: /** @type {ViewNode[]} */ (vnode.children), ref, preloaded })
		// Two-arg then(): the recovery handler below is attached to the MOUNT step
		// ONLY. A single trailing .catch() could not tell a failed mount from a
		// rejected playIn(), so a user enter hook that threw tore down a component
		// that had already mounted and painted.
		.then(
			// ENTER animation (constellation/doc/DOC-SPEC.md §12): once the first
			// real render has landed (mount() resolved → this.element is the rendered
			// root, not the anchor), run the child's playIn(). Chained here so it
			// never blocks the synchronous patcher.
			() => {
				// The async render has landed: the child's real root replaced the anchor
				// placeholder, so refresh the cached vnode.el off the now-live element. This
				// keeps the cached reference connected for a later reconciliation on this
				// position (patch()'s replace path resolves from the live element too, but
				// keeping vnode.el fresh avoids relying on the fallback).
				vnode.el = child.element;
				// playIn() runs viewWillShow()/viewDidShow() unguarded, so a throwing user
				// hook rejects here — with the child mounted, painted, and subscribed. Log
				// and leave the live tree alone: a rejected enter must never tear down a
				// component that mounted successfully (the enter-side mirror of
				// PuzzleView.destroyAnimated()'s leave-hook guard, and what router.js
				// #playInLogged already does for router-mounted animators).
				Promise.resolve(child.playIn()).catch((err) =>
					reportError(
						ctx,
						err,
						{ phase: 'enter', view: child, route: child.route },
						'[puzzle] child enter animation failed:',
						err
					)
				);
			},
			(err) => {
				const info = reportError(
					ctx,
					err,
					{ phase: 'mount', view: child, route: child.route },
					preloaded && !takeoverPreloaded
						? '[puzzle] routed view mount failed — the failed position was replaced:'
						: getErrorView(ctx)
							? '[puzzle] component mount failed — the failed position was replaced:'
							: '[puzzle] component mount failed — the component was destroyed and will remount on the next patch:',
					err
				);
				child.__showErrorView?.(err, info);
				vnode.instance = null;
				// Gated: ungated this would ADD the property outside the constructor in a
				// non-takeover build — exactly the hidden-class transition the gate above
				// exists to avoid.
				if (typeof __PUZZLE_TAKEOVER__ === 'undefined' || __PUZZLE_TAKEOVER__)
					vnode.takeoverPreloaded = false;
			}
		);
	vnode.el = child.element;
	return vnode.el;
}

// ---- patch ------------------------------------------------------------------

/**
 * The identity short-circuit (D170): everything a vnode needs when it is the
 * SAME object as last render. patch() asks here first, so this is the one list
 * of those duties.
 *
 * The same object means the same `el`, the same attrs object, the same children
 * array and the same component instance: there is nothing to compare, and the
 * DOM already matches — the only way this position held this exact object last
 * render is that this same object described it. This is what makes a list
 * block's reused rows and the compiler's cached static subtrees free to
 * reconcile (999 of 1,000 rows on a one-record edit).
 *
 * Returns false when the vnode needs patch()'s ordinary path after all: an
 * element during a walk (walkFrom), or a component whose live child is missing,
 * destroyed or marked for a walk. A live, unmarked component is reused during
 * a walk too. Otherwise it does the work below and returns true.
 *
 * @param {ViewNode & { controls?: ViewNode[] | null }} vnode
 * @param {PuzzleView | null} owner
 * @returns {boolean}
 */
function reuse(vnode, owner) {
	const live = vnode.component;
	// A component vnode with no LIVE instance is not describing the DOM at all.
	// Two shapes reach that state: a destroyed instance — a failed position
	// holding a bare comment placeholder or an error view (D115/D145) — and a null
	// one, which is mountComponent's `takeoverFailed` arm parking a comment without
	// ever constructing a child. Both reach patch()'s
	// `dead == null || dead.isDestroyed` arm, where a fresh child mounts at the
	// placeholder.
	// A REUSED row vnode is the object that would otherwise strand either
	// shape: returning true forever means a retry (which works by asking the
	// parent to re-render) can never mount a fresh child. Element vnodes carry
	// `component === null` too, hence the tag test — one property read on the hot
	// path, with the getter reached only for components.
	//
	// A failed component can also sit BELOW a reused vnode — `<li><Avatar/></li>`
	// as a reused row, `<Card><div><Widget/></div></Card>` as slot content the
	// wrapper splices back in by reference — and returning true there strands it
	// just the same. So for the one render that walks (walkFrom), an element
	// takes the ordinary path, and so does a LIVE component that is marked.
	if (live === null) {
		if (walking || typeof vnode.tag === 'function') return false;
	} else {
		if (live.isDestroyed || live.__walk) return false;
		// A live component's `el` still has to be refreshed. patchComponent
		// re-reads `newVnode.el = child.element` on every parent render because a
		// child can REPLACE its root between renders (a component-mode skeleton
		// whose real template root has a different tag is the common one), and
		// patchKeyedChildren uses `newChild.el` both as the node it moves and as
		// the next insertion ref. Skipping the refresh leaves a reused row
		// pointing at a detached node, which the next reorder then splices back
		// into the list.
		vnode.el = live.element;
		if (typeof __PUZZLE_HAS_CONDITIONAL_SLOT__ === 'undefined' || __PUZZLE_HAS_CONDITIONAL_SLOT__) placed(live);
	}
	// Controlled form values are the one thing the patcher re-asserts on every
	// pass even when nothing changed, because the LIVE DOM can drift out of band
	// (typing into a change-committed input, clicking a checkbox, an IME
	// composition the bind guard is holding back).
	reassertControls(vnode, owner);
	return true;
}

/**
 * Patch oldVnode's DOM to match newVnode. Transfers `el` onto newVnode.
 * Falls back to replace when tag or key differ.
 *
 * @param {ViewNode} oldVnode
 * @param {ViewNode & { controls?: ViewNode[] | null }} newVnode (a list row
 *   carries the `controls` its block collected — listBlock.js)
 * @param {Node} parent
 * @param {object} ctx
 * @param {PuzzleView | null} [owner]
 */
export function patch(oldVnode, newVnode, parent, ctx, owner = null) {
	// The identity short-circuit (D170): reuse() holds each duty and its reason.
	if (oldVnode === newVnode && reuse(newVnode, owner)) return;
	// A reused vnode the incoming tree already placed elsewhere this pass: this
	// position holds its outgoing copy (keepOutgoing).
	if (outgoing !== null && oldVnode !== newVnode) oldVnode = outgoingOf(oldVnode);
	if (!sameNode(oldVnode, newVnode)) {
		// Resolve the insertion reference from the LIVE DOM node, not the cached
		// vnode.el. For a component with async data(), mountComponent cached
		// child.element while it was still the placeholder Comment anchor; once the
		// async render commits, the real root replaced that anchor in the DOM but the
		// cached vnode.el still points at the now-DETACHED comment. insertBefore
		// against a detached node throws NotFoundError and empties the container. The
		// child's element getter always tracks its current root, so prefer it; fall
		// back to vnode.el for non-component (or not-yet-mounted) vnodes.
		const anchor = (oldVnode.isComponent && oldVnode.component?.element) || oldVnode.el;
		// UNMOUNT FIRST (D170). Vnodes are not single-use: a list block's
		// reused row and a `this.__c[n]` static subtree are the SAME OBJECT in the
		// outgoing and the incoming tree. Mounting first would overwrite that
		// object's `component`/`el` with the new instance and the new element, and
		// the outgoing unmount would then destroy the vnode it finds — the NEW child
		// — while the old one leaks its subscriptions, and releaseSubtree would sweep
		// the NEW element's document-level `outside` listeners.
		//
		// Capture the complete old range before unmount. Selection comments disappear
		// immediately, including through dispatcher component roots, while a child's
		// leaving element can remain. Replace before the first surviving range node;
		// synchronous removal falls back to the sibling after the range. Live HTML
		// (D174) also ends at its last parsed node rather than its start comment.
		const end = lastNode(oldVnode);
		const next = end?.nextSibling ?? null;
		const oldNodes = [];
		for (let node = anchor; node; node = node.nextSibling) {
			oldNodes.push(node);
			if (node === end) break;
		}
		unmount(oldVnode);
		const ref =
			oldNodes.find((node) => node.parentNode === parent) ??
			(next?.parentNode === parent ? next : null);
		mount(newVnode, parent, ref, ctx, owner);
		return;
	}
	// Adopting old's links overwrites a reused vnode's own (see keepOutgoing).
	if (newVnode.el != null && newVnode !== oldVnode) keepOutgoing(newVnode);

	if (newVnode.isComponent) {
		// A component whose FIRST mount threw was torn down: its instance was
		// destroyed, with a bare comment left holding the position (mountComponent's
		// rejection handler). There is no live instance to update — mount a FRESH one
		// at the placeholder so a render that no longer throws yields a fully working
		// component (mounted() fires, setState() re-renders), then drop the placeholder.
		//
		// TWO shapes reach here, because that handler runs in a microtask. Normally it
		// nulled the links on the vnode that is still the tree node (`component ==
		// null`, `el` = the placeholder). But if a parent re-render RACED the microtask,
		// patchComponent had already copied the instance onto this newer vnode, whose
		// links the handler never saw — so the destroyed INSTANCE is the only witness
		// both vnodes share. Hence `isDestroyed` (the getter — NOT `destroyed`, which is
		// the always-truthy lifecycle hook METHOD and would remount every component on
		// every render), and hence the placeholder read off the instance: this vnode's
		// own `el` is the child's now-detached anchor.
		const dead = oldVnode.component;
		if (dead?.isDestroyed && dead.__hasErrorReplacement?.()) {
			newVnode.component = dead;
			newVnode.instance = oldVnode.instance;
			newVnode.el = dead.element;
			return;
		}
		if (dead == null || dead.isDestroyed) {
			const placeholder = dead?.__failedPlaceholder ?? oldVnode.el;
			// Only an ATTACHED node is a usable insertion ref — insertBefore against a
			// detached one throws NotFoundError and empties the container.
			mount(
				newVnode,
				parent,
				placeholder?.parentNode === parent ? placeholder : null,
				ctx,
				owner
			);
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
				if (placeholder?.parentNode) devperfMutation();
			}
			placeholder?.remove();
			return;
		}
		patchComponent(oldVnode, newVnode);
		// A row that holds a slot marker arrives as a clone, never as the same
		// object. Its controls sit in the child's slot content, which the child
		// places by reference, so only the row's list reaches them.
		reassertControls(newVnode, owner);
		return;
	}

	const el = (newVnode.el = oldVnode.el);
	if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) &&
		newVnode.tag === COMPONENT_SLOT_TAG) {
		patchComponentSlot(oldVnode, newVnode, parent, ctx, owner, mount, patchChildren, unmount);
		return;
	}

	// Placeholder → placeholder (sameNode already matched tag '#' + null key):
	// transfer the comment el, nothing to patch. A placeholder ↔ real node swap is
	// a tag mismatch handled by the replace path above (mount the new, unmount the
	// comment — releaseSubtree/remove handle a comment-el vnode with no children).
	if (newVnode.tag === PLACEHOLDER_TAG) return;

	// Live HTML (D174): the comment transferred above; a changed value replaces
	// the owned nodes, an unchanged one touches nothing.
	if (
		(typeof __PUZZLE_HAS_RAW_HTML__ === 'undefined' || __PUZZLE_HAS_RAW_HTML__) &&
		newVnode.tag === HTML_TAG
	) {
		if (patchHtml(oldVnode, newVnode) && (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__))
			devperfMutation();
		return;
	}

	// Portal → portal: the local placeholder transferred above; the teleported
	// children patch against this portal's bracketed range inside the outlet.
	if (newVnode.tag === PORTAL_TAG) {
		if (typeof __PUZZLE_HAS_PORTAL__ === 'undefined' || __PUZZLE_HAS_PORTAL__)
			patchPortal(oldVnode, newVnode, ctx, owner, patchChildren);
		return;
	}

	if (newVnode.isText) {
		const text = stringify(newVnode.attrs.value);
		if (el.nodeValue !== text) {
			el.nodeValue = text;
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
				devperfMutation();
		}
		return;
	}

	// Past the text/placeholder/html/portal arms, `el` is an element.
	patchAttrs(/** @type {Element} */ (el), newVnode.tag, oldVnode.attrs, newVnode.attrs, owner);

	// DOM island (constellation/doc/DOC-SPEC.md §17, D44): a static `island` attr
	// makes this element's children browser-/component-owned after mount. The
	// template seeded them once (mount is unchanged); the patcher never
	// reconciles them again. The element's own attrs/listeners still patch
	// (above) — only children are frozen. Carry the OLD (mounted) children
	// forward onto the new vnode so the vnodes holding live `el` links stay in
	// the tree for later patches and teardown; drop the fresh unpatched ones.
	if ('island' in newVnode.attrs) {
		newVnode.children = oldVnode.children;
		return;
	}

	// Inline SVG (constellation/doc/DOC-SPEC.md §18, D46): string children are an
	// innerHTML seed, island-owned like above — never reconciled. The element's own
	// attrs/listeners already patched. Re-apply the seed ONLY if it differs (a
	// same-node patch carrying a new file's markup); an identical seed leaves the
	// live DOM untouched. Dev live-reload of the .svg remounts anyway.
	if (typeof newVnode.children === 'string') {
		if (newVnode.children !== oldVnode.children) {
			/** @type {Element} */ (el).innerHTML = newVnode.children;
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
				devperfMutation();
		}
		return;
	}

	// sameNode paired array children with array children only.
	patchChildren(el, /** @type {ViewNode[]} */ (oldVnode.children), newVnode.children, ctx, owner);

	// The option list may have changed under a <select> whose controlled `value`
	// was unchanged (patchAttrs skips it) or churned entirely — either way the
	// selection can desync — and a range's new `value` was clamped to its old
	// `max` when a later attr raised it in this same pass. Re-assert the
	// controlled value once attrs and children have settled (SPEC §5). A list
	// row re-asserts its whole list: the children pass stops at every child that
	// is the same object as last render, and a control can sit below one.
	reassertControls(newVnode, owner);
}

/**
 * The two controlled property-backed attrs, each compared against the LIVE DOM
 * rather than against the old vnode. Extracted from patchAttrs verbatim so the
 * identity short-circuit's `reassertControls` runs the SAME comparison the
 * ordinary patch path runs (D170, identity short-circuit) — one
 * implementation, one contract.
 *
 * `value` on an input/textarea and `checked` on a checkbox/radio drift from the
 * live DOM through user interaction the app never mirrored back into state:
 * typing into an input whose write commits on `change` (an author handler, or
 * D147's synthesized '@change:bind'), clicking such a checkbox, or an in-flight
 * IME composition whose write the bind guard is deliberately holding back. A
 * re-render whose BOUND value is unchanged would skip the write on a
 * vnode-to-vnode compare (`'' === ''`), leaving the stale user text on screen
 * while component state says otherwise — so compare the property (React/Vue
 * force-sync it every patch for exactly this reason). The per-keystroke echo
 * case (bound value already equals the live property) still writes NOTHING, so
 * the caret is preserved — and a number field already holding the bound number
 * in another spelling ("10.0", "1e1", "007") is that echo too, as React treats
 * it: rewriting it to "10" would drop the digits under the caret. Non-form
 * elements carrying a plain `value` (<li>, <progress>, <button>) never reach
 * here and keep the vnode compare.
 *
 * A <select>'s `value` drifts the same way (the user picks another option, or
 * the option list churns under an unchanged value) and takes the same compare,
 * but only from syncControl, once its options exist; patchAttrs gives it the
 * generic path. A select has no `valueAsNumber`, so the number echo never
 * applies to it.
 *
 * @param {HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement} el
 * @param {unknown} value the bound value
 * @param {PuzzleView | null} owner
 */
function syncControlValue(el, value, owner) {
	if (
		el.value !== stringify(value, 0, ' ') &&
		(typeof value != 'number' || /** @type {HTMLInputElement} */ (el).valueAsNumber !== value)
	)
		setAttr(el, 'value', value, owner);
}

/**
 * @param {HTMLInputElement} el
 * @param {unknown} value the bound value
 * @param {PuzzleView | null} owner
 */
function syncControlChecked(el, value, owner) {
	if (el.checked !== Boolean(value)) setAttr(el, 'checked', value, owner);
	// The property guard above short-circuits precisely when the USER moved
	// checkedness, which is also the only path that leaves the content
	// attribute stale — `el.checked = x` writes the property, never the
	// attribute (that is defaultChecked). Skipping setAttr therefore breaks
	// this file's own "keep boolean ATTRIBUTES coherent for CSS selectors"
	// rule for `checked` alone: `input[checked]` keeps matching an unchecked
	// box, and form.reset() restores the stale attribute with no change event,
	// so state and UI diverge with nothing to resync them. Reflect the
	// attribute on its own rather than falling through to setAttr, which would
	// re-assign the property and bill two devperfMutation() calls per patch —
	// moving the D121/D122 counts and the stress form-state baseline.
	else if (el.hasAttribute('checked') !== Boolean(value)) {
		if (value) el.setAttribute('checked', '');
		else el.removeAttribute('checked');
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) devperfMutation();
	}
}

/**
 * The three form tags whose `value`/`checked` the patcher re-asserts against the
 * LIVE DOM. This is the one "is it a control" test, and it reads the vnode's tag,
 * never the element's nodeName: syncControl runs it for every element, and
 * listBlock's `collectControls` for every row it builds. A `<li value="3">` or a
 * `<progress value=…>` is not a control and keeps the ordinary vnode compare.
 * The tag is compared as written, so an uppercase `h('INPUT')` is not a control.
 *
 * @param {unknown} tag
 * @returns {boolean}
 */
export function isControlTag(tag) {
	return tag === 'input' || tag === 'textarea' || tag === 'select';
}

/**
 * Re-assert every controlled value in ONE element's attrs against the live DOM.
 * mount() and patch() run it for every element once attrs and children have
 * settled (a select's options, a range's min/max); the identity short-circuit
 * runs it for a reused vnode, which has no attr or children pass of its own.
 * Anything that is not a control returns on its tag, without touching the DOM.
 *
 * @param {Node} el the vnode's live element
 * @param {ViewNode} vnode
 * @param {PuzzleView | null} owner
 */
function syncControl(el, vnode, owner) {
	const tag = vnode.tag;
	if (!isControlTag(tag)) return;
	const attrs = vnode.attrs;
	if ('value' in attrs) syncControlValue(/** @type {HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement} */ (el), attrs.value, owner);
	if (tag === 'input' && 'checked' in attrs) syncControlChecked(/** @type {HTMLInputElement} */ (el), attrs.checked, owner);
}

/**
 * Re-assert the controlled form values a vnode answers for, against the live
 * DOM, exactly as a full patch of it would. reuse() runs it for a vnode that
 * was not patched at all, and patch() ends with it.
 *
 * Every vnode answers for itself, and has nothing to do unless it is a
 * control.
 *
 * A list row also answers for every control below it. The list block collected
 * those vnodes into `controls` when it built the row (listBlock.js), so the
 * cost is O(controls), not O(row). The list is the only thing that reaches a
 * control below a child of the row that is itself reused: the patch stops at
 * that child. A control with no live element (its subtree was unmounted) is
 * skipped.
 *
 * @param {ViewNode & { controls?: ViewNode[] | null }} vnode
 * @param {PuzzleView | null} owner
 */
function reassertControls(vnode, owner) {
	if (vnode.el) syncControl(vnode.el, vnode, owner);
	const controls = vnode.controls;
	if (!controls) return;
	for (let i = 0; i < controls.length; i++) {
		const control = controls[i];
		const el = control.el ?? slotClones.get(control)?.el;
		if (el) syncControl(el, control, owner);
	}
}

/**
 * Same class + key: reuse the child instance (transferred onto newVnode). Push
 * new slot content always, and re-run the child's data() only when props
 * shallow-differ (constellation/component/COMPONENT-VIEW-MANAGER.md, "Components" — the SPEC §4 prop-reactivity rule).
 * `vnode.el` tracks the child's live root so keyed sibling moves land right.
 *
 * @param {ViewNode} oldVnode
 * @param {ViewNode} newVnode
 */
function patchComponent(oldVnode, newVnode) {
	const child = (newVnode.component = oldVnode.component);
	if (typeof __PUZZLE_HAS_CONDITIONAL_SLOT__ === 'undefined' || __PUZZLE_HAS_CONDITIONAL_SLOT__) placed(child);
	const props = propsEqual(oldVnode.props, newVnode.props, child) ? undefined : newVnode.props;
	if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
		devperfComponentPatch(child, props === undefined);
	}
	child.applyParentUpdate({ props, children: /** @type {ViewNode[]} */ (newVnode.children) });
	newVnode.el = child.element;
}

/**
 * @param {ViewNode} a
 * @param {ViewNode} b
 * @returns {boolean}
 */
function sameNode(a, b) {
	// (tag, key) identity by SameValueZero — the same comparison the keyed map in
	// patchKeyedChildren uses, so a `NaN` key matches itself (a bare `===` reads
	// NaN !== NaN and would needlessly replace the row on every render).
	//
	// Child OWNERSHIP is part of that identity: an `island` element's children are
	// third-party-owned and frozen by carrying the mounted child vnodes forward, so
	// two conditional branches sharing a tag and key but disagreeing about `island`
	// describe different subtrees, not one subtree to patch across. Patching the flip
	// would diff stale seed vnodes against DOM the island's owner has since rewritten
	// — currentTree would end up holding detached nodes and every later render would
	// corrupt further. Making the flip a REPLACEMENT unmounts and remounts cleanly in
	// both directions. Components and text vnodes never carry `island` (it is rejected
	// on components), so neither side of this test moves for them.
	//
	// Two more ownership flips, for the same reason. A `{#svg}` SEED carries STRING
	// children (innerHTML-owned, never reconciled) while authored markup carries an
	// array, so a position flipping between them is a replacement boundary in both
	// directions — patching string→array reaches patchChildren with a string and
	// throws, and array→string would overwrite via innerHTML without releasing the
	// array side's refs and `outside` listeners. And the tag `'text'` is shared by a
	// text-node vnode and the authored SVG `<text>` element (ViewNode.isText tells
	// them apart by the `value` attr): a flip pairs a DOM text node with an element
	// patch, so that too is a replacement.
	return (
		a.tag === b.tag &&
		(a.key === b.key || (a.key !== a.key && b.key !== b.key)) &&
		('island' in a.attrs) === ('island' in b.attrs) &&
		(typeof a.children === 'string') === (typeof b.children === 'string') &&
		a.isText === b.isText
	);
}

/**
 * The component prop comparator (SPEC §4's prop-reactivity rule). Shallow, by
 * strict `!==`, with key COUNT as the shape guard — every boundary
 * tests/component-prop-bailout.test.js pins is unchanged: a present-but-undefined
 * key differs from an absent one, a `NaN` prop never bails out (unlike
 * `sameNode`, which compares KEYS by SameValueZero on purpose), `+0` and `-0` do,
 * and key SETS are never compared.
 *
 * What is new (D170, record render revision) is the second test on each value:
 * a store record mutates IN PLACE, so `!==` can never see it change. A value
 * carrying a numeric RENDER_REV therefore also compares against the SNAPSHOT
 * the child wrote as its last refresh began (`child.__propRevs`), and an
 * advanced revision counts as a changed prop. That is what finally makes
 * `<TodoItem todo={todo}/>` refresh on the record's own mutations instead of
 * relying on a freshly allocated callback prop to do it by accident.
 *
 * The snapshot lives on the CHILD and is never read off the old prop object:
 * after a mutation, old and new hold the same live record, so both sides read
 * the same (already advanced) revision. A change to a RELATED record or to a
 * computed getter's inputs still requires the child to query in its own data()
 * — the idiom FLOW-REACTIVITY documents.
 *
 * @param {Record<string, any>} a the props applied last
 * @param {Record<string, any>} b the incoming props
 * @param {PuzzleView} child the instance holding the revision snapshot
 * @returns {boolean}
 */
export function propsEqual(a, b, child) {
	if (!a || !b) return a === b;
	const same = a === b;
	const ak = Object.keys(a);
	if (!same && ak.length !== Object.keys(b).length) return false;
	const revs = child.__propRevs;
	for (const k of ak) {
		const v = b[k];
		if (!same && a[k] !== v) return false;
		// Records are objects; the typeof test keeps the Symbol lookup off
		// primitives and callbacks, which are the other props a list row hands down.
		if (v !== null && typeof v === 'object') {
			const rev = v[RENDER_REV];
			if (typeof rev === 'number' && rev !== revs?.[k]) return false;
		}
	}
	return true;
}

/**
 * Give a view that starts a deferred leave (unmount), and every view inside
 * it, copies of its slot content and its tree.
 *
 * The tree outlives this pass and can hold slot content its caller keeps (a
 * list row, a static cache). The next mount of those vnodes overwrites their
 * links, so the teardown at the end of the leave must read copies. A vnode
 * reached twice (in a tree, and in the slot content of a view inside it) gets
 * one copy, so a view inside the tree that renders again patches copies
 * against copies.
 *
 * @param {ViewManager} vm the view's manager
 * @param {Map<ViewNode, ViewNode>} copies every copy this leave has made
 */
export function ownTree(vm, copies) {
	/** @param {ViewNode} vnode */
	const own = (vnode) => {
		let copy = copies.get(vnode);
		if (!copy) {
			// The next mount may have come first in this pass (keepOutgoing).
			copies.set(vnode, (copy = linked(outgoing !== null ? outgoingOf(vnode) : vnode)));
			if (typeof copy.children !== 'string') copy.children = copy.children.map(own);
			copy.component?.__own(copies);
		}
		return copy;
	};
	vm.slotChildren = vm.slotChildren.map(own);
	vm.currentTree &&= own(vm.currentTree);
}

// A selection swap also destroys descendants whose rendered root is another
// component. Carry synchronous teardown through their own ViewManager.clear().
let immediateUnmount = false;

/**
 * Removing an element vnode detaches one DOM node, but component instances
 * anywhere in the subtree still hold store subscriptions and lifecycle state —
 * destroy them all, not just a top-level component vnode.
 *
 * @param {ViewNode} vnode
 * @param {boolean} [immediate] bypass leave animations for a dynamic selection swap
 */
function unmount(vnode, immediate = false) {
	if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) && immediate) {
		const previous = immediateUnmount;
		immediateUnmount = true;
		try { return unmount(vnode); }
		finally { immediateUnmount = previous; }
	}
	if (outgoing !== null) vnode = outgoingOf(vnode);
	if ((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) &&
		vnode.tag === COMPONENT_SLOT_TAG) {
		return unmountComponentSlot(vnode, unmount);
	}
	if (
		(typeof __PUZZLE_HAS_RAW_HTML__ === 'undefined' || __PUZZLE_HAS_RAW_HTML__) &&
		vnode.tag === HTML_TAG
	) {
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
			if (vnode.el?.parentNode) devperfMutation();
		}
		return unmountHtml(vnode);
	}
	if (vnode.tag === PORTAL_TAG) {
		if (typeof __PUZZLE_HAS_PORTAL__ === 'undefined' || __PUZZLE_HAS_PORTAL__)
			return unmountPortal(vnode, unmount);
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
			if (vnode.el?.parentNode) devperfMutation();
		}
		vnode.el?.remove();
		return;
	}
	if (vnode.isComponent) {
		const child = vnode.component;
		if ((typeof __PUZZLE_HAS_CONDITIONAL_SLOT__ === 'undefined' || __PUZZLE_HAS_CONDITIONAL_SLOT__) && child && parkRetained(child)) return;
		// A component vnode that never got as far as an instance, holding only a
		// comment placeholder: the takeoverFailed path in mountComponent returns
		// before constructing a child, so `component` is still null. No instance to
		// destroy — just drop the placeholder node so it doesn't linger in the DOM.
		//
		// NOT the first-mount-failure case. mountComponent assigns `vnode.component`
		// before it ever calls mount(), and its rejection handler clears
		// `vnode.instance` (the Router-preloaded pin) — never `component` — so a
		// failed mount arrives here with a DESTROYED instance and takes the
		// isDestroyed branch below.
		if (!child) {
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
				if (vnode.el?.parentNode) devperfMutation();
			}
			vnode.el?.remove();
			return;
		}
		// A failed position is represented by its destroyed original instance. A
		// parent removal destroys the fresh error view and its marker exactly once.
		if (child.isDestroyed) {
			child.destroy();
			vnode.el?.remove();
			return;
		}
		// LEAVE animation (constellation/doc/DOC-SPEC.md §12): when the leaving
		// instance declares `animations.out`, defer DOM removal + destroy() until
		// the out-animation finishes (destroyAnimated). The element stays in place
		// meanwhile — siblings patch AROUND it: keyed moves are decided from old
		// positions, never DOM neighbours (inPlace), and it is never used as an
		// insertBefore reference (refs come only from newChildren). Best-effort
		// edges: during a GENUINE reorder concurrent with a leave, survivors order
		// correctly but the leaver's resting spot among them is unspecified; a newly
		// mounted sibling inserts relative to survivors and may land before or after
		// a leaver. Pure removals keep the leaver exactly in place. Declaring
		// NEITHER an out-animation nor a hide hook keeps the original synchronous,
		// instant destroy() — zero behaviour change (the whole existing suite is the
		// regression net). Declaring a hide hook WITHOUT an animation still routes
		// through destroyAnimated(), because viewWillHide()/viewDidHide() are
		// lifecycle, not animation callbacks (D28): they fire in order with
		// zero-duration semantics, exactly as the router's teardown already fires
		// them. Nothing else changes for that view — playOut() with no `out` spec
		// awaits no animation, so the hooks and destroy() land in the same order.
		//
		// The leave path is gated on a COMPLETED mount (D28): a child removed while
		// its async data() was still pending never fired mounted()/viewDidShow(), so
		// it has no departure to announce and no shown state to animate away. It
		// takes the instant, synchronous destroy() — 0.6.0's behaviour, and the
		// timing every non-animating removal already has. playOut() carries the same
		// rule for the router's leave paths, which never come through here.
		if (!((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) && immediateUnmount) &&
			child.__isMounted && (child.animations?.out || child.__hasHideHooks)) {
			child.__own(new Map());
			child.destroyAnimated();
		} else {
			child.destroy();
		}
		// Drop the links to the instance this vnode just gave up (D170, identity
		// short-circuit). A vnode is not single-use: the same object can come
		// back from a list block or a static cache and be MOUNTED
		// again, and mountComponent must then construct a fresh instance rather
		// than adopt the destroyed one it carried out. Nulling here is the cheap
		// half of that contract (the destroyed-instance guard in mountComponent is
		// the half that also covers a vnode nothing unmounted).
		//
		// Deliberately NOT done on the two branches above: the instance-less
		// takeoverFailed placeholder has nothing to null, and the `isDestroyed`
		// branch is a FAILED position whose destroyed instance is the D115 record of
		// what happened there. patch()'s recovery arms (`dead?.isDestroyed &&
		// dead.__hasErrorReplacement?.()`, and the `__failedPlaceholder` branch)
		// read `oldVnode.component` on a vnode that is still IN the tree after a
		// failed mount — nothing unmounted it — so they never see these nulls.
		vnode.component = null;
		vnode.instance = null;
		return;
	}
	releaseSubtree(vnode);
	if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
		if (vnode.el?.parentNode) devperfMutation();
	}
	vnode.el?.remove();
}

/**
 * Tear down an element vnode subtree that is being removed: fire element-ref
 * removals (v1.39, D72), detach `outside`-modifier document listeners (v1.52,
 * D86), and synchronously destroy every nested component instance
 * (constellation/doc/DOC-SPEC.md §12 — only the directly-removed component vnode
 * animates its leave; descendants tear down instantly with their ancestor).
 *
 * Centralizing here means refs null for EVERY removal shape that flows through
 * unmount(): a direct removal ({#if} toggling off), a parent-subtree removal
 * (this walk descends), a keyed list-row removal, and a full view destroy
 * (#vm.clear() → unmount(currentTree)). The ref-null is fired for `vnode` itself
 * (the island element included — island freezes children, not the element) before
 * recursing; the guard in the ref setter keeps a concurrent remount safe.
 * Component children are NOT descended into for refs: a component owns its own
 * subtree's refs and fires them through its own destroy() → #vm.clear().
 *
 * @param {ViewNode} vnode
 */
function releaseSubtree(vnode) {
	const ref = vnode.attrs.ref;
	if (typeof ref === 'function') ref(null, vnode.el);
	// `outside` (D86): the listener lives on DOCUMENT, so discarding the element
	// does NOT detach it — sweep this element's outside-flagged LISTENERS entries
	// here, the walk that already covers every removal shape (conditional toggle,
	// keyed-row removal, parent-subtree teardown, full view destroy). Plain
	// element listeners die with the element and need no sweep. The map is the
	// authoritative record of what is attached; skip the '\x00once' spent flags.
	// The substring test is exact: modifiers are a closed set the parser checks,
	// and only `outside` starts with "outside".
	const listeners = /** @type {ListenerHost | null} */ (vnode.el)?.[LISTENERS];
	if (listeners) {
		for (const key in listeners) {
			if (!key.includes(':outside') || key.endsWith(ONCE_SPENT)) continue;
			document.removeEventListener(key.slice(1, key.indexOf(':')), listeners[key], OUTSIDE_OPTS);
			delete listeners[key];
			delete listeners[key + ONCE_SPENT];
		}
	}
	// Inline-SVG seed (v1.14, D46): string children are inert markup, never vnodes
	// — no refs or component instances hide inside them.
	if (typeof vnode.children === 'string') return;
	for (const child of vnode.children) releaseNode(outgoing !== null ? outgoingOf(child) : child);
}

/**
 * Release what one vnode of a removed tree holds beyond its own DOM: a portal's
 * teleported range, a component instance, or an element's subtree.
 *
 * @param {ViewNode} vnode
 */
function releaseNode(vnode) {
	// A portal inside a removed subtree: its teleported children live in the
	// outlet, so the ancestor's el.remove() reaches neither their DOM nor their
	// instances — tear the whole portal down explicitly.
	if (vnode.tag === PORTAL_TAG) {
		if (typeof __PUZZLE_HAS_PORTAL__ === 'undefined' || __PUZZLE_HAS_PORTAL__)
			unmountPortal(vnode, unmount);
	} else if (vnode.isComponent) (typeof __PUZZLE_HAS_CONDITIONAL_SLOT__ === 'undefined' || __PUZZLE_HAS_CONDITIONAL_SLOT__) ? release(vnode.component) : vnode.component?.destroy();
	else if (!vnode.isText) releaseSubtree(vnode);
}

/**
 * Release the non-DOM resources held by the vnode trees of a render that threw
 * partway (ViewManager.aborted) — both trees of an aborted patch, or the single
 * incoming tree of an aborted FIRST mount, which nothing else can reach at all
 * (currentTree is still null, so clear()'s unmount walk covers nothing).
 * The DOM is cleared separately, by range
 * removal, because these trees no longer describe where anything IS — but they are
 * still the only record of WHAT exists: nested component instances (and their store
 * subscriptions), element refs (D72), `outside` listeners parked on document (D86),
 * and portaled content living in the outlet. Raw node removal releases none of it,
	 * and once the manager adopts the error view nothing can reach these trees again.
 *
 * Both trees are walked because the aborted patch may have mounted components from
 * the incoming tree while leaving the outgoing tree's components live. An instance
 * carried across by patchComponent is reached twice; destroy() is idempotent
 * (#destroyed guard), the ref setters are removal-guarded, and the listener sweep
 * deletes the keys it detaches, so the second visit is a no-op.
 *
 * This runs on an already-failing path, so the guard is per TREE, not per node: one
 * tree's release throwing must not cost the OTHER tree its release, and neither may
 * stop the error view from mounting. Inside a tree the walk is deliberately
 * unguarded, because nothing it reaches is user code in a compiled app: ref setters
 * are the framework's own __ref closures (a Map lookup and an assignment), and
 * destroy() already contains the one user hook it fires, destroyed() (D118). Per-node
 * try/catch would buy nothing and cost bytes on a walk that also runs on every
 * ordinary removal. A hand-written render tree can still throw mid-walk; it forfeits
 * the rest of THAT tree's release, and the error view mounts regardless.
 *
 * @param {ViewNode[]} trees
 */
function releaseAborted(trees) {
	for (const tree of trees) {
		try {
			releaseNode(tree);
		} catch (err) {
			console.error('[puzzle] releasing an aborted render failed:', err);
		}
	}
}

/**
 * @param {Element} el the persisting element
 * @param {string} tag its vnode tag, which says whether it is a control
 * @param {Record<string, any>} oldAttrs
 * @param {Record<string, any>} newAttrs
 * @param {PuzzleView | null} [owner]
 */
function patchAttrs(el, tag, oldAttrs, newAttrs, owner = null) {
	for (const name in newAttrs) {
		const value = newAttrs[name];
		// Element ref (v1.39, D72): the element PERSISTS through this patch. The
		// normal case is a cached setter identical on both sides (===) → nothing to
		// do; the ref already points at this el. Only a DIFFERING ref value (a
		// hand-written render, not the compiler) rebinds: release the old, capture
		// the new. setAttr never touches `ref`, so it is handled entirely here.
		if (name === 'ref') {
			const old = oldAttrs.ref;
			if (old !== value) {
				if (typeof old === 'function') old(null, el);
				if (typeof value === 'function') value(el);
			}
			continue;
		}
		// A control's `value` (input/textarea) and `checked` (input) compare against
		// the LIVE DOM, not the old vnode (see syncControlValue). syncControl at the
		// end of patch() checks them again after children, but an island returns
		// before it, so this pass must not skip them. Skipping them would also move
		// the write after the element's other attrs, which shows (a radio's `checked`
		// against a `name` patched in the same pass). A <select>'s `value` takes the
		// generic path; it is re-asserted once its options have patched.
		if (name === 'value' && (tag === 'input' || tag === 'textarea')) {
			syncControlValue(/** @type {HTMLInputElement | HTMLTextAreaElement} */ (el), value, owner);
		} else if (name === 'checked' && tag === 'input') {
			syncControlChecked(/** @type {HTMLInputElement} */ (el), value, owner);
		} else if (oldAttrs[name] !== value) {
			setAttr(el, name, value, owner);
		}
	}
	for (const name in oldAttrs) {
		if (name in newAttrs) continue;
		// A persisting element dropping its `ref` (hand-written render — the compiler
		// emits ref statically) releases it: fire null so this.refs[name] clears.
		if (name === 'ref') {
			const old = oldAttrs.ref;
			if (typeof old === 'function') old(null, el);
		} else {
			removeAttr(el, name);
		}
	}
}

/**
 * Children reconciliation. If any child on either side carries a key, keyed
 * nodes are matched by (tag, key) and their DOM moved into position;
 * everything else falls back to index alignment.
 *
 * One unkeyed shape takes the keyed path too. A cached vnode (D170:
 * `this.__c[n]`, a row's `s.c[n]`) is the SAME object in both lists, and index
 * pairing assumes it stays at its index. A variable-length unkeyed run before it
 * (an unkeyed `{#for}`, slot content) shifts it, and pairing by index would then
 * patch another old vnode INTO it and unmount it as a leftover — the one live
 * element it describes. A fresh vnode has no `el`, so a mounted one at a
 * different index is the only sign; the keyed path pairs it with itself and
 * moves it.
 *
 * @param {Node} el the parent (an element, or a portal's outlet)
 * @param {ViewNode[]} oldChildren
 * @param {ViewNode[]} newChildren
 * @param {object} ctx
 * @param {PuzzleView | null} owner
 * @param {Node | null} [tail] the insertion ref for appended children
 */
function patchChildren(el, oldChildren, newChildren, ctx, owner, tail = null) {
	const n = Math.max(oldChildren.length, newChildren.length);
	for (let i = 0; i < n; i++) {
		const old = oldChildren[i];
		const child = newChildren[i];
		if (old?.key != null || child?.key != null || (child?.el != null && child !== old)) {
			patchKeyedChildren(el, oldChildren, newChildren, ctx, owner, tail);
			return;
		}
	}
	patchIndexedChildren(el, oldChildren, newChildren, ctx, owner, tail);
}

// `tail` is the insertion reference for children appended at the END of the
// list. Null (every ordinary element parent) appends to the parent; a portal
// passes its range's closing comment so teleported children stay inside their
// own bracketed span of the shared outlet.
/**
 * @param {Node} el
 * @param {ViewNode[]} oldChildren
 * @param {ViewNode[]} newChildren
 * @param {object} ctx
 * @param {PuzzleView | null} owner
 * @param {Node | null} [tail]
 */
function patchIndexedChildren(el, oldChildren, newChildren, ctx, owner, tail = null) {
	const common = Math.min(oldChildren.length, newChildren.length);
	for (let i = 0; i < common; i++) {
		patch(oldChildren[i], newChildren[i], el, ctx, owner);
	}
	for (let i = common; i < newChildren.length; i++) {
		mount(newChildren[i], el, tail, ctx, owner);
	}
	for (let i = common; i < oldChildren.length; i++) {
		if (
			(typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) &&
			oldChildren[i].isComponent &&
			oldChildren[i].component?.animations?.out
		) {
			warnUnkeyedOutAnimation();
		}
		unmount(oldChildren[i]);
	}
}

let warnedUnkeyedOutAnimation = false;
function warnUnkeyedOutAnimation() {
	if (warnedUnkeyedOutAnimation) return;
	warnedUnkeyedOutAnimation = true;
	console.warn(
		'[puzzle] out animations in an unkeyed list can misorder siblings — ' +
			'give the list items key attributes'
	);
}

// Two siblings with the SAME tag and SAME key are one identity to the patcher.
// The DOM stays right (each old child is claimed once, see patchKeyedChildren),
// but which twin keeps which element is down to order, so rows sharing a key can
// trade elements, component state and focus, or mount again: the key map holds
// only the last twin, so a row that stayed can be unmounted and mounted fresh
// (its exit animation plays, destroyed()/mounted() run, local state is lost).
// Dev-only (the call site is behind the __PUZZLE_DEV__ probe, so production
// tree-shakes this and its state away), and warns at most once per session — a
// bounded global, like animate.js's malformed-spec warning.
let warnedDuplicateKey = false;
/** @param {unknown} key */
function warnDuplicateKey(key) {
	if (warnedDuplicateKey) return;
	warnedDuplicateKey = true;
	console.warn(
		`[puzzle] duplicate key ${JSON.stringify(key)} among keyed siblings — keyed children of one ` +
			'element share one key space, so two {#for} loops side by side can collide (range rows all ' +
			'key 1, 2, 3…). The DOM stays right, but rows sharing a key can trade elements, component ' +
			'state and focus, or mount again. Give one loop its own keys ' +
			"({#for 1...count, n}<span key={ 'off' + n }>) or wrap each loop in its own element."
	);
}

// D89's usage scan reads .pzl source only — the project's and declaring
// packages' — and the build fails on any compiled .pzl it did not read that
// needs flip. A `flip` attr can still arrive from code no .pzl compile saw
// (pre-compiled component JavaScript, a hand-built vnode): the define lands
// false, flip.js tree-shakes out, and the reorder animation silently never
// plays. This is the dev-only, once-per-session warning for that case.
let warnedFlipCompiledOut = false;
function warnFlipCompiledOut() {
	if (warnedFlipCompiledOut) return;
	warnedFlipCompiledOut = true;
	console.warn(
		'[puzzle] a `flip` attribute is present at runtime, but flip support was compiled out — ' +
			'the build scan found no `flip` written in a template, so the reorder animation will not play. ' +
			'Write `flip` directly on the row in the template: it is not detected inside a `{...spread}` ' +
			'or in pre-compiled component JavaScript.'
	);
}

// Same false-negative posture as flip: a vnode from code no .pzl compile saw is
// outside the usage scan, so a Portal vnode can still arrive after
// __PUZZLE_HAS_PORTAL__ was baked false. Warn once in development; mount() keeps
// an inert placeholder so production never throws.
let warnedPortalCompiledOut = false;
function warnPortalCompiledOut() {
	if (warnedPortalCompiledOut) return;
	warnedPortalCompiledOut = true;
	console.warn(
		'[puzzle] a `<Portal>` vnode is present at runtime, but Portal support was compiled out — ' +
			'the build scan found no `<Portal>` in the .pzl source it reads (the project and installed ' +
			'packages that declare @magic-spells/puzzle), so the portal content will not render. ' +
			'Pre-compiled component JavaScript is not scanned: import the .pzl source, or remove the vnode.'
	);
}

/**
 * Keyed identity is the pair (tag, key), with BOTH sides compared by native
 * SameValueZero — never string concatenation. Partition by raw `tag` (a
 * component's class object by identity, an element's tag string) into a nested
 * Map keyed by the raw `key`. This keeps distinct-type keys distinct (`1` vs
 * `"1"`, `true` vs `"true"`), lets `NaN` self-match (SameValueZero), and never
 * stringifies a component tag to its class source. Old `tag + '\x00' + key`
 * concatenation collapsed all of these, unmounting a live row and aliasing two
 * logical rows onto one DOM node while falsely warning about duplicate keys.
 *
 * @param {ViewNode[]} children
 * @returns {Map<unknown, Map<unknown, number>>} tag -> Map<rawKey, index>
 */
function keyIndex(children) {
	const byTag = new Map();
	for (let i = 0; i < children.length; i++) {
		const { tag, key } = children[i];
		if (key == null) continue;
		let byKey = byTag.get(tag);
		if (!byKey) byTag.set(tag, (byKey = new Map()));
		byKey.set(key, i);
	}
	return byTag;
}

/**
 * @param {Node} el
 * @param {ViewNode[]} oldChildren
 * @param {ViewNode[]} newChildren
 * @param {object} ctx
 * @param {PuzzleView | null} owner
 * @param {Node | null} [tail]
 */
function patchKeyedChildren(el, oldChildren, newChildren, ctx, owner, tail = null) {
	// Checked before anything else, so a pass that ends early still warns.
	if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
		// tag -> Set<rawKey>, the partition keyIndex uses
		const seen = new Map();
		for (const { tag, key } of newChildren) {
			if (key == null) continue;
			let keys = seen.get(tag);
			if (!keys) seen.set(tag, (keys = new Set()));
			if (keys.has(key)) warnDuplicateKey(key);
			else keys.add(key);
		}
	}

	// Nothing moved: the same number of children, and each one is the same object
	// as last render or a rebuilt vnode in its old place. That needs no pairing,
	// no key map and no move pass. Each child is patched against the old child at
	// its own index, back to front, the order the last pass below patches in.
	//
	// The first loop only reads shape, so a mismatch found late leaves nothing
	// patched. What a child needs is asked at its own turn in the second loop:
	// patching one child can change another (an afterUpdate() that flushes the
	// store can destroy a sibling). A move, an insert, a removal or a `flip` row
	// (rows below one that grew must animate) takes the full path.
	if (oldChildren.length === newChildren.length) {
		let i = newChildren.length;
		while (i--) {
			const old = oldChildren[i];
			const child = newChildren[i];
			// A different vnode with an `el` is a mounted one off its old place: it
			// moved, as the `shifted` test below reads it.
			if (
				'flip' in child.attrs ||
				(old !== child && (old.key !== child.key || old.tag !== child.tag || child.el != null))
			) {
				break;
			}
		}
		if (i < 0) {
			for (i = newChildren.length; i--; ) patch(oldChildren[i], newChildren[i], el, ctx, owner);
			return;
		}
	}

	/** @type {Map<unknown, Map<unknown, number>> | null} */
	let oldKeyed = null;
	let offset = 0; // old index - new index of the last keyed pair
	let cursor = 0; // where the scan for the next old unkeyed child resumes
	let shifted = false;
	/** @type {Set<ViewNode> | null} */
	let reused = null;
	// FLIP fast path (D85): one property check per new child during the pairing
	// map we already run. Lists without any `flip` attr never call into flip.js
	// — zero measurements, zero extra passes.
	//
	// Build-time gate (D89): the two touchpoints that REFERENCE flip.js — the
	// beginFlip and playFlip calls below — are wrapped in the inline
	// `typeof __PUZZLE_HAS_FLIP__ …` probe. When the compiler proves no template
	// uses a `flip` attr it defines the flag false; MinifySyntax folds both probes
	// to dead branches, `beginFlip`/`playFlip` go unreferenced, and flip.js
	// tree-shakes out entirely. Undefined (vitest / no-compiler) ⇒ probe is true,
	// so behavior is identical. The probe MUST be inlined at each site — a named
	// const or helper is not constant-propagated by esbuild and would keep the
	// import alive.
	//
	// The detection below is deliberately NOT probe-wrapped: it references no
	// import, so gating it buys no tree-shaking — only skipping one `in` check per
	// child, which is exactly the check that already runs today. Leaving it bare
	// keeps the hot pairing loop readable at zero cost.
	let hasFlip = false;

	// First pass: pair every new child with its old counterpart's index (-1: none).
	// A keyed child first tries the old child at its own index plus `offset`, where
	// an unmoved row is. That check's `===` accepts only keys the maps' SameValueZero
	// also equates (a NaN key just misses), though with a duplicate key it takes the
	// twin at that index where the map holds the last; only a miss builds and reads
	// keyIndex's maps.
	/**
	 * @param {ViewNode} newChild
	 * @param {number} i
	 * @returns {number}
	 */
	const pairChild = (newChild, i) => {
		if (!hasFlip && 'flip' in newChild.attrs) hasFlip = true;
		if (newChild.key != null) {
			const old = oldChildren[i + offset];
			const at =
				old?.key === newChild.key && old.tag === newChild.tag
					? i + offset
					: ((oldKeyed ??= keyIndex(oldChildren)).get(newChild.tag)?.get(newChild.key) ?? -1);
			if (at >= 0) offset = at - i;
			return at;
		}
		// unkeyed: consume the next old unkeyed node POSITIONALLY, regardless of tag
		// (same alignment as the indexed path). patch() handles a tag mismatch by
		// replacing — the correct semantic. Requiring a tag match here mis-paired
		// every later unkeyed sibling whenever an earlier one changed tag or
		// disappeared (e.g. a conditional's placeholder ↔ real element swap, or a
		// dropped sibling above a stable one): the index never advanced past the
		// mismatch, so the survivor paired against the wrong old node and got torn down.
		if (reused?.has(newChild)) return oldChildren.indexOf(newChild);
		const n = oldChildren.length;
		while (cursor < n && (oldChildren[cursor].key != null || reused?.has(oldChildren[cursor]))) cursor++;
		if (newChild.el != null && newChild !== oldChildren[cursor]) shifted = true;
		return cursor < n ? cursor++ : -1;
	};
	let pos = newChildren.map(pairChild);

	// A cached unkeyed vnode (D170) that moved to another unkeyed index is the
	// same object as an old child, so positional pairing just handed it to a
	// DIFFERENT old node — see patchChildren. Pair again: every new child
	// that is also an old one pairs with itself, and the rest consume the old
	// nodes nothing reused, still positionally. The move pass below then puts
	// each in place. Reached only when a mounted vnode sat off its positional
	// partner, so an ordinary pass pays one test per unkeyed child.
	if (shifted) {
		const old = new Set(oldChildren);
		reused = new Set(newChildren.filter((c) => c.key == null && old.has(c)));
		cursor = offset = 0;
		pos = newChildren.map(pairChild);
	}

	// Each old child is claimed once. Keyed children of one element share one key
	// space, so two new rows can pair with the same old child (two `{#for}` loops
	// side by side, whose range rows all key 1, 2, 3…): the first claim keeps the
	// element and a repeat mounts fresh, so one element is never patched into two
	// rows. `gone` is the ledger of claims, so a claim on a slot it already cleared
	// is a repeat. Marked before FLIP pairs old elements with rows; what is left
	// unmounts after FLIP's First measure.
	const gone = oldChildren.slice();
	pos.forEach((at, i) => {
		if (at >= 0) {
			if (gone[at]) gone[at] = null;
			else pos[i] = -1;
		}
	});

	// FLIP First-measure (D85): retained `flip` rows record their pre-patch
	// rects NOW — before removals reflow the survivors and before the move pass.
	// beginFlip bails candidate-free / reduced-motion / no-WAAPI lists before
	// any measurement.
	const flip =
		(typeof __PUZZLE_HAS_FLIP__ === 'undefined' || __PUZZLE_HAS_FLIP__) && hasFlip
			? beginFlip(newChildren.map((child, i) => [oldChildren[pos[i]], child]))
			: null;
	// Dev-only diagnostic for the compiled-out-but-present case (see the helper).
	// The __PUZZLE_DEV__ probe folds this whole branch dead in production, so the
	// helper goes unreferenced and minifies away with it.
	if (
		(typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) &&
		typeof __PUZZLE_HAS_FLIP__ !== 'undefined' &&
		!__PUZZLE_HAS_FLIP__ &&
		hasFlip
	) {
		warnFlipCompiledOut();
	}

	// Remove old children that found no new counterpart
	for (const child of gone) if (child) unmount(child);

	// Last pass: patch/mount and move into position, back to front so the
	// insertBefore reference (the next new child's el) is always final. Only a
	// kept child off the longest run still in old order moves (see inPlace).
	const stay = inPlace(pos);
	let ref = tail;
	for (let i = pos.length - 1; i >= 0; i--) {
		const newChild = newChildren[i];
		if (pos[i] >= 0) {
			patch(oldChildren[pos[i]], newChild, el, ctx, owner);
			if (stay && !stay.has(i)) {
				const end = lastNode(newChild);
				if (((typeof __PUZZLE_HAS_COMPONENT_SLOT__ === 'undefined' || __PUZZLE_HAS_COMPONENT_SLOT__) ||
					(typeof __PUZZLE_HAS_RAW_HTML__ === 'undefined' || __PUZZLE_HAS_RAW_HTML__)) &&
					end !== newChild.el) {
					moveComponentSlot(el, newChild, ref, end);
				} else {
					el.insertBefore(newChild.el, ref);
				}
				if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
					devperfMutation();
				}
			}
		} else {
			mount(newChild, el, ref, ctx, owner);
		}
		ref = newChild.el;
	}

	// FLIP Last + Play (D85): every retained element is patched and in final
	// position — measure again and animate the moved rows from where they were.
	if ((typeof __PUZZLE_HAS_FLIP__ === 'undefined' || __PUZZLE_HAS_FLIP__) && flip) playFlip(flip);
}

/**
 * The kept children a keyed pass leaves where they are, by new index, read from
 * each one's old index: null when every kept child is still in old order (the
 * common render, one forward scan), else the longest run already in old order
 * (LIS by binary search). Moves are decided from old positions, never DOM
 * neighbours, so a leaving element or a foreign sibling cannot cause one — and
 * a swap across other rows costs two moves, an adjacent swap or a row lifted k
 * places one.
 * Scanned right to left, so a tie keeps the row later in the old order (the
 * earlier one in the new order): a row moved one place re-inserts the same
 * row the old neighbour check did.
 *
 * @param {number[]} pos each new child's old index, -1 for a new one
 * @returns {Set<number> | null}
 */
function inPlace(pos) {
	let p = 0;
	for (const at of pos) if (at >= 0 && (p = at < p ? -1 : at) < 0) break;
	if (p >= 0) return null;
	/** @type {number[]} */
	const tails = [];
	/** @type {number[]} */
	const prev = [];
	for (let i = pos.length - 1; i >= 0; i--) {
		const x = pos[i];
		if (x < 0) continue;
		let lo = 0, hi = tails.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (pos[tails[mid]] > x) lo = mid + 1;
			else hi = mid;
		}
		prev[i] = tails[lo - 1];
		tails[lo] = i;
	}
	const stay = new Set();
	for (let i = tails.at(-1); i !== undefined; i = prev[i]) stay.add(i);
	return stay;
}

// ---- attributes / properties / listeners --------------------------------------

/**
 * @param {ListenerHost} el
 * @param {string} name the attr name ('@event…' for a listener)
 * @param {any} value the template's value — any type, a handler for a listener
 * @param {PuzzleView | null} [owner]
 */
function setAttr(el, name, value, owner = null) {
	// D150: codegen escapes a literal @-prefixed attribute from {#raw} as an
	// impossible-in-source `@@name` vnode key so it cannot enter the listener path.
	if (
		(typeof __PUZZLE_HAS_RAW_AT__ === 'undefined' || __PUZZLE_HAS_RAW_AT__) &&
		name.startsWith('@@')
	) {
		setLiteralAtAttr(el, name.slice(1), value === true ? '' : stringify(value));
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) devperfMutation();
		return;
	}
	// `key`, `island` (D44), `ref` (D72), and `flip` (D85) are framework
	// directives, never DOM markup — the ref setter is invoked by
	// mount()/patchAttrs, and flip by patchKeyedChildren, not written here.
	if (name === 'key' || name === 'island' || name === 'ref' || name === 'flip') return;

	if (name.startsWith('@')) {
		// A plain '@event' (no modifiers) stores its handler on the element under
		// its own attr name and attaches the one shared `plainListener`, which looks
		// the handler up when the event fires. A changed handler is a property
		// write; only the first bind and the null toggle touch addEventListener.
		if (!name.includes(':')) {
			const host = /** @type {any} */ (el);
			// PROTOTYPE B: a plain @click is delegated to one document listener.
			const delegated = name === '@click';
			if (typeof value === 'function') {
				if (!host[name]) {
					if (!delegated) el.addEventListener(name.slice(1), plainListener);
					else if (!clickDelegated) {
						clickDelegated = true;
						document.addEventListener('click', clickRoot);
					}
				}
				host[name] = value;
				host[OWNER] = owner;
			} else if (host[name]) {
				if (!delegated) el.removeEventListener(name.slice(1), plainListener);
				host[name] = null;
			}
			return;
		}
		// '@event' or '@event:mod:mod' (event modifiers). The bare event drives
		// addEventListener; the LISTENERS map keys by the FULL modified name so a
		// plain and a modified binding on the same event never collide.
		const [event, ...mods] = name.slice(1).split(':');
		// `outside` (D86): the listener lives on document, CAPTURE phase — capture
		// so an unrelated bubble-phase stopPropagation can't swallow the event, and
		// so a panel mounted synchronously mid-dispatch attaches AFTER document's
		// capture phase already passed (the open interaction can't instantly close
		// it). The element only anchors the containment gate (withModifiers).
		// `passive`/`capture` (D187) are native listener options, compiled out
		// when no template writes either. The probe stays inline in each condition:
		// hoisted into a local, the minifier keeps both branches.
		const target = mods.includes('outside') ? document : el;
		const capture =
			target !== el ||
			((typeof __PUZZLE_HAS_LISTENER_OPTIONS__ === 'undefined' || __PUZZLE_HAS_LISTENER_OPTIONS__) &&
				mods.includes('capture'));
		const opts =
			(typeof __PUZZLE_HAS_LISTENER_OPTIONS__ === 'undefined' || __PUZZLE_HAS_LISTENER_OPTIONS__) &&
			mods.includes('passive')
				? { capture, passive: true }
				: capture
					? OUTSIDE_OPTS
					: undefined;
		const listeners = (el[LISTENERS] ??= {});
		detachListener(el, name, event, mods, listeners);
		if (typeof value === 'function') {
			// A spent once-binding survives fresh handler closures across patches
			// (D38). Its listener detached when it fired, so do not resurrect it.
			if (mods.includes('once') && listeners[name + ONCE_SPENT]) return;
			// An outside binding always wraps (mods is non-empty by construction —
			// 'outside' itself is a modifier), so the gate below never needs a
			// separate no-other-mods path.
			// D146: an event handler re-enters the owning view from the event loop,
			// which may be INSIDE a suspended prepared data()'s window. Run it with
			// the destination eval scope fenced off so `this.params`/`this.route`
			// report the committed route — a handler writing `{ orgId: this.params.id }`
			// must not write against a navigation that has not landed (and may never).
			// The fence wraps the modifier chain too; those are framework steps and
			// read no route state, so the ordering in withModifiers is unaffected.
			const bound =
				typeof owner?.__withCommittedScope === 'function'
					? (/** @type {Event} */ event) => owner.__withCommittedScope(() => value(event))
					: value;
			const handler = withModifiers(name, event, mods, bound, listeners, el);
			target.addEventListener(event, handler, opts);
			listeners[name] = handler;
		} else {
			// Value nulled via an inline-if — the listener is actually REMOVED, so drop
			// the once-spent marker too (D38); leaving it would suppress a later re-add.
			delete listeners[name];
			delete listeners[name + ONCE_SPENT];
		}
		return;
	}

	if (PROPS.has(name)) {
		// The attribute NAME rides along as the diagnostic label, exactly as the
		// removal path below passes it: display.js dedups its undefined-value warning
		// by label, so an unlabeled `<input value={ missing }>` both warned as a
		// nameless "undefined template value" and collapsed into the same '' key as
		// every other unlabeled site — only the first of them ever warned.
		/** @type {any} */ (el)[name] = name === 'value' ? stringify(value, name, ' ') : Boolean(value);
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
			devperfMutation();
		// keep boolean ATTRIBUTES coherent for CSS selectors like [disabled]
		if (name !== 'value') {
			if (value) el.setAttribute(name, '');
			else el.removeAttribute(name);
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
				devperfMutation();
		}
		return;
	}

	if (
		value === false ||
		value == null ||
		(typeof value === 'object' && !Array.isArray(value))
	) {
		// `false`, `null`, `undefined` and an object (D173 V9) omit the attribute,
		// but an undefined or object binding still gets the shared display policy's
		// development diagnostic. The RESULT is discarded — the call exists only for
		// that warning — so the probe leads and production pays nothing per omitted
		// attribute. The attribute NAME rides along as the label: display.js dedups
		// warnings by label, so without it every brace-only undefined in the app
		// collapsed into the one '' key and only the first ever warned.
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
			if (value !== false && value !== null) stringify(value, name);
		}
		el.removeAttribute(name);
	} else {
		// `true` writes the attribute empty; a list joins with spaces (V9).
		el.setAttribute(name, value === true ? '' : stringify(value, 0, ' '));
	}
	if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
		devperfMutation();
}

// The HTML parser accepts @-prefixed attribute names, but setAttribute() rejects
// them as invalid XML Names. Parse the NAME once into an Attr node, then attach
// it; subsequent patches can update Attr.value directly (D150).
/**
 * @param {Element} el
 * @param {string} name the literal attribute name (one leading '@')
 * @param {string} value
 */
function setLiteralAtAttr(el, name, value) {
	const existing = el.getAttributeNode(name);
	if (existing) {
		existing.value = value;
		return;
	}
	const template = document.createElement('template');
	template.innerHTML = `<i ${name}></i>`;
	const attr = /** @type {Attr} */ (template.content.firstElementChild.getAttributeNode(name).cloneNode());
	attr.value = value;
	el.setAttributeNode(attr);
}

/**
 * @param {ListenerHost} el
 * @param {string} name
 */
function removeAttr(el, name) {
	if (
		(typeof __PUZZLE_HAS_RAW_AT__ === 'undefined' || __PUZZLE_HAS_RAW_AT__) &&
		name.startsWith('@@')
	) {
		el.removeAttribute(name.slice(1));
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) devperfMutation();
		return;
	}
	if (name === 'key' || name === 'island' || name === 'ref' || name === 'flip') return;

	if (name.startsWith('@')) {
		if (!name.includes(':')) {
			setAttr(el, name, null);
			return;
		}
		// Split the same way setAttr does so the correct DOM event type detaches
		// even when the key carries modifiers ('@event:mod' → event 'event').
		const [event, ...mods] = name.slice(1).split(':');
		const listeners = el[LISTENERS];
		if (listeners) {
			detachListener(el, name, event, mods, listeners);
			// Explicit removal resets a once-binding even when spend already detached
			// its handler — a later re-add must start fresh (D38).
			delete listeners[name + ONCE_SPENT];
		}
		return;
	}

	if (PROPS.has(name)) {
		/** @type {any} */ (el)[name] = name === 'value' ? '' : false;
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
			devperfMutation();
	}
	el.removeAttribute(name);
	if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
		devperfMutation();
}

/**
 * The one native listener behind every plain `@event` binding. `this` is the
 * bound element; its handler sits under the attr name, its view under OWNER.
 * D146: the handler runs with the owner's destination eval scope fenced off, so
 * `this.params`/`this.route` report the committed route.
 *
 * @this {any}
 * @param {Event} event
 */
function plainListener(event) {
	const handler = this['@' + event.type];
	const owner = this[OWNER];
	if (typeof owner?.__withCommittedScope === 'function') owner.__withCommittedScope(() => handler(event));
	else handler(event);
}

// PROTOTYPE B: the one document click listener. It walks from the target up
// through parents and calls each plain @click handler in bubble order, stopping
// when a handler stops propagation.
let clickDelegated = false;

/** @param {Event} event */
function clickRoot(event) {
	for (
		let node = /** @type {any} */ (event.target);
		node && !event.cancelBubble;
		node = node.parentNode
	) {
		if (node['@click']) plainListener.call(node, event);
	}
}

/**
 * Detach one patch-managed listener and drop its live-handler entry. The
 * once-spent marker is deliberately left alone; only an explicit binding
 * removal resets it (D38).
 *
 * @param {Element} el
 * @param {string} name the full '@event:mod…' attr name
 * @param {string} event the bare DOM event name
 * @param {string[]} mods
 * @param {Record<string, any>} listeners the element's LISTENERS record
 */
function detachListener(el, name, event, mods, listeners) {
	const handler = listeners[name];
	if (!handler) return;
	if (mods.includes('outside')) document.removeEventListener(event, handler, OUTSIDE_OPTS);
	// Removal matches on the capture flag alone (D187).
	else if (
		(typeof __PUZZLE_HAS_LISTENER_OPTIONS__ === 'undefined' || __PUZZLE_HAS_LISTENER_OPTIONS__) &&
		mods.includes('capture')
	)
		el.removeEventListener(event, handler, true);
	else el.removeEventListener(event, handler);
	delete listeners[name];
}

// Event-modifier key filters: modifier name → the KeyboardEvent.key it gates on
// (SPEC event modifiers). Hand-mirrors the compiler's eventKeyFilters table
// (packages/puzzle-lang/parser/parser.go); tests/event-key-filters-parity.test.js
// asserts the two stay byte-identical. Exported for that test only — a named
// export tree-shakes when unused.
/** @type {Record<string, string>} */
export const KEY_FILTERS = {
	enter: 'Enter',
	escape: 'Escape',
	tab: 'Tab',
	space: ' ',
	up: 'ArrowUp',
	down: 'ArrowDown',
	left: 'ArrowLeft',
	right: 'ArrowRight',
	backspace: 'Backspace',
	delete: 'Delete',
};

/**
 * Wrap a compiled handler with its event modifiers. Canonical execution order,
 * independent of written order:
 *   1. outside-gate (v1.52, D86) — the listener sits on document/capture; an
 *      event targeting INSIDE the bound element returns before every other
 *      step, so an inside event spends no `once` and preventDefaults nothing;
 *   2. key filter — a non-matching key returns BEFORE preventDefault so the
 *      browser's native behaviour for other keys is preserved;
 *   3. `once` — spend/detach: fires once EVER. The "spent" flag lives on the
 *      element's LISTENERS object keyed by the full attr name, so it survives
 *      the per-patch handler swap (a fresh closure is bound every render);
 *   4. preventDefault;
 *   5. stopPropagation;
 *   6. the handler.
 * @param {string} fullName the '@event:mod…' attr name (LISTENERS key)
 * @param {string} eventName the bare DOM event name
 * @param {string[]} mods modifiers in written order
 * @param {Function} handler the compiled listener
 * @param {Record<string, any>} listeners the element's LISTENERS object (holds the spent flag)
 * @param {Element} el the bound element — the outside-gate's containment anchor
 * @returns {(event: Event) => void}
 */
function withModifiers(fullName, eventName, mods, handler, listeners, el) {
	const spentKey = fullName + ONCE_SPENT;
	const outside = mods.includes('outside');
	return (event) => {
		if (
			outside &&
			((typeof __PUZZLE_HAS_PORTAL__ === 'undefined' || __PUZZLE_HAS_PORTAL__)
				? portalAwareContains(el, /** @type {Node} */ (event.target))
				: el.contains(/** @type {Node} */ (event.target)))
		)
			return;
		for (const m of mods) {
			const key = KEY_FILTERS[m];
			if (key !== undefined && /** @type {KeyboardEvent} */ (event).key !== key) return;
		}
		if (mods.includes('once')) {
			if (listeners[spentKey]) return;
			listeners[spentKey] = true;
			detachListener(el, fullName, eventName, mods, listeners);
		}
		if (mods.includes('prevent')) event.preventDefault();
		if (mods.includes('stop')) event.stopPropagation();
		handler(event);
	};
}

/**
 * SVG elements must be created in the SVG namespace — createElement('svg')
 * yields an inert HTMLUnknownElement the browser will not paint. The namespace
 * turns on at an <svg> tag and holds for descendants automatically (children
 * mount into the parent's namespaced el), except inside <foreignObject>, which
 * hosts HTML again. No state threads through the patch pipeline: the parent
 * NODE carries the namespace.
 *
 * @param {string} tag
 * @param {Node} parent
 * @returns {boolean}
 */
function inSvgNamespace(tag, parent) {
	if (tag === 'svg') return true;
	return /** @type {Element} */ (parent).namespaceURI === SVG_NS && parent.nodeName.toLowerCase() !== 'foreignobject';
}
