// @vitest-environment jsdom
//
// A component removed with an out animation or a hide hook is not torn down at
// once: its tree stays until the leave ends. That tree can hold vnodes its
// caller made (slot content), and a caller that keeps vnodes from one render to
// the next hands the same objects to the next mount while the leaving tree
// still holds them. The leaving tree must end with what IT mounted: its own
// component instances, its own elements' refs, its own `outside` listeners and
// its own portals, never those of the mount that replaced it.
//
// The fixtures are compiled templates (tests/fixtures/leaving-tree, `npm run
// build:leaving-tree`). `ref=` is a compile error inside a `{#for}`, so the ref
// case is content the compiler keeps on the view (a static subtree), not a row.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeAnimate, mountView, settled } from '../client-runtime/testing/index.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode, SLOT_TAG } from '../client-runtime/views/ViewNode.js';
import { teardownPortals } from '../client-runtime/views/portal.js';
import { made, heard } from './fixtures/leaving-tree/log.js';
import Item from './fixtures/leaving-tree/Item.compiled.js';
import Panel from './fixtures/leaving-tree/Panel.compiled.js';
import HookPanel from './fixtures/leaving-tree/HookPanel.compiled.js';
import Frame from './fixtures/leaving-tree/Frame.compiled.js';
import Tabs from './fixtures/leaving-tree/Tabs.compiled.js';
import HookTabs from './fixtures/leaving-tree/HookTabs.compiled.js';
import FrameTabs from './fixtures/leaving-tree/FrameTabs.compiled.js';
import Reopen from './fixtures/leaving-tree/Reopen.compiled.js';
import Nest from './fixtures/leaving-tree/Nest.compiled.js';
import Extras from './fixtures/leaving-tree/Extras.compiled.js';
import Still from './fixtures/leaving-tree/Still.compiled.js';

class Todo extends PuzzleModel {
	static schema = { id: Puzzle.string().primary(), name: Puzzle.string() };
}

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);

// The two kinds of list a row is kept over: store records, and plain objects.
const KINDS = ['record', 'plain'];

let animate;
let view;

/**
 * Mount a host over two todos, attached so `outside` clicks reach it. The
 * todos are store records, or plain objects handed in as a prop.
 */
async function mountHost(Host, kind = 'record') {
	const store = new Store({ todo: Todo });
	const todos = [
		{ id: 'a', name: 'A' },
		{ id: 'b', name: 'B' },
	];
	for (const todo of todos) store.createRecord('todo', todo);
	view = await mountView(Host, { store, props: kind === 'plain' ? { todos } : {} });
	document.body.appendChild(view.container);
	return view;
}

async function set(key, value) {
	view.instance.setState(key, value);
	await settled();
}

/** End every running out animation, and let the teardown behind it run. */
async function finish() {
	animate.finishAll();
	await settled();
}

const live = (Class) => made.filter((v) => v instanceof Class && !v.isDestroyed);
const dead = (Class) => made.filter((v) => v instanceof Class && v.isDestroyed);

/**
 * The page holds one wrapper, and the two Items on it are the two live ones:
 * no Item on screen is destroyed, and no live Item is off screen.
 */
function expectOneLiveSet(Wrapper = Panel) {
	expect(live(Wrapper)).toHaveLength(1);
	expect(document.querySelectorAll('.panel')).toHaveLength(1);
	const shown = [...document.querySelectorAll('.item')];
	expect(shown).toHaveLength(2);
	expect(live(Item).map((item) => item.element)).toEqual(shown);
}

/** A host that keeps one vnode for good, the plainest form of a cache. */
function keeping(Wrapper) {
	return class Kept extends PuzzleView {
		created() {
			this.setState({ tab: 'one' });
			this.kept = [h('li', { class: 'kept' })];
		}
		render() {
			return h('div', {}, [h(Wrapper, { key: this.getData().tab }, this.kept)]);
		}
	};
}

beforeEach(() => {
	made.length = 0;
	heard.length = 0;
	animate = installFakeAnimate();
});

afterEach(() => {
	view?.destroy();
	view = undefined;
	animate.uninstall();
	teardownPortals();
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

describe('a keyed wrapper that leaves, and the wrapper that replaces it', () => {
	for (const kind of KINDS) {
		it(`keeps the components the new wrapper mounted (${kind} rows)`, async () => {
			await mountHost(Tabs, kind);
			const first = live(Item);
			await set('tab', 'two');
			// Both wrappers are on the page while the old one fades.
			expect(document.querySelectorAll('.panel')).toHaveLength(2);
			expect(live(Item)).toHaveLength(4);

			await finish();
			expect(first.every((item) => item.isDestroyed)).toBe(true);
			expectOneLiveSet();
		});
	}

	it('keeps the outside listeners the new wrapper attached', async () => {
		await mountHost(Tabs);
		await set('tab', 'two');
		await finish();

		// A click inside row `a` is outside row `b` only. A listener left on the
		// document for an old, detached row would hear it as outside both.
		view.container.querySelector('li').click();
		expect(heard).toEqual(['b']);
		heard.length = 0;
		document.body.click();
		expect(heard).toEqual(['a', 'b']);
	});

	it('keeps a ref on the element the new wrapper mounted', async () => {
		await mountHost(Still);
		const before = view.instance.refs.still;
		await set('tab', 'two');
		const after = view.instance.refs.still;
		expect(after).not.toBe(before);

		await finish();
		expect(before.isConnected).toBe(false);
		expect(view.instance.refs.still).toBe(after);
		expect(after.isConnected).toBe(true);
	});

	it('holds for a wrapper with a hide hook and no animation', async () => {
		await mountHost(HookTabs);
		const first = live(Item);
		await set('tab', 'two');

		expect(animate.animations).toHaveLength(0);
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		expectOneLiveSet(HookPanel);
	});

	it('holds for two wrappers leaving at once, and a third on the page', async () => {
		await mountHost(Tabs);
		await set('tab', 'two');
		await set('tab', 'three');
		expect(document.querySelectorAll('.panel')).toHaveLength(3);
		expect(live(Item)).toHaveLength(6);

		await finish();
		expect(dead(Item)).toHaveLength(4);
		expectOneLiveSet();
	});

	it('holds for a wrapper whose root is a wrapper with its own out animation', async () => {
		await mountHost(FrameTabs);
		const first = live(Item);
		await set('tab', 'two');

		// Frame's leave ends, and its root Panel starts one of its own.
		await finish();
		expect(dead(Frame)).toHaveLength(1);
		expect(live(Panel)).toHaveLength(2);
		expect(first.some((item) => item.isDestroyed)).toBe(false);

		await finish();
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		expect(live(Frame)).toHaveLength(1);
		expectOneLiveSet();
	});

	it('holds when the leaving wrapper is destroyed before its animation ends', async () => {
		await mountHost(Tabs);
		const [leaving] = live(Panel);
		const first = live(Item);
		await set('tab', 'two');

		leaving.destroy();
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		expectOneLiveSet();

		// The animation ending later finds nothing left to do.
		await finish();
		expectOneLiveSet();
	});

	it('keeps the portals and the islands the new wrapper mounted', async () => {
		await mountHost(Extras);
		const first = live(Item);
		await set('tab', 'two');
		// Third-party code owns an island's children.
		const isles = [...document.querySelectorAll('.panel')].at(-1).querySelectorAll('.isle');
		isles[0].textContent = 'theirs';

		await finish();
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		// Each live Item is in the portal outlet, and nothing else is there.
		expect(live(Item).map((item) => item.element)).toEqual([
			...document.querySelectorAll('[data-puzzle-portal] .item'),
		]);
		expect(document.querySelectorAll('[data-puzzle-portal] .remote')).toHaveLength(2);
		expect([...document.querySelectorAll('.isle')]).toEqual([...isles]);
		expect(isles[0].textContent).toBe('theirs');
		isles[0].click();
		expect(heard).toEqual(['b']);
	});

	it('copies nothing when the wrapper is removed at once', async () => {
		class Plain extends PuzzleView {
			render() {
				return h('section', {}, [h(SLOT_TAG)]);
			}
		}
		const reads = vi.spyOn(PuzzleView.prototype, '_vnodeTree');
		await mountHost(keeping(Plain));
		await set('tab', 'two');
		expect(reads).not.toHaveBeenCalled();
		view.destroy();

		// The same swap with a wrapper that leaves does take the copy.
		await mountHost(keeping(Panel));
		await set('tab', 'two');
		expect(reads).toHaveBeenCalled();
	});
});

describe('a list inside a wrapper that leaves, closed and opened again', () => {
	for (const kind of KINDS) {
		it(`keeps the rows the new wrapper mounted (${kind} rows)`, async () => {
			await mountHost(Reopen, kind);
			const first = live(Item);
			await set('open', false);
			await set('open', true);
			expect(live(Item)).toHaveLength(4);

			await finish();
			expect(first.every((item) => item.isDestroyed)).toBe(true);
			expectOneLiveSet();
		});

		it(`holds for closed, opened and closed again inside one leave (${kind} rows)`, async () => {
			await mountHost(Reopen, kind);
			await set('open', false);
			await set('open', true);
			await set('open', false);
			await set('open', true);
			expect(document.querySelectorAll('.panel')).toHaveLength(3);

			await finish();
			expect(dead(Item)).toHaveLength(4);
			expectOneLiveSet();
		});
	}

	it('holds for a leaving wrapper inside a leaving wrapper', async () => {
		await mountHost(Nest);
		const first = live(Item);
		// The inner wrapper starts to leave, then the outer one around it.
		await set('inner', false);
		await set('outer', false);
		view.instance.setState({ inner: true, outer: true });
		await settled();
		expect(live(Panel)).toHaveLength(4);

		await finish();
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		expect(live(Panel)).toHaveLength(2);
		expect(document.querySelectorAll('.panel')).toHaveLength(2);
		const shown = [...document.querySelectorAll('.item')];
		expect(shown).toHaveLength(2);
		expect(live(Item).map((item) => item.element)).toEqual(shown);
	});

	// Only the router restores a leaving view: an overlap leaver, when a later
	// navigation fails. The restored view renders once, against its copies.
	it('patches a restored wrapper in place, and its rows are the same rows', async () => {
		await mountHost(Reopen);
		const [leaving] = live(Panel);
		const rows = [...document.querySelectorAll('li')];
		await set('open', false);

		const render = vi.spyOn(leaving, 'render');
		leaving._restoreFromLeaving();
		leaving.refresh();
		expect(render).toHaveBeenCalledTimes(2);
		expect([...document.querySelectorAll('li')]).toEqual(rows);
		expect(made).toHaveLength(3);
		expect(live(Item)).toHaveLength(2);

		// Its out animation was cancelled, so the removal it came from completes.
		await settled();
		expect(made.every((v) => v.isDestroyed)).toBe(true);
		expect(document.querySelector('.panel')).toBeNull();
		await set('open', true);
		expectOneLiveSet();
	});
});
