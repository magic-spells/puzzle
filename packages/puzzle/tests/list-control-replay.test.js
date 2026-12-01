// @vitest-environment jsdom
//
// Controlled form values inside a CACHED subtree (D170, D147).
//
// A row the list block hands back unchanged is reconciled by patch()'s identity
// short-circuit, which does no attr pass at all — so the one thing a full patch
// would still have done, re-asserting `value`/`checked` against the LIVE DOM,
// has to happen here. Two things decide whether it lands on the right elements:
// WHAT the row's `controls` list collects (it must stop at an island and go
// through a portal), and what happens when a cached row is reached through an
// ORDINARY patch: slot expansion clones a row that holds a marker or carries a
// `slot` attribute, on every render, so the patcher never gets such a row as
// the same object. The clone carries the row's `controls`, and the patch of
// the clone ends by re-asserting them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewManager } from '../client-runtime/views/viewManager.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { PORTAL_TAG, SLOT_TAG, ViewNode } from '../client-runtime/views/ViewNode.js';
import { teardownPortals } from '../client-runtime/views/portal.js';
import { listRows } from '../client-runtime/views/listBlock.js';
import { settled } from '../client-runtime/testing/index.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });

// `key={item}` over primitive rows, and a site the compiler marked as carrying
// controlled values.
const CTRL = { key: (item) => item, ctrl: true };

afterEach(() => {
	teardownPortals();
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

/**
 * A block driven straight at a ViewManager. No row here shows a value that can
 * change, so its inputs function lists nothing and the second pass reuses
 * every row. `wrap` puts the rows into the tree that is rendered.
 */
function setup(factory, meta = CTRL, wrap = (rows) => h('ul', {}, rows)) {
	const container = document.createElement('div');
	document.body.appendChild(container);
	const vm = new ViewManager(container, {});
	const view = new PuzzleView({});
	const render = (items = ['a']) => vm.render(wrap(listRows(view, view, 0, items, factory, meta, () => {})));
	return { vm, container, render };
}

/** Count writes to an element's `value` property from this point on. */
function countValueWrites(el) {
	const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
	const counter = { writes: 0 };
	Object.defineProperty(el, 'value', {
		configurable: true,
		get() {
			return desc.get.call(this);
		},
		set(v) {
			counter.writes++;
			desc.set.call(this, v);
		},
	});
	return counter;
}

describe('what a cached row re-asserts', () => {
	it('stops at an island element and leaves its seeded input alone', () => {
		const { container, render } = setup((s) =>
			h('li', { key: s.k }, [
				h('input', { class: 'bound', value: 'bound' }, []),
				// D44 island: the patcher never reconciles these children after the
				// seed, so identity replay must not either.
				h('div', { island: true }, [h('input', { class: 'seeded', value: 'seed' }, [])]),
			])
		);
		render();

		const bound = container.querySelector('.bound');
		const seeded = container.querySelector('.seeded');
		// The user (or the widget that owns the island) moves both out of band.
		bound.value = 'typed';
		seeded.value = 'widget';

		render();

		expect(bound.value).toBe('bound');
		expect(seeded.value).toBe('widget');
	});

	it('collects through a Portal, which a cached ancestor never lets patchPortal reach', () => {
		const { render } = setup((s) =>
			h('li', { key: s.k }, [new ViewNode(PORTAL_TAG, {}, [h('input', { class: 'far', value: 'bound' }, [])])])
		);
		render();

		const far = document.querySelector('.far');
		expect(far.value).toBe('bound');
		far.value = 'typed';

		render();

		expect(far.value).toBe('bound');
	});

	it('puts back a <select> option the user picked out of band', () => {
		const option = (value) => h('option', { value }, [text(value)]);
		const { container, render } = setup((s) =>
			h('li', { key: s.k }, [h('select', { value: 'b' }, [option('a'), option('b')])])
		);
		render();

		const select = container.querySelector('select');
		select.value = 'a';

		render();

		expect(select.value).toBe('b');
	});
});

describe('a cached control reached through an ordinary patch', () => {
	it('re-asserts itself when slot expansion cloned the row around it', () => {
		// Slot expansion clones every vnode on the path to a marker — the row root
		// included. The input INSIDE it is still the same cached object on both
		// sides of the patch, so it also re-asserts itself.
		const { container, render } = setup((s) =>
			h('li', { key: s.k }, [
				h('input', { class: 'bound', value: 'bound' }, []),
				new ViewNode(SLOT_TAG, { name: 'body' }, [text('fallback')]),
			])
		);
		render();

		const bound = container.querySelector('.bound');
		expect(container.textContent).toContain('fallback');
		bound.value = 'typed';

		render();

		expect(bound.value).toBe('bound');
	});

	// The three shapes in which the patcher only ever gets a clone of the row.
	// In each the control sits under an element that is NOT cloned, so the patch
	// of the clone stops at that element: it is the same object as last render.
	// Only the row's list reaches the control.
	const field = () => h('label', {}, [h('input', { class: 'bound', value: 'bound' }, [])]);
	const marker = () => new ViewNode(SLOT_TAG, { name: 'body' }, [text('fallback')]);

	class Card extends PuzzleView {
		render() {
			return h('div', { class: 'card' }, [new ViewNode(SLOT_TAG, {}, [])]);
		}
	}

	class Field extends PuzzleView {
		render() {
			return h('div', { class: 'field' }, [new ViewNode(SLOT_TAG, { name: 'field' }, [])]);
		}
	}

	it.each([
		['an element row that holds a marker', (s) => h('li', { key: s.k }, [field(), marker()]), undefined],
		['a component row that holds a marker', (s) => h(Card, { key: s.k }, [field(), marker()]), undefined],
		[
			'a row that fills a named slot',
			(s) => h('li', { key: s.k, slot: 'field' }, [field()]),
			(rows) => h('ul', {}, [h(Field, {}, rows)]),
		],
	])('re-asserts a control below an element of %s', async (_name, factory, wrap) => {
		const { container, render } = setup(factory, CTRL, wrap);
		render();
		await settled();

		const bound = container.querySelector('.bound');
		bound.value = 'typed';

		render();
		await settled();

		expect(container.querySelector('.bound')).toBe(bound);
		expect(bound.value).toBe('bound');
	});

	it('replays a cached control row exactly once', () => {
		// The row root IS the control, so it is in its own `controls` list: the
		// list re-assert runs, and the element-level one must not run again.
		const { container, render } = setup((s) => h('input', { key: s.k, class: 'bound', value: 'bound' }, []));
		render();

		const bound = container.querySelector('.bound');
		bound.value = 'typed';
		const writes = countValueWrites(bound);

		render();

		expect(bound.value).toBe('bound');
		expect(writes.writes).toBe(1);
	});
});

// A site the compiler did not mark as carrying controls builds no `controls`
// list (a `{...spread}` can bring a `value` the compiler never sees). A control
// at such a row's root re-asserts itself through patch()'s tag test, so the
// keyed pass must still hand it to patch(), moved or not.
describe('a cached control row with no list of its own', () => {
	const UNMARKED = { key: (item) => item };
	const row = (s) => h('input', { key: s.k, value: 'bound' }, []);

	it('is re-asserted when no row moved', () => {
		const { container, render } = setup(row, UNMARKED);
		render(['a', 'b']);

		const [a, b] = container.querySelectorAll('input');
		b.value = 'typed';

		render(['a', 'b']);

		expect(a.value).toBe('bound');
		expect(b.value).toBe('bound');
	});

	it('is re-asserted in a row a reorder moved', () => {
		const { container, render } = setup(row, UNMARKED);
		render(['a', 'b', 'c']);

		const [a, b, c] = container.querySelectorAll('input');
		a.value = 'typed';
		c.value = 'typed';

		render(['c', 'b', 'a']);

		expect([...container.querySelectorAll('input')]).toEqual([c, b, a]);
		expect(a.value).toBe('bound');
		expect(c.value).toBe('bound');
	});
});
