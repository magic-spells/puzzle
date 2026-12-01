// @vitest-environment jsdom
//
// How much work a list does for one change (D170, "Work gates"), and what an
// app author can notice of the rule behind it (D170, "Consequences").
//
// A row is built again when a value it shows has changed since it was last
// built, and at no other time. The views are compiler output
// (tests/fixtures/row-gates, `npm run build:row-gates`) with 1,000 rows, and
// every count is one the development counters already keep: a `list-rows`
// event is one pass of one list with the rows it built and reused, a `render`
// event is one render of one view, a `data` event is one data() run.
//
// Proof mode stays on (tests/setup.js): it is not counted, and it checks every
// row these passes reuse.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountView, settled } from '../client-runtime/testing/index.js';
import { devperfInstallSink } from '../client-runtime/devperf.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import SelectRows from './fixtures/row-gates/SelectRows.compiled.js';
import SlotCells from './fixtures/row-gates/SlotCells.compiled.js';
import PropCells from './fixtures/row-gates/PropCells.compiled.js';
import RelatedRows from './fixtures/row-gates/RelatedRows.compiled.js';
import TagRows from './fixtures/row-gates/TagRows.compiled.js';
import GridRows from './fixtures/row-gates/GridRows.compiled.js';
import BoundRows from './fixtures/row-gates/BoundRows.compiled.js';
import StampCells from './fixtures/row-gates/StampCells.compiled.js';
import GroupCells from './fixtures/row-gates/GroupCells.compiled.js';
import WindowCells from './fixtures/row-gates/WindowCells.compiled.js';
import PickRows from './fixtures/row-gates/PickRows.compiled.js';
import NoteCells from './fixtures/row-gates/NoteCells.compiled.js';

const ROWS = 1000;

class Author extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		name: Puzzle.string(),
	};
}

class Row extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		label: Puzzle.string(),
		note: Puzzle.string(),
		authorId: Puzzle.string(),
		author: Puzzle.belongsTo('author'),
	};

	get shout() {
		return this.label.toUpperCase();
	}
}

const fields = (i) => ({ id: `r${i}`, label: `row ${i}`, note: `note ${i}` });
const plainRows = (n = ROWS) => Array.from({ length: n }, (_, i) => fields(i));

function recordStore(n = ROWS) {
	const store = new Store({ row: Row, author: Author });
	store.createRecord('author', { id: 'u1', name: 'Ada' });
	for (let i = 0; i < n; i++) store.createRecord('row', { ...fields(i), authorId: 'u1' });
	return store;
}

const handles = [];

afterEach(() => {
	handles.splice(0).forEach((handle) => handle.destroy());
	vi.restoreAllMocks();
});

/** Mount a fixture over the store's records, or over `state` when it is given. */
async function mount(View, { store = new Store({ row: Row, author: Author }), state } = {}) {
	const view = await mountView(View, { store });
	handles.push(view);
	if (state) await work(() => view.instance.setState(state));
	return view;
}

/**
 * Run one change and count the work it caused: rows built and reused over
 * every list pass, each pass on its own in `lists`, and the renders and data()
 * runs of the row component.
 */
async function work(change) {
	const seen = { built: 0, reused: 0, lists: [], cellRenders: 0, cellDataRuns: 0 };
	const off = devperfInstallSink((event) => {
		if (event.type === 'list-rows') {
			seen.built += event.built;
			seen.reused += event.cached;
			seen.lists.push({ built: event.built, reused: event.cached });
		} else if (event.viewName === 'Cell') {
			if (event.type === 'render') seen.cellRenders++;
			if (event.type === 'data') seen.cellDataRuns++;
		}
	});
	try {
		change();
		await settled();
	} finally {
		off();
	}
	return seen;
}

const select = (view, id) => work(() => view.instance.setState({ selected: id }));
const classes = (view, selector) => view.findAll(selector).map((el) => el.className);

describe('work gates: 1,000 rows', () => {
	it('select one row, plain items: 2 rows built', async () => {
		const view = await mount(SelectRows, { state: { plain: plainRows() } });
		await select(view, 'r1');

		const seen = await select(view, 'r2');

		expect(seen).toMatchObject({ built: 2, reused: ROWS - 2 });
		expect(classes(view, 'li').slice(0, 4)).toEqual(['', '', 'on', '']);
	});

	it('create 1,000 rows, then the first select: 2 rows built', async () => {
		// The first update after the rows were created. A row stores its values
		// on its first build, so it is not built a second time here.
		const view = await mount(SelectRows, { state: { plain: plainRows(), selected: 'r1' } });
		expect(await select(view, 'r2')).toMatchObject({ built: 2, reused: ROWS - 2 });

		// With nothing selected before, one row changes what it shows.
		const fresh = await mount(SelectRows, { state: { plain: plainRows() } });
		expect(await select(fresh, 'r2')).toMatchObject({ built: 1, reused: ROWS - 1 });
	});

	it('update one plain row: 1 row built', async () => {
		const rows = plainRows();
		const view = await mount(SelectRows, { state: { plain: rows } });

		const next = rows.map((row, i) => (i === 500 ? { ...row, label: 'changed' } : row));
		const seen = await work(() => view.instance.setState({ plain: next }));

		expect(seen).toMatchObject({ built: 1, reused: ROWS - 1 });
		expect(view.findAll('li')[500].textContent).toBe('changed');
	});

	it('swap two plain rows: 0 rows built', async () => {
		const rows = plainRows();
		const view = await mount(SelectRows, { state: { plain: rows } });

		const next = [...rows];
		[next[1], next[998]] = [next[998], next[1]];
		const seen = await work(() => view.instance.setState({ plain: next }));

		expect(seen).toMatchObject({ built: 0, reused: ROWS });
		expect(view.findAll('li')[1].textContent).toBe('row 998');
		expect(view.findAll('li')[998].textContent).toBe('row 1');
	});

	it('change one unrelated piece of state: 0 rows built', async () => {
		const view = await mount(SelectRows, { state: { plain: plainRows() } });

		const seen = await work(() => view.instance.setState({ title: 'Renamed' }));

		expect(seen).toMatchObject({ built: 0, reused: ROWS });
		expect(view.find('h1').textContent).toBe('Renamed');
	});

	// The selection reaches a row component in one of two ways. In the content
	// the row passes, the child renders again and runs no data(). As a prop, the
	// child refreshes, as it does for any changed prop, and that runs its data().
	describe.each([
		['plain items', () => ({ state: { plain: plainRows() } })],
		['store records', () => ({ store: recordStore() })],
	])('select one row, %s handed to a row component', (_name, options) => {
		it('2 rows built, 2 child renders, 0 child data() runs', async () => {
			const view = await mount(SlotCells, options());
			await select(view, 'r1');

			const seen = await select(view, 'r2');

			expect(seen).toMatchObject({ built: 2, reused: ROWS - 2, cellRenders: 2, cellDataRuns: 0 });
			expect(classes(view, 'li b').slice(0, 4)).toEqual(['', '', 'on', '']);
		});

		it('the selection as a prop: 2 rows built, 2 child renders, 2 child data() runs', async () => {
			const view = await mount(PropCells, options());
			await select(view, 'r1');

			const seen = await select(view, 'r2');

			expect(seen).toMatchObject({ built: 2, reused: ROWS - 2, cellRenders: 2, cellDataRuns: 2 });
			expect(classes(view, 'li').slice(0, 4)).toEqual(['', '', 'on', '']);
		});
	});

	it('a row that shows a relation and a getter, unrelated parent render: 0 rows built', async () => {
		const store = recordStore();
		const view = await mount(RelatedRows, { store });
		expect(view.findAll('li')[3].textContent).toBe('Ada: ROW 3');

		const seen = await work(() => view.instance.setState({ title: 'Renamed' }));
		expect(seen).toMatchObject({ built: 0, reused: ROWS });

		// The getter's value is what the row lists, so a change to it is seen.
		const changed = await work(() => store.findOne('row', 'r3').update({ label: 'three' }));
		expect(changed).toMatchObject({ built: 1, reused: ROWS - 1 });
		expect(view.findAll('li')[3].textContent).toBe('Ada: THREE');
	});

	it('a row whose handler is not cached and reads view data, any update: 1,000 rows built', async () => {
		const view = await mount(TagRows, { state: { rows: plainRows() } });

		const seen = await work(() => view.instance.setState({ title: 'Renamed' }));
		expect(seen).toMatchObject({ built: ROWS, reused: 0 });

		// Which is what keeps the handler current: it closes over this render's data.
		await work(() => view.instance.setState({ mode: 'b' }));
		await view.click(view.findAll('button')[2]);
		expect(view.instance.seen).toEqual([['r2', 'b']]);
	});

	it('rows by columns, one cell changes: every outer row built, 1 inner row built', async () => {
		const rows = Array.from({ length: ROWS }, (_, i) => ({ id: `r${i}`, a: `a${i}`, b: `b${i}`, c: `c${i}` }));
		const view = await mount(GridRows, { state: { rows } });

		const next = rows.map((row, i) => (i === 5 ? { ...row, b: 'changed' } : row));
		const seen = await work(() => view.instance.setState({ rows: next }));

		// One pass over the rows, and one pass over the three cells of each row.
		const outer = seen.lists.filter((list) => list.built + list.reused === ROWS);
		const inner = seen.lists.filter((list) => list.built + list.reused === 3);
		expect(outer).toEqual([{ built: ROWS, reused: 0 }]);
		expect(inner).toHaveLength(ROWS);
		expect(inner.reduce((sum, list) => sum + list.built, 0)).toBe(1);
		expect(view.findAll('tr')[5].textContent).toBe('a5changedc5');
	});
});

// A row that is a snippet, stamped by a child list (D170, "A list drawn
// through a snippet"). A slot marker stamps its snippet again when a value the
// body shows has changed, and at no other time, so the row component under it
// renders only then.
describe('work gates: rows that are snippets', () => {
	describe.each([
		['a list of 1,000 rows', StampCells, 0],
		// Rows 1 to 20 are inside the window, and each row component is handed
		// its index, so a row that moved renders.
		['the virtual-list piece, 28 of 1,000 rows shown', WindowCells, 2],
	])('%s', (_name, View, swapped) => {
		it('select one row: 2 row components render', async () => {
			const view = await mount(View, { state: { rows: plainRows() } });
			await select(view, 'r1');

			const seen = await select(view, 'r2');

			expect(seen.cellRenders).toBe(2);
			expect(classes(view, 'li b').slice(0, 4)).toEqual(['', '', 'on', '']);
		});

		it('update one row: 1 row component renders', async () => {
			const rows = plainRows();
			const view = await mount(View, { state: { rows } });

			const next = rows.map((row, i) => (i === 3 ? { ...row, label: 'changed' } : row));
			const seen = await work(() => view.instance.setState({ rows: next }));

			expect(seen.cellRenders).toBe(1);
			expect(view.findAll('li')[3].textContent).toBe('changed/note 3changed');
		});

		it(`swap two rows: ${swapped} row components render`, async () => {
			const rows = plainRows();
			const view = await mount(View, { state: { rows } });

			const next = [...rows];
			[next[1], next[20]] = [next[20], next[1]];
			const seen = await work(() => view.instance.setState({ rows: next }));

			expect(seen.cellRenders).toBe(swapped);
			expect(view.findAll('li')[1].textContent).toBe('row 20/note 20row 20');
			expect(view.findAll('li')[20].textContent).toBe('row 1/note 1row 1');
		});

		it('change one unrelated piece of state: 0 row components render', async () => {
			const view = await mount(View, { state: { rows: plainRows() } });

			const seen = await work(() => view.instance.setState({ title: 'Renamed' }));

			expect(seen.cellRenders).toBe(0);
			expect(view.find('h1').textContent).toBe('Renamed');
		});
	});

	// A row that declares a snippet is built on every pass, and the snippet
	// with it. Its state at each marker lasts as long as the row's own state,
	// which a row with a key keeps.
	it('a snippet declared in a row, unrelated parent render: 0 row components render', async () => {
		const groups = Array.from({ length: 10 }, (_, g) => ({
			id: `g${g}`,
			name: `group ${g}`,
			rows: plainRows(ROWS / 10),
		}));
		const view = await mount(GroupCells, { state: { groups } });

		const seen = await work(() => view.instance.setState({ title: 'Renamed' }));

		expect(seen.cellRenders).toBe(0);
		expect(view.findAll('li b')[100].textContent).toBe('group 1: row 0');
	});

	// The row hands its item to the marker and shows nothing of it.
	it('a row that holds a slot marker, unrelated parent render: 0 rows built', async () => {
		const view = await mount(StampCells, { state: { rows: plainRows() } });

		const seen = await work(() => view.instance.setState({ title: 'Renamed' }));

		expect(seen).toMatchObject({ built: 0, reused: ROWS });
	});
});

describe('what an app author can notice', () => {
	it('a plain row is reused, and still shows a field that was changed in place', async () => {
		const rows = plainRows();
		const view = await mount(SelectRows, { state: { plain: rows } });
		const row = view.findAll('li')[3];

		// A copy of every item that shows the same values: no row is built.
		const copies = await work(() => view.instance.setState({ plain: rows.map((item) => ({ ...item })) }));
		expect(copies).toMatchObject({ built: 0, reused: ROWS });

		// The values are compared, not the objects, so a change in place is seen.
		const items = view.instance.getState().plain;
		const seen = await work(() => {
			items[3].label = 'in place';
			view.instance.refresh();
		});
		expect(seen).toMatchObject({ built: 1, reused: ROWS - 1 });
		expect(view.findAll('li')[3]).toBe(row);
		expect(row.textContent).toBe('in place');
	});

	// A row compares the values it shows, so a record needs no update() for
	// its row to show a changed field.
	it('shows a field assigned straight onto a record on the next parent render', async () => {
		const store = recordStore();
		const view = await mount(SelectRows, { store });

		// No update(), so nothing is told that the record changed.
		store.findOne('row', 'r3').label = 'assigned';
		const seen = await work(() => view.instance.setState({ title: 'Renamed' }));

		expect(seen).toMatchObject({ built: 1, reused: ROWS - 1 });
		expect(view.findAll('li')[3].textContent).toBe('assigned');
	});

	// A child with content renders again when its row is built, and at no
	// other time (D170, "A child component in a row renders again").
	it('renders a child in a plain row again only when its row is built', async () => {
		const rows = plainRows();
		const view = await mount(SlotCells, { state: { plain: rows } });
		const cell = () => view.findAll('li')[0].textContent;
		expect(cell()).toBe('row 0/note 0row 0');

		const unrelated = await work(() => view.instance.setState({ title: 'Renamed' }));
		expect(unrelated).toMatchObject({ built: 0, cellRenders: 0, cellDataRuns: 0 });

		// Only the child's own template reads `note`. The row hands the same
		// object on and shows nothing new, so the child is left alone.
		const inChild = await work(() => {
			rows[0].note = 'changed';
			view.instance.refresh();
		});
		expect(inChild).toMatchObject({ built: 0, cellRenders: 0 });
		expect(cell()).toBe('row 0/note 0row 0');

		// The row shows `label` itself, so it is built, and its child renders.
		const inRow = await work(() => {
			rows[0].label = 'zero';
			view.instance.refresh();
		});
		expect(inRow).toMatchObject({ built: 1, cellRenders: 1, cellDataRuns: 0 });
		expect(cell()).toBe('zero/changedzero');
	});

	// The bind target (D170 item 2). A row hands its item to the bind, so an
	// item that was replaced is a changed value even when it shows the same text.
	it('writes a bound input to the item that replaced an equal one', async () => {
		const rows = plainRows(3);
		const view = await mount(BoundRows, { state: { rows } });
		const before = rows[1];
		const after = { ...before };

		const seen = await work(() => view.instance.setState({ rows: [rows[0], after, rows[2]] }));
		expect(seen).toMatchObject({ built: 1, reused: 2 });

		await view.type(view.findAll('input')[1], 'typed');

		expect(after.label).toBe('typed');
		expect(before.label).toBe('row 1');
	});

	// The row is the <select> itself, and the caller draws its options through
	// a marker, so the patcher only ever gets a clone of the row.
	it('puts a select that is a row back to its value when its options come through a marker', async () => {
		const options = (set) => ['a', 'b', 'c'].map((value) => ({ key: value + set, value }));
		const view = await mount(PickRows, { state: { fields: [{ id: 'x', value: 'b' }], options: options(1) } });
		const select = view.find('select');
		expect(select.value).toBe('b');

		// New keys, so every <option> element is replaced under the same value.
		await work(() => view.instance.setState({ options: options(2) }));
		expect(select.value).toBe('b');

		// A pick the handler turns down, then a render for another reason.
		select.value = 'a';
		select.dispatchEvent(new Event('change', { bubbles: true }));
		await work(() => view.instance.setState({ title: 'Renamed' }));

		expect(view.find('select')).toBe(select);
		expect(select.value).toBe('b');
	});

	// The marker keeps the snippet's build, so the same nodes come back at
	// another index and the patcher moves them. In development the framework
	// warns about the list with no keys.
	it('keeps the component and the typed text of a kept snippet when a list with no keys before its marker changes length', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const view = await mount(NoteCells);
		const cell = view.find('li');
		const draft = view.find('input');
		draft.value = 'typed';

		for (const notes of [['one', 'two'], []]) {
			const seen = await work(() => view.instance.setState({ notes }));

			expect(view.find('li')).toBe(cell);
			expect(view.find('input')).toBe(draft);
			expect(draft.value).toBe('typed');
			expect(seen).toMatchObject({ cellRenders: 0, cellDataRuns: 0 });
			expect([...cell.parentNode.children].map((el) => el.localName)).toEqual([...notes.map(() => 'p'), 'li', 'input']);
		}
	});
});
