/**
 * serialize — pure ViewNode → HTML string for static site generation (M1).
 *
 * The build-time counterpart to the ViewManager: it walks the SAME ViewNode
 * trees the compiled render() methods build, but emits an HTML STRING instead of
 * creating and patching DOM. Nothing DOM-shaped runs — no `mounted()`, no
 * animations — so it is safe to drive at build time under Node (the whole point
 * of the SSG path: PuzzleView.preload() loads a view's data() DOM-free, and this
 * serializes the resulting tree).
 *
 * Semantics mirror viewManager.js exactly so prerendered markup matches what the
 * browser would mount from the identical tree (the router takes over on load —
 * see router.js #swap SSG branch):
 * - text nodes stringify attrs.value the way ViewManager's stringify() does;
 * - attribute handling mirrors setAttr(): `key`/`island`/`ref`/`flip`/`@event`
 *   directives are dropped, controlled value is emitted as real HTML for each form element
 *   (`input value`, `textarea` text, selected `<option>`), truthy boolean props
 *   and `true` become bare attrs, `false`/null/undefined and an object omit, a
 *   list joins with spaces (D173 V9), everything else is an escaped string;
 * - a component vnode renders inline with NO wrapper element (D20), adopting a
 *   pinned `instance` or constructing + preloading a fresh one;
 * - slot markers are expanded via the shared expandSlots() (viewManager.js), so
 *   named/default slots and unfilled-marker omission behave identically;
 * - string children (an inlined `{#svg}` island seed, v1.14 D46) are emitted
 *   verbatim — they map to innerHTML seeding in the browser;
 * - a live-HTML vnode (`raw` / `newline_to_br`, D174) emits the sanitized markup
 *   views/html.js parses in the browser — the same htmlOf() call;
 * - `<script>`/`<style>` are RAWTEXT: their text is emitted unescaped (a JSON-typed
 *   script gets the `\u003c` data-island escape instead), and content that would
 *   end — or refuse to end — the element in the parser is a build error;
 * - void elements self-close without children;
 * - a `<pre>`/`<textarea>` body that starts with a newline is emitted with one
 *   more, which HTML's parser drops, so the mounted text keeps it (D168).
 *
 * Principled differences from a jsdom mount of the same tree (documented, tested
 * for in the equivalence suite): controlled form values are serialized as their
 * HTML initial-state equivalents, whereas ViewManager assigns live properties.
 * Boolean attrs serialize bare (`disabled`) where jsdom canonicalizes to
 * `disabled=""`; they are equivalent HTML.
 */

import {
	SLOT_TAG,
	PLACEHOLDER_TAG,
	PORTAL_TAG,
	HTML_TAG,
	COMPONENT_SLOT_TAG,
	metadataTagError,
} from '../views/ViewNode.js';
import { expandSlots } from '../views/viewManager.js';
import { htmlOf } from '../views/html.js';
import { displayValue as stringify } from '../display.js';

/** @import { ViewNode } from '../views/ViewNode.js' */
/** @import { PuzzleView } from '../views/PuzzleView.js' */

/**
 * The enclosing controlled `<select>`'s value while its options serialize; the
 * first matching option flips `matched` (single-select semantics).
 * @typedef {{ value: string, matched: boolean } | null} SelectState
 */

// Void elements (HTML spec): self-closing, never carry children.
const VOID_ELEMENTS = new Set([
	'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
	'link', 'meta', 'source', 'track', 'wbr',
]);

// Boolean element properties the ViewManager assigns AND reflects as bare attrs
// (mirrors viewManager.js PROPS, minus `value`, which is handled on its own).
const BOOLEAN_PROPS = new Set(['checked', 'disabled', 'selected', 'muted']);

// One pass per escape: a non-global test returns a clean string untouched (the
// common case, and a scan with no lastIndex state), then one replace maps each hit.
/** @type {Record<string, string>} */
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const entity = (/** @type {string} */ c) => ENTITIES[c];

/**
 * Escape a text node's content: the three characters that would break HTML text.
 * @param {string} s
 * @returns {string}
 */
export function escapeText(s) {
	return /[&<>]/.test(s) ? s.replace(/[&<>]/g, entity) : s;
}

/**
 * The JSON-in-script emission rule, shared with the static data island
 * (ssg/index.js). Replacing `<` with the `\u003c` escape is JSON-transparent — a
 * parser decodes it back to the same string — and makes a literal `</script>`
 * impossible to emit, so content can never end the RAWTEXT element early.
 *
 * @param {string} s
 * @returns {string}
 */
export function escapeScriptJson(s) {
	return s.replace(/</g, '\\u003c');
}

/**
 * Escape a double-quoted attribute value (adds the quote characters over text).
 * @param {string} s
 * @returns {string}
 */
export function escapeAttr(s) {
	return /[&<>"']/.test(s) ? s.replace(/[&<>"']/g, entity) : s;
}

/**
 * One element's attributes as a string (each emitted attr is space-prefixed).
 * `key`/`island`/`ref` (D72)/`flip` (D85)/`@event` are framework directives, never
 * markup. Controlled `select`/`textarea` values are represented by
 * descendants/text instead of a dead value attr; other values keep the normal
 * setAttr-compatible emission.
 *
 * @param {string} tag
 * @param {Record<string, any>} attrs
 * @param {{ selected?: boolean, controlledSelect?: boolean }} [options]
 * @returns {string}
 */
function serializeAttrs(tag, attrs, { selected = false, controlledSelect = false } = {}) {
	let out = '';
	for (const [vnodeName, value] of Object.entries(attrs)) {
		const literalAt = vnodeName.startsWith('@@');
		const name = literalAt ? vnodeName.slice(1) : vnodeName;
		if (
			!literalAt &&
			(name === 'key' ||
				name === 'island' ||
				name === 'ref' ||
				name === 'flip' ||
				name.startsWith('@'))
		) {
			continue;
		}
		if (name === 'value' && (tag === 'select' || tag === 'textarea')) continue;
		if (name === 'selected' && controlledSelect && tag === 'option') continue;
		if (name === 'value') {
			out += ` value="${escapeAttr(stringify(value, 0, ' '))}"`;
		} else if (BOOLEAN_PROPS.has(name)) {
			if (value) out += ` ${name}`;
		} else if (
			value === false ||
			value == null ||
			(typeof value === 'object' && !Array.isArray(value))
		) {
			// Omitted to mirror ViewManager attribute semantics (an object omits too,
			// D173 V9), but an undefined or object binding still gets its development
			// diagnostic — the result is discarded, the call is only there for the
			// warning. The attribute NAME is the dedup label (display.js keys
			// warned-once by it); without it every unlabeled undefined collapsed into
			// one '' key and only the first warned.
			if (value !== false && value !== null) stringify(value, name);
		} else if (value === true) {
			out += ` ${name}`;
		} else {
			out += ` ${name}="${escapeAttr(stringify(value, 0, ' '))}"`;
		}
	}
	if (selected) out += ' selected';
	return out;
}

/**
 * Serialize a ViewNode (or a raw string child) to HTML. Async because a component
 * vnode without a pinned instance is preloaded (created() + awaited data()) before
 * its render tree can be serialized.
 *
 * @param {import('../views/ViewNode.js').ViewNode|string|null} vnode
 * @param {object} [options]
 * @param {object} [options.ctx] the { store, router, formatters } passed to any
 *   component this tree instantiates (the owner's context, exactly as ViewManager)
 * @returns {Promise<string>}
 *
 * Note: the route snapshot is NOT threaded through serialization. Only the routed
 * views/layouts get a `this.route` (they are pinned instances preloaded with the
 * snapshot by ssg/index.js renderRoute); any NON-routed nested component this tree
 * instantiates is preloaded with `route: null`, matching the browser where the
 * ViewManager mounts nested components without a route (this.route === null
 * off-router, viewManager.js ~264). Threading it here would diverge build-time
 * render from browser render for a component that probes `if (this.route)`.
 */
export async function serialize(vnode, { ctx = {} } = {}) {
	return serializeNode(vnode, ctx, null, null);
}

/**
 * @param {ViewNode|string|null} vnode
 * @param {Record<string, any>} ctx
 * @param {SelectState} selectState
 * @param {PuzzleView | null} parent the view whose render tree holds vnode, so a
 *   nested component's data() sees what its ancestors share (D197)
 * @returns {Promise<string>}
 */
async function serializeNode(vnode, ctx, selectState, parent) {
	if (vnode == null) return '';
	// A raw string child is verbatim compile-time markup (an inlined `{#svg}` seed)
	// — emitted as-is, the way ViewManager drops it in via innerHTML (D46).
	if (typeof vnode === 'string') return vnode;

	if (vnode.isText) return escapeText(stringify(/** @type {Record<string, any>} */ (vnode.attrs).value));

	// Placeholder (codegen arity-padding for conditionals): the browser mounts an
	// empty comment node here, which contributes no visible markup — serialize to
	// nothing. The router takeover re-renders the same tree, so the mounted comment
	// simply replaces this empty span of the SSG output.
	if (vnode.tag === PLACEHOLDER_TAG) return '';

	// Slot markers are substituted by expandSlots() before serialization, so one
	// never reaches here; guard defensively rather than emit a bogus <slot> tag.
	if (vnode.tag === SLOT_TAG) return '';

	// Portals emit NOTHING in prerendered HTML (D144): their content belongs to a
	// framework-created outlet that only exists once the browser runtime mounts, so
	// portaled markup appears at takeover, never in the static output.
	if (vnode.tag === PORTAL_TAG) return '';

	// Live HTML (D174): the same sanitized (or newline_to_br-escaped) markup the
	// browser parses into the node's range — one function, so the prerendered page
	// and the mounted one agree byte for byte. The browser's position comment is
	// not emitted: takeover re-mounts the tree, it never adopts these nodes.
	if (vnode.tag === HTML_TAG) return htmlOf(vnode);

	if (vnode.tag === COMPONENT_SLOT_TAG) {
		let html = '';
		for (const child of /** @type {ViewNode[]} */ (vnode.children)) html += await serializeNode(child, ctx, selectState, parent);
		return html;
	}
	if (vnode.isComponent) return serializeComponent(vnode, ctx, selectState, parent);

	const tag = /** @type {string} */ (vnode.tag);
	// The prerender half of the browser's metadata-tag guard (D89 boundary): a
	// reserved '#'-prefixed tag that no expansion pass consumed is a build the scan
	// could not see through, not markup. The placeholder returned above; anything
	// else here used to serialize to '' and take the failure to the browser instead.
	if (tag.startsWith('#')) throw metadataTagError(tag);
	let childSelectState = selectState;
	if (tag === 'select' && 'value' in vnode.attrs) {
		// Single-select semantics: the first matching option wins. multiple-select
		// array matching is deliberately out of scope for the D67 SSG pass.
		childSelectState = { value: stringify(vnode.attrs.value, 0, ' '), matched: false };
	}

	let selected = false;
	if (tag === 'option' && childSelectState && !childSelectState.matched) {
		if (optionValue(vnode) === childSelectState.value) {
			selected = true;
			childSelectState.matched = true;
		}
	}

	const open = `<${tag}${serializeAttrs(tag, vnode.attrs, {
		selected,
		controlledSelect: Boolean(childSelectState),
	})}>`;
	if (VOID_ELEMENTS.has(tag)) return open;

	if (tag === 'textarea' && 'value' in vnode.attrs) {
		// Pathological template case: if a textarea has both value={...} and
		// children, the browser's value property wins, so SSG replaces the children.
		return `${open}${guardLeadingNewline(tag, escapeText(stringify(vnode.attrs.value, 0, ' ')))}</${tag}>`;
	}

	if (tag === 'script' || tag === 'style') {
		// RAWTEXT elements (D113): the HTML parser reads their content verbatim and
		// never entity-decodes it, so escapeText would ship `&amp;`/`&lt;` to crawlers
		// and turn a `a > b` CSS combinator into dead markup.
		return `${open}${rawtextContent(tag, vnode.attrs, collectTextContent(vnode.children))}</${tag}>`;
	}

	// Inline-SVG seed (D46): string children are verbatim markup, not a vnode list.
	const inner =
		typeof vnode.children === 'string'
			? vnode.children
			: await serializeChildren(vnode.children, ctx, childSelectState, parent);
	return `${open}${guardLeadingNewline(tag, inner)}</${tag}>`;
}

// HTML's parser drops one newline directly after a <pre>, <textarea> or
// <listing> start tag. A body that really starts with one (D168 keeps these
// bodies' bytes) gets a second newline for the parser to eat, so the prerendered
// page shows the same text the browser runtime mounts.
const LEADING_NEWLINE_TAGS = new Set(['pre', 'textarea', 'listing']);
/**
 * @param {string} tag
 * @param {string} inner
 * @returns {string}
 */
function guardLeadingNewline(tag, inner) {
	return LEADING_NEWLINE_TAGS.has(tag) && inner.startsWith('\n') ? `\n${inner}` : inner;
}

/**
 * Serialize and concatenate a child vnode list in order.
 * @param {Array<ViewNode|string>} children
 * @param {Record<string, any>} ctx
 * @param {SelectState} selectState
 * @param {PuzzleView | null} parent
 * @returns {Promise<string>}
 */
async function serializeChildren(children, ctx, selectState, parent) {
	let out = '';
	for (const child of children) {
		out += await serializeNode(child, ctx, selectState, parent);
	}
	return out;
}

/**
 * @param {ViewNode} vnode an `<option>` element vnode
 * @returns {string}
 */
function optionValue(vnode) {
	if (Object.prototype.hasOwnProperty.call(vnode.attrs, 'value')) {
		return stringify(/** @type {Record<string, any>} */ (vnode.attrs).value, 0, ' ');
	}
	return collectTextContent(vnode.children);
}

/**
 * @param {Array<ViewNode|string>|string|null} children
 * @returns {string}
 */
function collectTextContent(children) {
	if (!children) return '';
	if (typeof children === 'string') return children;
	let out = '';
	for (const child of children) {
		if (typeof child === 'string') {
			out += child;
		} else if (child?.isText) {
			out += stringify(/** @type {Record<string, any>} */ (child.attrs).value);
		} else if (child && !child.isComponent) {
			out += collectTextContent(child.children);
		}
	}
	return out;
}

/**
 * A RAWTEXT element's text content (D113). JSON-typed `<script>` payloads take the
 * data-island escape; every other script/style body is emitted byte-raw, because
 * that is what the HTML parser reads back. Raw emission is only safe while the
 * content cannot reach the parser's end-of-RAWTEXT (or double-escape) states, so
 * those cases throw at build time instead — a failed build keeps the last good
 * dist/ via the atomic swap.
 *
 * @param {string} tag `script` or `style`
 * @param {Record<string, any>} attrs
 * @param {string} text
 * @returns {string}
 */
function rawtextContent(tag, attrs, text) {
	if (tag === 'style') {
		if (/<\/style/i.test(text)) {
			throw new Error(
				'[puzzle] prerender: <style> content contains `</style`, which ends the style ' +
					'element in the HTML parser — the rest of the stylesheet would escape as page ' +
					'markup. Escape or restructure the content.'
			);
		}
		return text;
	}
	// A missing type is the ordinary default JavaScript script kind, not a
	// missing template value — do not route that internal absence through the
	// undefined-display diagnostic.
	const type = (attrs.type == null ? '' : stringify(attrs.type)).trim().toLowerCase();
	if (type === 'application/json' || type.endsWith('+json')) return escapeScriptJson(text);
	if (/<\/script/i.test(text)) {
		throw new Error(
			'[puzzle] prerender: <script> content contains `</script`, which ends the script ' +
				'element in the HTML parser — the rest would escape as page markup. Put JSON ' +
				'payloads in a JSON-typed script (type="application/ld+json"), which is escaped ' +
				'automatically, or escape the sequence in source (`<\\/script>`).'
		);
	}
	// script-data-double-escaped state: once `<!--` is followed by `<script`, the
	// parser stops treating `</script>` as the end tag, so OUR closer would not close
	// the element and the rest of the page would be swallowed as script content.
	if (text.includes('<!--') && /<script/i.test(text)) {
		throw new Error(
			'[puzzle] prerender: <script> content contains both `<!--` and `<script`, the HTML ' +
				'script-data-double-escaped state — the parser then does NOT end the script element ' +
				'at its closing tag, so the rest of the page is swallowed. Put JSON payloads in a ' +
				'JSON-typed script (type="application/ld+json"), which is escaped automatically, or ' +
				'escape the sequence in source (`<\\/script>`).'
		);
	}
	return text;
}

/**
 * Serialize a component vnode inline (no wrapper element, D20). A pinned
 * `instance` (a Router/SSG-chain view whose data() already resolved via preload,
 * carrying the route snapshot) is adopted as-is; otherwise this is a NON-routed
 * nested component, so a fresh instance is constructed with `ctx` and preloaded
 * with `route: null` — mirroring the browser, where the ViewManager mounts nested
 * components without a route (this.route stays null off-router, viewManager.js
 * ~264). `preload()` runs created() + awaited data() with NO DOM and NO
 * mounted()/animations (PuzzleView.preload, DOC-VIEW-LIFECYCLE §3). The resolved
 * render() tree is slot-expanded against the call-site children and serialized.
 * Always render(), never renderSkeleton() — a build has real data.
 *
 * @param {ViewNode} vnode
 * @param {Record<string, any>} ctx
 * @param {SelectState} selectState
 * @param {PuzzleView | null} parent
 * @returns {Promise<string>}
 */
async function serializeComponent(vnode, ctx, selectState, parent) {
	/** @type {PuzzleView} */
	const instance = vnode.instance ?? new (/** @type {typeof PuzzleView} */ (vnode.tag))(ctx);
	if (vnode.instance == null) {
		instance.__parent = parent;
		await instance.preload({ params: {}, props: vnode.attrs, route: null });
	}
	const rendered = instance.render();
	if (rendered == null) return '';
	const tree = expandSlots(rendered, /** @type {ViewNode[]} */ (vnode.children), vnode.tag);
	return serializeNode(tree, ctx, selectState, instance);
}

export default serialize;
