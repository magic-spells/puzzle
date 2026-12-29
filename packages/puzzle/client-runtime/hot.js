/**
 * hot: development-only template swaps (DOC-SPEC-BUILD §27, D209).
 *
 * `puzzle dev` compiles every .pzl with a call to hotModule(), which files the
 * class under its source path together with getters for the module bindings its
 * template uses. A template edit then arrives as a patch: the new render
 * members as a function body. applyHotModules() attaches them to the class the
 * page already runs and renders its live views again, so the page, its focus and
 * every view's state stay. Anything a patch cannot express makes it answer
 * false, and the dev client reloads the page instead (D57).
 *
 * Only a dev bundle's compiled .pzl modules import this file, so no production
 * bundle can contain it.
 */

import { ViewNode, SLOT_TAG, SNIPPET_TAG, PORTAL_TAG } from './views/ViewNode.js';
import { displayValue } from './display.js';
import { urlValue } from './url.js';
import { listRows, loopItems, loopRange } from './views/listBlock.js';
import { dynamicComponent } from './views/componentSlot.js';
import { hasViewFailure, keepViewStates, liveViewList } from './devstate.js';

/** @import { PuzzleView } from './views/PuzzleView.js' */

/**
 * One patch, as codegen's HotModule writes it.
 * @typedef {{ id: string, hash: string, needs: string[], code: string }} HotPatch
 */

/** @typedef {{ prototype: any, new (...args: any[]): PuzzleView }} ViewClass */

/** @typedef {{ view: ViewClass, hash: string, bindings: Record<string, () => unknown> }} HotEntry */

// The names a compiled module may import from the package root.
const KIT = {
	ViewNode,
	SLOT_TAG,
	SNIPPET_TAG,
	PORTAL_TAG,
	displayValue,
	urlValue,
	listRows,
	loopItems,
	loopRange,
	dynamicComponent,
};

/** @type {Map<string, HotEntry>} */
const modules = new Map();

// The newest patch per module, for a module that registers after its patch
// arrived: a lazy() view whose chunk was built before the edit.
/** @type {Map<string, HotPatch>} */
const patches = new Map();

/**
 * File a compiled class under its source path. Called by the compiled module.
 *
 * @param {string} id
 * @param {any} view the compiled class
 * @param {string} hash
 * @param {Record<string, () => unknown>} bindings
 */
export function hotModule(id, view, hash, bindings) {
	const entry = { view, hash, bindings };
	modules.set(id, entry);
	const patch = patches.get(id);
	if (patch && accepts(entry, patch)) {
		// The module is still evaluating, and a binding it shares with a circular
		// import may not be ready, so the patch is read after the graph settles.
		queueMicrotask(() => build(entry, patch)());
	}
}

/**
 * Apply a set of patches, or none of them.
 *
 * @param {HotPatch[]} list
 * @returns {boolean} false when the page must reload instead
 */
export function applyHotModules(list) {
	// A view that failed has been replaced by the error view and is no longer
	// live, so new render code cannot bring it back.
	if (hasViewFailure()) return false;
	/** @type {{ entry: HotEntry, attach: () => void }[]} */
	const ready = [];
	for (const patch of list) {
		const entry = modules.get(patch.id);
		if (!entry) continue; // not loaded yet: hotModule() picks the patch up
		if (!accepts(entry, patch)) return false;
		ready.push({ entry, attach: build(entry, patch) });
	}
	for (const patch of list) patches.set(patch.id, patch);
	if (ready.length === 0) return true;

	keepViewStates();
	for (const { attach } of ready) attach();
	for (const view of liveViewList()) {
		if (!ready.some(({ entry }) => view instanceof entry.view)) continue;
		// An empty write arms the ordinary update, and the flush runs it now.
		view.setState({});
		view.flushUpdates();
	}
	return !hasViewFailure();
}

/**
 * @param {HotEntry} entry
 * @param {HotPatch} patch
 */
function accepts(entry, patch) {
	return entry.hash === patch.hash && patch.needs.every((name) => name in entry.bindings);
}

/**
 * Compile one patch. The returned function attaches it.
 *
 * @param {HotEntry} entry
 * @param {HotPatch} patch
 * @returns {() => void}
 */
function build(entry, patch) {
	const attach = new Function('__k', '__b', patch.code)(KIT, entry.bindings);
	return () => {
		attach();
		const proto = entry.view.prototype;
		/** @type {WeakSet<object>} */
		const fresh = new WeakSet();
		for (const name of ['render', 'renderSkeleton']) {
			if (!Object.prototype.hasOwnProperty.call(proto, name)) continue;
			const render = proto[name];
			/** @this {any} */
			proto[name] = function () {
				// The per-view caches are numbered by template position, so what the
				// previous template stored would be read back as something else.
				if (!fresh.has(this)) {
					fresh.add(this);
					this.__c = [];
					this.__h = undefined;
					this.__lists = undefined;
				}
				return render.call(this);
			};
		}
	};
}

// The dev client is injected into the page as a classic script and reaches the
// bundle through this.
/** @type {any} */ (globalThis).__PUZZLE_HOT__ = { apply: applyHotModules };
