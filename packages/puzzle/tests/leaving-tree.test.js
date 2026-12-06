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
import { PuzzleApp } from '../client-runtime/app.js';
import { memoryRouter } from '../client-runtime/router/modes.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { teardownPortals } from '../client-runtime/views/portal.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode } from '../client-runtime/views/ViewNode.js';
import { made, heard, hold } from './fixtures/leaving-tree/log.js';
import Item from './fixtures/leaving-tree/Item.compiled.js';
import Panel from './fixtures/leaving-tree/Panel.compiled.js';
import HookPanel from './fixtures/leaving-tree/HookPanel.compiled.js';
import Frame from './fixtures/leaving-tree/Frame.compiled.js';
import Tabs from './fixtures/leaving-tree/Tabs.compiled.js';
import HookTabs from './fixtures/leaving-tree/HookTabs.compiled.js';
import FrameTabs from './fixtures/leaving-tree/FrameTabs.compiled.js';
import StoreTabs from './fixtures/leaving-tree/StoreTabs.compiled.js';
import StampTabs from './fixtures/leaving-tree/StampTabs.compiled.js';
import Reopen from './fixtures/leaving-tree/Reopen.compiled.js';
import Nest from './fixtures/leaving-tree/Nest.compiled.js';
import Extras from './fixtures/leaving-tree/Extras.compiled.js';
import Still from './fixtures/leaving-tree/Still.compiled.js';
import Shrink from './fixtures/leaving-tree/Shrink.compiled.js';

class Todo extends PuzzleModel {
	static schema = { id: Puzzle.string().primary(), name: Puzzle.string() };
}

class Ui extends PuzzleModel {
	static schema = { id: Puzzle.string().primary(), tab: Puzzle.string() };
}

const models = { todo: Todo, ui: Ui };

let animate;
let view;
let app;

/** Two todos, and the record StoreTabs keys its wrapper by. */
function seed(store) {
	store.createRecord('todo', { id: 'a', name: 'A' });
	store.createRecord('todo', { id: 'b', name: 'B' });
	store.createRecord('ui', { id: '1', tab: 'one' });
	return store;
}

/** Mount a host, attached so `outside` clicks reach it. */
async function mountHost(Host) {
	view = await mountView(Host, { store: seed(new Store(models)) });
	document.body.appendChild(view.container);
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
 * The page holds one wrapper, and the Items on it are the live ones: no Item
 * on screen is destroyed, and no live Item is off screen.
 */
function expectOneLiveSet(Wrapper = Panel, count = 2) {
	expect(live(Wrapper)).toHaveLength(1);
	expect(document.querySelectorAll('.panel')).toHaveLength(1);
	const shown = [...document.querySelectorAll('.item')];
	expect(shown).toHaveLength(count);
	expect(live(Item).map((item) => item.element)).toEqual(shown);
}

beforeEach(() => {
	made.length = 0;
	heard.length = 0;
	hold.until = null;
	animate = installFakeAnimate();
});

afterEach(() => {
	view?.destroy();
	app?.unmount();
	view = app = undefined;
	animate.uninstall();
	teardownPortals();
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

describe('a keyed wrapper that leaves, and the wrapper that replaces it', () => {
	it('keeps the components the new wrapper mounted', async () => {
		await mountHost(Tabs);
		const first = live(Item);
		await set('tab', 'two');
		// Both wrappers are on the page while the old one fades.
		expect(document.querySelectorAll('.panel')).toHaveLength(2);
		expect(live(Item)).toHaveLength(4);

		await finish();
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		expectOneLiveSet();
	});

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

	it('holds for a hide hook with no animation, over rows that are components with slot content', async () => {
		await mountHost(HookTabs);
		const first = live(Item);
		await set('tab', 'two');

		expect(animate.animations).toHaveLength(0);
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		expectOneLiveSet(HookPanel);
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

	// A view inside the leaving tree is not leaving itself, so it still renders.
	it('holds when the write that swaps the wrapper renders its rows again', async () => {
		await mountHost(StoreTabs);
		const ui = view.store.findOne('ui', '1');
		for (const tab of ['two', 'three']) {
			ui.update({ tab });
			await settled();
			await finish();
			expectOneLiveSet();
		}
		expect(dead(Item)).toHaveLength(4);
	});

	it('holds for a row component that first renders while its wrapper leaves', async () => {
		await mountHost(StoreTabs);
		const { store } = view;
		let release;
		hold.until = new Promise((resolve) => (release = resolve));
		// A third row arrives, and the swap comes while its Card's data() is
		// pending. settled() would wait for that data(), so the store is flushed
		// by hand.
		store.createRecord('todo', { id: 'c', name: 'C' });
		store.flush();
		store.findOne('ui', '1').update({ tab: 'two' });
		store.flush();
		expect(document.querySelectorAll('.panel')).toHaveLength(2);
		expect(live(Item)).toHaveLength(2);

		release();
		await settled();
		expect(live(Item)).toHaveLength(6);

		await finish();
		expect(dead(Item)).toHaveLength(3);
		expectOneLiveSet(Panel, 3);

		// Each Card on the page still ends the Item it mounted.
		view.destroy();
		expect(live(Item)).toHaveLength(0);
	});

	// A hybrid page: the router takes over a prerendered container, and every
	// component on the page is built before the first mount. A slot marker
	// keeps the nodes its snippet was stamped with then, so the new wrapper
	// gets the same vnodes from it as it gets from a host's rows.
	it.each([
		['the rows of the host', StoreTabs],
		['the nodes a slot marker keeps for its snippet', StampTabs],
	])('holds for the first swap on a prerendered page, over %s', async (_name, Host) => {
		const target = document.body.appendChild(document.createElement('div'));
		target.setAttribute('data-puzzle-ssg', '');
		app = new PuzzleApp({
			target,
			models,
			routes: [{ path: '/', view: Host }],
			routerMode: memoryRouter(),
			beforeMount: ({ store }) => seed(store),
		});
		await app.mount();
		const first = live(Item);
		expect(first).toHaveLength(2);

		app.store.findOne('ui', '1').update({ tab: 'two' });
		app.store.flush();
		expect(live(Item)).toHaveLength(4);

		await finish();
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		expectOneLiveSet();
	});
});

describe('a list inside a wrapper that leaves, closed and opened again', () => {
	it('keeps the rows the new wrapper mounted', async () => {
		await mountHost(Reopen);
		const first = live(Item);
		await set('open', false);
		await set('open', true);
		expect(live(Item)).toHaveLength(4);

		await finish();
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		expectOneLiveSet();
	});

	it('holds for closed, opened and closed again inside one leave', async () => {
		await mountHost(Reopen);
		await set('open', false);
		await set('open', true);
		await set('open', false);
		await set('open', true);
		expect(document.querySelectorAll('.panel')).toHaveLength(3);

		await finish();
		expect(dead(Item)).toHaveLength(4);
		expectOneLiveSet();
	});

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

		leaving._restoreFromLeaving();
		leaving.refresh();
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

describe('a wrapper with no key, after a list with no keys', () => {
	// The patch pairs these children by index, so the new wrapper mounts before
	// the old one is removed. In development the framework warns about both the
	// list and the wrapper.
	it('holds when the list shrinks and the wrapper is replaced', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await mountHost(Shrink);
		const first = live(Item);
		await set('notes', []);
		expect(document.querySelectorAll('.panel')).toHaveLength(2);

		await finish();
		expect(first.every((item) => item.isDestroyed)).toBe(true);
		expectOneLiveSet();
	});
});

// In development mount() reads a view's `events` before it makes the view's
// manager. A getter that throws there leaves the child on its vnode with no
// manager, and the wrapper around it must still leave.
describe('a wrapper that leaves around a child with no manager', () => {
	it('runs its hide hook and gives way to the next wrapper', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const hidden = vi.fn();
		class Broken extends PuzzleView {
			get events() {
				throw new Error('no events');
			}
		}
		class Hooked extends PuzzleView {
			viewWillHide() {
				hidden();
			}
			render() {
				return new ViewNode('section', {}, [new ViewNode(Broken, {}, [])]);
			}
		}
		class Host extends PuzzleView {
			render() {
				return new ViewNode('div', {}, [new ViewNode(Hooked, { key: this.getData().tab ?? 'one' }, [])]);
			}
		}

		view = await mountView(Host);
		await set('tab', 'two');

		expect(hidden).toHaveBeenCalledTimes(1);
		expect(view.container.querySelectorAll('section')).toHaveLength(1);
	});
});
