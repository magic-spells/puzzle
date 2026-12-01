/**
 * Persistent list blocks — the incremental half of the virtual DOM
 * (DECISION-D170-INCREMENTAL-VDOM-LISTS).
 *
 * An item-form `{#for}` no longer compiles to `items.map(item => new ViewNode(…))`.
 * It compiles to one call into a per-site block that keeps ONE row state per key
 * across renders and returns the SAME vnode subtree for a row whose values did
 * not change:
 *
 *   import { ViewNode, listRows as __l } from '@magic-spells/puzzle';
 *   const __L0 = { key: ViewNode.keyOf, p: 1 };
 *   …
 *   __l(this, this, 0, __d.filteredTodos, (s) =>
 *     new ViewNode(TodoItem, { key: s.k, todo: s.item,
 *       remove: (s.h0 ??= (event) => this.events.deleteTodo(s.item)) }, [])
 *   , __L0, (s, v) => (v[0] = s.item))
 *
 * The last argument is the row's inputs function. It lists the values a row
 * shows, and a row is built again when one of them has changed (`changed`).
 *
 * The import is injected only by a module that actually lowers a loop, exactly
 * the way `displayValue as __s` is. A loop-free app pulls in only `stamp` and
 * what it calls, and only when it uses snippets.
 *
 * The returned array is spliced exactly where the `.map()` result was, so keyed
 * reconciliation, mixed keyed/unkeyed pairing, leaving rows, FLIP and the shared
 * sibling key namespace all behave as they do today (D58, D85). The block only
 * decides WHICH vnode objects appear in that array — cached or freshly built —
 * and `patch()`'s identity short-circuit makes the cached ones free.
 *
 * The row state IS the scope object the factory receives, so a rebuilt row keeps
 * its handlers (`s.h0…`), its static subtrees (`s.c`) and its nested blocks
 * (`s.__lists`). Handlers are identity-stable and read `s.item` at FIRE time,
 * which is what stops a list's callback props from waking every child on every
 * parent render (D62's measured cost, now removed at the source).
 */

import { RENDER_REV } from '../renderRev.js';
import { devperfListRows } from '../devperf.js';
import { ViewNode, SNIPPET_TAG } from './ViewNode.js';
import { isControlTag, propsEqual } from './viewManager.js';

/**
 * One row's persistent state — the scope object the compiled row factory
 * receives (it adds its own `h0…` handler slots on first use).
 *
 * @typedef {{ k: any, item: any, i: number, v: any[] | null,
 *   r: number[] | null, vnode: any, gen: number, c: any[],
 *   __lists: any[] | undefined }} ListRow
 */

/**
 * One loop site's block: the row states by key, and `t`, the spare values
 * array `changed` hands to the next row.
 *
 * @typedef {{ rows: Map<any, ListRow>, gen: number, t: any[] | null }} ListBlock
 */

/**
 * Render one loop site.
 *
 * A row is built when a value it shows has changed since it was last built,
 * and at no other time. `inputs` lists those values, and `changed` compares
 * them. A call with no `inputs` builds every row on every pass: that is a row
 * the compiler does not describe, and a call written by hand.
 *
 * @param {import('./PuzzleView.js').PuzzleView} view the PuzzleView whose render() is running — the
 *   reporter of the dev counters
 * @param {{ __lists?: any[] }} owner where this site's block lives: the view for a top-level
 *   loop, the enclosing ROW STATE for a nested one, so inner blocks are keyed
 *   per outer row and die with it
 * @param {number} id the site id (per file, shared with the `__h`/`__c` counters)
 * @param {any} items the loop's items (any value: a non-list loops zero times, D173 V12)
 * @param {(row: object) => import('./ViewNode.js').ViewNode} factory the compiled row body
 * @param {{ key: (item: any, index: number) => any, ctrl?: boolean, p?: number }} meta the
 *   site's fixed facts: `key` (always), `ctrl` when the body holds a controlled
 *   form value, and `p`, how many of the row's inputs are handed on
 * @param {(row: any, out: any[]) => unknown} [inputs] the row's compiled inputs function
 * @returns {import('./ViewNode.js').ViewNode[]} the row vnodes, in order
 */
export function listRows(view, owner, id, items, factory, meta, inputs) {
	// A missing collection loops zero times, and so does any other non-list
	// (D173 V12) — this is the one place a lowered site's collection is read.
	items = loopItems(items);
	const blocks = (owner.__lists ??= []);
	const block = (blocks[id] ??= { rows: new Map(), gen: 0, t: null });
	const rows = block.rows;
	const gen = ++block.gen;
	const key = meta.key;
	const ctrl = meta.ctrl === true;

	const out = new Array(items.length);
	// Rows reached through the key map this pass. When it equals the map's size
	// nothing was dropped, and the sweep below is skipped entirely.
	let seen = 0;
	let cached = 0;
	let built = 0;

	for (let i = 0; i < items.length; i++) {
		const item = items[i];
		const k = key(item, i);
		let row = k == null ? undefined : rows.get(k);

		// Two uncached shapes, both of which keep today's semantics exactly:
		//
		// - a NULL key drops this row to positional diffing (D58). ViewNode.keyOf
		//   has already warned through its own once-guard, so nothing is said here.
		// - a DUPLICATE key within one render would alias two logical rows onto one
		//   row state (and one DOM node). The keyed patcher warns about the vnodes;
		//   this warns about the caching, because the row that loses the race would
		//   otherwise silently render its neighbour's item.
		if (k == null || (row !== undefined && row.gen === gen)) {
			if (
				k != null &&
				(typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)
			) {
				warnDuplicateListKey(k);
			}
			out[i] = factory(newRow(k, item, i, gen));
			built++;
			continue;
		}

		seen++;
		if (row === undefined) {
			row = newRow(k, item, i, gen);
			rows.set(k, row);
		} else {
			// A cached handler reads the row's item and index when it fires, so
			// both are current on every pass, also in a row that is not built.
			row.item = item;
			row.i = i;
			row.gen = gen;
		}

		// `changed` comes before the vnode test, so it stores this pass's values
		// every time. A row with no vnode is new, or its last build threw.
		if (!inputs || changed(block, row, inputs, meta.p) || row.vnode === null) {
			built++;
			// A factory that THROWS must not leave the previous vnode looking
			// current: cleared first, the row is built again on the next pass. Only
			// a view that renders the same instance again after a throw (the
			// hybrid/static takeover) ever sees the difference.
			row.vnode = null;
			row.vnode = factory(row);
			// The controlled form values below a row's root are re-asserted from
			// this list on every pass, whether the patcher reuses the row or
			// patches it (viewManager's reassertControls): the contract patchAttrs
			// and syncControl carry for every other subtree. Collected once per
			// build, walked once per pass: O(controls).
			if (ctrl) collectControls(row.vnode);
		} else {
			cached++;
			// Proof mode (the last section of this file): when it is switched on,
			// build this row again and report it if the two builds differ.
			if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
				proveRow(view, id, row, factory);
			}
		}
		out[i] = row.vnode;
	}

	// Rows the pass never visited have left the list: their vnodes are gone from
	// the returned array, so the patcher unmounts them through its ordinary leave
	// path. One pass, and only when something actually went missing.
	if (seen !== rows.size) {
		for (const [k, row] of rows) {
			if (row.gen !== gen) rows.delete(k);
		}
	}

	if ((typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) && !view.__proving) {
		devperfListRows(view, cached, built);
	}
	return out;
}

/**
 * Has a value this row shows changed since the row was last built? This is
 * the one compare for a row's values, and the caller builds the row when the
 * answer is yes. It stores what it read whatever the answer, so the next pass
 * compares against this one. A read that throws is the one exception: the
 * answer is yes and the stored values are dropped.
 *
 * `inputs` is the row's compiled inputs function. It writes every value the
 * row shows into the array it is given, always at the same positions. The
 * first `handed` of them are values the row only hands on: a component's prop
 * value, a slot marker's argument, the target of a two-way bind.
 *
 * - A primitive, `null`, `undefined` or a function has changed when it is a
 *   different value (`Object.is`, so `NaN` equals `NaN`).
 * - A `Date` the row shows has changed when its time has.
 * - Any other object the row shows, a store record included, has always
 *   changed. It can change in place, and nothing here would see it.
 * - An object the row hands on is compared the way `propsEqual` compares a
 *   prop: it must be the same object, and its revision must not have moved if
 *   it carries one (a record, a form).
 *
 * The arrays are recycled. A row's old array becomes the next row's scratch
 * (`block.t`), so a pass over rows that already exist allocates nothing.
 *
 * A marker's cell is a row too, and the `<Snippet>` that fills it is its
 * block (`stamp`).
 *
 * @param {{ t?: any[] | null }} block
 * @param {{ v: any[] | null, r: number[] | null }} row
 * @param {(row: any, out: any[]) => unknown} inputs
 * @param {number} [handed] how many of the values, from the first, are handed on
 *   (none when it is missing)
 * @returns {boolean}
 */
export function changed(block, row, inputs, handed) {
	const prev = row.v;
	const next = block.t ?? [];
	let dirty = prev === null;
	try {
		inputs(row, next);
		// The loop never stops early: each revision and each date's time has to
		// be stored for the next pass, also once the row is known to have changed.
		for (let i = 0; i < next.length; i++) {
			let a = next[i];
			if (a !== null && typeof a === 'object') {
				if (i < handed) {
					const rev = a[RENDER_REV];
					if (typeof rev === 'number') {
						const revs = (row.r ??= []);
						dirty ||= rev !== revs[i];
						revs[i] = rev;
					}
				} else if (a instanceof Date) next[i] = a = a.getTime();
				else dirty = true;
			}
			dirty ||= !Object.is(a, prev[i]);
		}
		block.t = prev;
		row.v = next;
	} catch {
		// A value, a revision or a time could not be read, so the row is built:
		// the build reads under the template's own guards. The stored values are
		// dropped, so that no later pass can match them and keep a row that was
		// built in between.
		row.v = null;
		dirty = true;
	}
	return dirty;
}

/**
 * One build of a snippet at one marker: the scope object its compiled body
 * receives. `a` is the marker's arguments and `c` the body's static subtrees,
 * and the body adds its handlers as `h0…`, as a row's does. `n` is the nodes
 * the build made. `params` and `o` say whose build it is.
 *
 * @typedef {{ a: object, c: any[], n?: ViewNode[], params: unknown, o: unknown }} StampState
 */

/**
 * A marker's cell (`st`): the kept build `s`, the current arguments `a`, and
 * what `changed` keeps for the row it is (`v`, `r`). The compiler emits it
 * empty, and the first stamp fills it.
 *
 * @typedef {{ s: StampState | null, a: object, v: any[] | null, r: number[] | null }} MarkerCell
 */

/**
 * Stamp a snippet at a marker: the nodes its body renders for the marker's
 * arguments. Slot expansion calls it for every marker a snippet fills, in the
 * browser and in both prerender modes.
 *
 * A snippet is compiled as a one-row list, with its values listed by `in`. A
 * marker that names a cell (`st`, on the receiving component's row or view)
 * keeps the snippet's last build there (`s`), beside the values that build
 * showed. The cell is the row `changed` compares, with the current arguments
 * at `a`, and the snippet is its block. The body is rendered again when a
 * value it shows has changed. Otherwise the last build's nodes are returned:
 * the same objects, so the patcher leaves them and the components under them
 * alone.
 *
 * One state is one build. A build that is kept is still what the page shows,
 * so the handlers it cached read the arguments of the current stamp. A build
 * that is replaced keeps the arguments it had, and the next build has a state
 * of its own: a child that is being torn down, or that calls back later, acts
 * on what it showed.
 *
 * A build is kept only for the declaration and the owner that made it.
 * `params` is one array per `<Snippet>`, so two snippets that take turns at a
 * marker share nothing. `o` is what the body's cached handlers are bound to:
 * the view that declares the snippet, or the state of the row it is declared
 * in, which is new on every pass for a row with no key.
 *
 * `in` and `fn` are always the current vnode's: they close over the data of
 * the caller's last render.
 *
 * A marker with no cell, and a snippet with no `in` (a body the compiler does
 * not describe, a vnode written by hand), are stamped on a new state.
 *
 * @param {Record<string, any>} snippet the `<Snippet>` vnode's attributes
 * @param {Record<string, any>} marker the marker's attributes
 * @returns {ViewNode[]}
 */
export function stamp(snippet, marker) {
	const a = marker.args || {};
	/** @type {MarkerCell | undefined} */
	const cell = marker.st;
	if (!cell || !snippet.in) return snippet.fn({ a, c: [] });
	let s = cell.s;
	// Another declaration's build, or another owner's, is not compared with.
	if (!s || s.params !== snippet.params || s.o !== snippet.o) s = cell.v = null;
	cell.a = a;
	if (changed(snippet, cell, snippet.in, snippet.p) || !s?.n) {
		// In the cell before the body runs, so a body that throws is rendered
		// again by the next stamp.
		s = cell.s = { a, c: [], params: snippet.params, o: snippet.o };
		s.n = snippet.fn(s);
		// A kept build is not patched. Each of its roots answers for the controls
		// under it, as a row does (listRows).
		if (snippet.ctrl) s.n.forEach(collectControls);
	} else {
		s.a = a;
		if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) proveStamp(snippet, s);
	}
	return s.n;
}

/** @type {unknown[]} */
const EMPTY = [];

/**
 * The loop domain of `{#for item in collection}` (D173 V12): a list iterates,
 * a missing collection (`null`/`undefined`) loops zero times silently, and any
 * other value — a string, an object, a number, a Set — loops zero times with a
 * development warning. Called by listRows for a lowered site and imported as
 * `__e` by a module whose item loop keeps `.map` (a snippet body, a loop nested
 * in a range, an explicit key that reads render state), so both shapes share one
 * rule. Returns the collection itself when it is an array.
 *
 * @param {unknown} value the loop's collection expression
 * @returns {unknown[]}
 */
export function loopItems(value) {
	if (Array.isArray(value)) return value;
	if (value != null && (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__)) {
		warnLoopOnce(
			'{#for} collection is not a list (got ' + describe(value) + '); the loop runs zero times'
		);
	}
	return EMPTY;
}

/**
 * The whole numbers `from…to` of a range `{#for}` (D173 V12), imported as `__r`
 * by a module with a range loop. Both bounds are truncated toward zero, with a
 * development warning when one was not an integer; a missing (`null`/
 * `undefined`) or non-finite bound runs the range zero times, as does an end
 * below its start.
 *
 * @param {unknown} from the first number
 * @param {unknown} to the last number, inclusive
 * @returns {number[]}
 */
export function loopRange(from, to) {
	const a = rangeBound(from);
	const b = rangeBound(to);
	const out = [];
	for (let n = a; n <= b; n++) out.push(n);
	return out;
}

/**
 * @param {any} value a range bound as authored (a number, a numeric string, …)
 * @returns {number}
 */
function rangeBound(value) {
	if (value == null) return NaN;
	const n = Math.trunc(value);
	if (typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__) {
		if (!Number.isFinite(n)) {
			warnLoopOnce(
				'{#for} range bound is not a finite number (got ' + describe(value) + '); the range runs zero times'
			);
		} else if (n !== Number(value)) {
			// Compared as a number, so a numeric string from a route param ('5')
			// is an integer bound, not a truncation.
			warnLoopOnce(
				'{#for} range bound ' + describe(value) + ' is not an integer; it is truncated to ' + n
			);
		}
	}
	return Number.isFinite(n) ? n : NaN;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function describe(value) {
	if (typeof value === 'string') return JSON.stringify(value);
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return Object.prototype.toString.call(value).slice(8, -1);
}

// One warning per distinct message per session, dev-only behind the inline
// probe like warnDuplicateListKey, so production tree-shakes the helpers and
// their once-state away.
/** @type {Set<string> | undefined} */
let warnedLoop;
/** @param {string} message */
function warnLoopOnce(message) {
	const seen = (warnedLoop ??= new Set());
	if (seen.has(message)) return;
	seen.add(message);
	console.warn('[puzzle] ' + message);
}

/**
 * A fresh row state. The shape is fixed here — every field present from the
 * start, so a row keeps one hidden class for its whole life — while the compiled
 * body adds its own cached handlers as `s.h0`, `s.h1`, … on first use. `c` is
 * the row's static-subtree cache (`(s.c[0] ??= …)`) and `__lists` holds nested
 * blocks, allocated by listRows only if a nested site is actually visited. `v`
 * and `r` belong to `changed`: the values it last read for this row, and the
 * revisions of the records among them that the row hands on.
 *
 * @param {any} k
 * @param {any} item
 * @param {number} i
 * @param {number} gen
 * @returns {ListRow}
 */
function newRow(k, item, i, gen) {
	return {
		k,
		item,
		i,
		v: null,
		r: null,
		vnode: null,
		gen,
		c: [],
		__lists: undefined,
	};
}

/**
 * Give a freshly built row, or one root of a freshly built stamp, the list of
 * the controlled form vnodes below it. The root is not in its own list: every
 * vnode answers for itself (viewManager's reassertControls). There is no list
 * when there are none, so `reassertControls` finds nothing more on the common
 * row.
 *
 * A COMPONENT vnode is walked through, never checked itself: its children are the
 * parent's slot content, which the child places by reference, and a reused row
 * stops the patch at the component — no applyParentUpdate, no re-render — so this
 * list is the only thing that reaches them. The child's OWN template is not in
 * these children; it re-asserts its controls whenever it patches.
 *
 * Skipped: string children (an inline-SVG seed is verbatim
 * markup, never vnodes), and an ISLAND element's children — the D44 contract is
 * that the patcher never reconciles them after the seed, so replaying identity
 * into one would reset a user-edited input inside a third-party widget back to
 * its mount-time value. The island ELEMENT's own `value`/`checked` still counts.
 *
 * PORTALS are walked through: their children are reconciled by patchPortal only
 * when the patch actually reaches the portal vnode, and a cached ancestor returns
 * before that ever happens. The portaled vnodes keep usable `el` links (they live
 * in the outlet), so re-asserting from here is the same work patchAttrs would do.
 *
 * @param {ViewNode & { controls?: ViewNode[] }} vnode
 */
function collectControls(vnode) {
	/** @type {ViewNode[]} */
	const out = [];
	collectInto(vnode, out);
	if (out.length > 0) vnode.controls = out;
}

/**
 * @param {ViewNode} vnode
 * @param {ViewNode[]} out
 */
function collectInto(vnode, out) {
	const children = vnode.children;
	if ('island' in vnode.attrs || typeof children === 'string') return;
	for (let i = 0; i < children.length; i++) {
		const child = children[i];
		if (isControlTag(child.tag) && ('value' in child.attrs || 'checked' in child.attrs)) out.push(child);
		collectInto(child, out);
	}
}

// Two rows sharing a key within one render would share one row state: the second
// would overwrite the first's item and both positions would render the same row.
// The first occurrence keeps the row state (and its cache); every later one is
// built uncached from a throwaway row. The block says so once per session —
// dev-only, behind the inline probe, exactly like viewManager's
// warnDuplicateKey, so production tree-shakes the helper and its once-state away.
let warnedDuplicateListKey = false;
/** @param {unknown} key */
function warnDuplicateListKey(key) {
	if (warnedDuplicateListKey) return;
	warnedDuplicateListKey = true;
	console.warn(
		`[puzzle] duplicate key ${JSON.stringify(key)} in one {#for} pass — keys must be unique ` +
			'within a list; every repeat of the key renders uncached.'
	);
}

// ---- proof mode (development only) ------------------------------------------
//
// A reused row is a claim: building it again would give the same vnodes. Proof
// mode checks the claim. While `globalThis.__PUZZLE_PROVE_ROWS__` is a function,
// every row a pass returns from the cache is also built a second time, on a
// throwaway row state, and the fresh vnodes are compared with the cached ones.
// The function receives one line for each row that differs. A snippet's stamp
// that is kept is the same claim, checked the same way.
//
// The row is not repaired: the pass still returns the cached vnode, so a
// development render shows what a production render shows. Every caller sits
// behind the inline probe, like warnDuplicateListKey, so production tree-shakes
// all of this away.
//
// The second build leaves real state alone. Its row state is the throwaway the
// duplicate-key path builds, so the handlers (`s.h0…`), static subtrees (`s.c`)
// and nested blocks (`s.__lists`) it fills are its own, and a nested list under
// it is built whole from fresh blocks. The row's expressions do run again:
// getters, library functions, and `__bind`. While it runs the view carries
// `__proving`, which keeps those nested passes out of the list counters and
// the binds out of `__bind`'s record (PuzzleView.js). A snippet's body belongs
// to another view, which is not known where it is stamped, so a bind in a
// stamp's second build is recorded as a build's is.

/**
 * @param {import('./PuzzleView.js').PuzzleView} view
 * @param {number} id the site id
 * @param {ListRow} row a row this pass returns from the cache
 * @param {(row: object) => ViewNode} factory
 */
function proveRow(view, id, row, factory) {
	const report = globalThis.__PUZZLE_PROVE_ROWS__;
	if (typeof report !== 'function') return;
	view.__proving = true;
	const found = rebuilt(row.vnode, () => factory(newRow(row.k, row.item, row.i, row.gen)));
	view.__proving = false;
	if (found) {
		report(
			`[puzzle] row cache proof: ${view.constructor.name} list #${id} key ${describe(row.k)} at ${found}`
		);
	}
}

/**
 * A stamp's nodes are compared as the children of one vnode.
 *
 * @param {Record<string, any>} snippet the `<Snippet>` vnode's attributes
 * @param {StampState} s a build this pass keeps
 */
function proveStamp(snippet, s) {
	const report = globalThis.__PUZZLE_PROVE_ROWS__;
	if (typeof report !== 'function') return;
	const found = rebuilt(
		new ViewNode(SNIPPET_TAG, {}, s.n),
		() => new ViewNode(SNIPPET_TAG, {}, snippet.fn({ a: s.a, c: [] }))
	);
	if (found) {
		report(`[puzzle] row cache proof: snippet "${snippet.fits}" (${snippet.params}) at ${found}`);
	}
}

/**
 * Where a kept vnode and a second build of it first differ, or ''. A throw
 * does not leave this function: it would abort a render that succeeds with
 * proof mode off.
 *
 * @param {ViewNode} kept
 * @param {() => ViewNode} build
 * @returns {string}
 */
function rebuilt(kept, build) {
	const path = tagName(kept.tag);
	try {
		return vnodeDiff(kept, build(), path);
	} catch (error) {
		return `${path}: the fresh build threw ${error}`;
	}
}

/**
 * Where a cached vnode and a freshly built one first differ, as
 * `<path>: cached X, fresh Y`, or '' when they are equal.
 *
 * Equal means the same tag, the same key (the very same value, as sameNode
 * matches it), the same attributes with equal values, and equal children. A
 * component vnode's attributes are the child's props and its children are the
 * slot content; the child's own tree is in neither. `el`, `component`,
 * `instance`, `controls` and the other links to the page are never compared.
 *
 * Two things a vnode alone does not say:
 *
 * - A slot marker that showed its fallback holds the built body in `children`
 *   and no thunk (viewManager's `fill`). The fresh marker is filled the same
 *   way first, so the two bodies are compared. A fallback nothing showed is
 *   never built. A marker's slot (`st`) is where its stamps are kept, not
 *   something it shows, so the fresh marker is given the cached one's.
 * - A record prop changes in place, so it is the same value on both sides.
 *   patch() returns early for a reused vnode and never hands the record on, so
 *   a record the mounted child has not seen change is a difference
 *   (propsEqual's revision test).
 *
 * @param {ViewNode} a the cached vnode
 * @param {ViewNode} b the fresh vnode
 * @param {string} path where `a` sits in its row: `tr>td[1]`
 * @returns {string}
 */
function vnodeDiff(a, b, path) {
	if (a.tag !== b.tag) return miss(path + '.tag', tagName(a.tag), tagName(b.tag));
	if (a.isSlot) {
		if (a.attrs.st) b.attrs.st = a.attrs.st;
		if (a.attrs.fallback === null && b.attrs.fallback) {
			b.children = b.attrs.fallback();
			b.attrs.fallback = null;
		}
	}
	let found =
		valueDiff(a.key, b.key, path + '.key', true) ||
		// A text node's value is reported at the node itself, not at `text.value`.
		(a.isText && valueDiff(a.attrs.value, b.attrs.value, path)) ||
		valueDiff(a.attrs, b.attrs, path);
	if (!found && a.component && !propsEqual(b.attrs, b.attrs, a.component)) {
		found = `${path}: a record prop changed since the child last refreshed`;
	}
	if (found) return found;
	const kids = a.children;
	const fresh = b.children;
	// An inline-SVG seed is one string of markup, not a list of vnodes.
	if (typeof kids === 'string' || typeof fresh === 'string') {
		return valueDiff(kids, fresh, path + '.children');
	}
	if (kids.length !== fresh.length) {
		return miss(path + '.children.length', kids.length, fresh.length);
	}
	for (let i = 0; !found && i < kids.length; i++) {
		const step = tagName(kids[i].tag) + (kids.length > 1 ? `[${i}]` : '');
		found = vnodeDiff(kids[i], fresh[i], `${path}>${step}`);
	}
	return found;
}

/**
 * vnodeDiff's question for two attribute values.
 *
 * - A value equals itself. `NaN` equals `NaN` and `+0` equals `-0`, the
 *   rule sameNode uses for keys. For an `exact` value that is the whole rule.
 * - An arrow function equals any arrow function. Every closure the compiler
 *   writes is one, and the throwaway row's handler is a new closure over the
 *   same code, so its identity says nothing. Two kinds of function equal only
 *   themselves. One has a `prototype` (a class, a constructor): it is a value
 *   the row was handed, not a closure the row made. The other sits under an
 *   `@event:bind` key: `__bind` hands out one function per target, so a
 *   different function there is a row holding a stale target.
 * - Two arrays, or two plain objects, are equal when they have the same keys
 *   with equal values, and two arrays also the same length: slot arguments,
 *   an object literal passed as a prop, and a vnode's own attributes.
 * - Two dates are equal when their times are. That is how `changed` compares
 *   a date the row shows, so a row is reused across a new `Date` with the same
 *   time.
 * - Anything else that is an object (a record, a form, any class instance)
 *   equals only itself.
 *
 * @param {any} a the cached value
 * @param {any} b the fresh value
 * @param {string} path
 * @param {boolean} [exact] a key, or a function under an `@event:bind` key
 * @returns {string}
 */
function valueDiff(a, b, path, exact) {
	if (a === b || (a !== a && b !== b)) return '';
	if (exact) return miss(path, a, b);
	if (typeof a === 'function' && typeof b === 'function' && !a.prototype && !b.prototype) return '';
	if (a instanceof Date && b instanceof Date) return valueDiff(a.getTime(), b.getTime(), path);
	const proto = a && typeof a === 'object' && Object.getPrototypeOf(a);
	if (
		(proto === Object.prototype || proto === Array.prototype) &&
		b &&
		typeof b === 'object' &&
		Object.getPrototypeOf(b) === proto
	) {
		// `for…in` skips the holes at the end of an array.
		if (proto === Array.prototype && a.length !== b.length) {
			return miss(path + '.length', a.length, b.length);
		}
		for (const k in { ...a, ...b }) {
			const at = path + '.' + k;
			const found =
				(k in a) !== (k in b)
					? `${at}: only the ${k in a ? 'cached' : 'fresh'} build has it`
					: valueDiff(a[k], b[k], at, k.endsWith(':bind'));
			if (found) return found;
		}
		return '';
	}
	return miss(path, a, b);
}

/**
 * @param {string} path
 * @param {unknown} cached
 * @param {unknown} fresh
 * @returns {string}
 */
function miss(path, cached, fresh) {
	const was = describe(cached);
	const now = describe(fresh);
	// Two objects of one type print alike, so say they are two.
	return `${path}: cached ${was}, fresh ${now === was ? 'another ' : ''}${now}`;
}

/**
 * @param {any} tag an element name or a component class
 * @returns {string}
 */
function tagName(tag) {
	return typeof tag === 'function' ? tag.name : tag;
}
