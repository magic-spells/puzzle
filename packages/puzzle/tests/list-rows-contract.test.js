// @vitest-environment jsdom
//
// The row behaviour every render change must keep (plan New-Render-Pipeline
// §9.3, items 1 to 3). Written against today's rules and required to keep
// passing through the row-inputs work. The views are real compiler output
// (tests/fixtures/rows, `npm run build:rows`): PlainRows holds plain objects
// in view state, RecordRows shows store records, and every case runs on both.
//
// Only what a user or an app can observe is asserted — the DOM, control values
// and the arguments a handler receives — never how many rows were rebuilt.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, mountView, settled } from '../client-runtime/testing/index.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { Store } from '../client-runtime/datastore/store.js';
import { formatLocale, setFormatLocale } from '../client-runtime/formatters/locale.js';
import PlainRows, { SEED } from './fixtures/rows/PlainRows.compiled.js';
import RecordRows from './fixtures/rows/RecordRows.compiled.js';

class Row extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		label: Puzzle.string(),
		kind: Puzzle.string(),
		owner: Puzzle.string(),
		price: Puzzle.number(),
		qty: Puzzle.number(),
	};

	get ownerName() {
		if (!this.owner) throw new Error(`row ${this.id} has no owner`);
		return this.owner.toUpperCase();
	}
}

const STRINGS = {
	en: { 'rows.qty': 'Qty {n}' },
	de: { 'rows.qty': 'Menge {n}' },
};

// The impure app function of the purity pin: it reads `clock`, not only its argument.
let clock = 1;
const stamped = [];
const stamp = (label) => {
	stamped.push(label);
	return `${label}@${clock}`;
};

const seedStore = (store) => SEED.forEach((fields) => store.createRecord('row', fields));
// An equal plain object, getter included (a spread would run the getter).
const copy = (row) => Object.defineProperties({}, Object.getOwnPropertyDescriptors(row));

// The two twins: how each one changes a row, replaces every row with an equal
// one, reverses the display order and reads a row back.
const TWINS = [
	{
		name: 'plain rows in view state',
		View: PlainRows,
		options: () => ({}),
		seed: () => {},
		// an in-place change, then refresh()
		change: (view, id, patch) => {
			Object.assign(view.instance.getState().rows.find((row) => row.id === id), patch);
			view.instance.refresh();
		},
		replaceAll: (view) => view.instance.setState({ rows: view.instance.getState().rows.map(copy) }),
		reverse: (view) => view.instance.setState({ rows: [...view.instance.getState().rows].reverse() }),
		current: (view, id) => view.instance.getState().rows.find((row) => row.id === id),
	},
	{
		name: 'store records',
		View: RecordRows,
		options: () => {
			const store = new Store({ row: Row });
			seedStore(store);
			return { store, functions: { stamp } };
		},
		seed: seedStore,
		// a record changes through update(); a direct field assignment is not
		// observed today and is observed after the change (plan §6.11 #3), so it
		// is not pinned
		change: (view, id, patch) => view.store.findOne('row', id).update(patch),
		replaceAll: (view) => {
			for (const record of [...view.store.findMany('row')]) record.destroy();
			seedStore(view.store);
		},
		reverse: (view) => view.instance.setState({ reversed: !view.instance.getState().reversed }),
		current: (view, id) => view.store.findOne('row', id),
	},
];

const handles = [];
const texts = (root, selector) => [...root.querySelectorAll(selector)].map((node) => node.textContent.trim());

afterEach(() => {
	handles.splice(0).forEach((handle) => handle.destroy());
	localStorage.clear();
	clock = 1;
	stamped.length = 0;
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe.each(TWINS)('row contract — $name', (twin) => {
	const mount = async () => {
		const view = await mountView(twin.View, { ...twin.options(), i18n: { locale: 'en', strings: STRINGS.en } });
		handles.push(view);
		return view;
	};
	const settle = async (fn) => {
		fn();
		await settled();
	};

	it('moves the selection held in view state', async () => {
		// §9.3 item 1: select through view state (§6.1, §6.2: `row.id === selected` is one boolean).
		const view = await mount();
		const rows = () => view.findAll('.select li');
		expect(rows().filter((li) => li.className === 'on')).toEqual([]);

		await view.click(rows()[1]);
		expect(rows().map((li) => li.className)).toEqual(['', 'on', '']);

		await view.click(rows()[2]);
		expect(rows().map((li) => li.className)).toEqual(['', '', 'on']);
		expect(texts(view.element, '.select li')).toEqual(['Ada', 'Bea', 'Cy']);
	});

	it('shows a changed field in every site that shows it', async () => {
		// §9.3 item 1: an in-place change plus refresh() (§6.11 #1: values are compared, not objects).
		const view = await mount();
		await settle(() => twin.change(view, 'r2', { label: 'Bee', qty: 7 }));

		expect(texts(view.element, '.select li')).toEqual(['Ada', 'Bee', 'Cy']);
		expect(texts(view.element, '.tag button')).toEqual(['Ada', 'Bee', 'Cy']);
		expect(view.findAll('.edit input').map((input) => input.value)).toEqual(['Ada', 'Bee', 'Cy']);
		expect(texts(view.element, '.order li')).toEqual(['0:Ada', '1:Bee', '2:Cy']);
		expect(texts(view.element, '.locale li')[1]).toBe('Qty 7 / 20');

		await settle(() => twin.change(view, 'r3', { price: 5 }));
		expect(texts(view.element, '.locale li')[2]).toBe('Qty 3 / 5');
	});

	it('writes a bound input to the item that replaced an equal one', async () => {
		// §9.3 item 1: an item replaced by an equal object, then typing into its bound input (§6.4, e-compat E1 #8).
		const view = await mount();
		const before = twin.current(view, 'r2');
		await settle(() => twin.replaceAll(view));
		const after = twin.current(view, 'r2');
		expect(after === before).toBe(false); // not toBe: its message would run the getter
		expect(texts(view.element, '.select li')).toEqual(['Ada', 'Bea', 'Cy']);

		await view.type(view.findAll('.edit input')[1], 'Bee');

		expect(after.label).toBe('Bee');
		expect(before.label).toBe('Bea');
		expect(texts(view.element, '.select li')).toEqual(['Ada', 'Bee', 'Cy']);
	});

	it('hands a handler the view data of the latest data() run', async () => {
		// §9.3 item 1: a handler that reads view data, fired after data() re-runs (§6.4: it closes over that render's data).
		const view = await mount();
		await view.click(view.findAll('.tag button')[0]);
		await settle(() => view.instance.setState({ mode: 'b' }));
		await view.click(view.findAll('.tag button')[0]);
		await view.click(view.findAll('.tag button')[2]);

		expect(view.instance.seen).toEqual([
			['tag', 'r1', 'A'],
			['tag', 'r1', 'B'],
			['tag', 'r3', 'B'],
		]);
	});

	it('never evaluates a getter its {#if} does not reach', async () => {
		// §9.3 item 1: {#if} over a getter that throws (§6.6: a value is listed under its condition).
		const error = vi.spyOn(console, 'error');
		const view = await mount();
		expect(texts(view.element, '.owner li')).toEqual(['ANN', 'none', 'CAL']);

		await settle(() => twin.change(view, 'r1', { owner: null }));
		await settle(() => twin.change(view, 'r2', { owner: 'bo' }));
		await view.click(view.findAll('.select li')[0]);

		expect(texts(view.element, '.owner li')).toEqual(['none', 'BO', 'CAL']);
		expect(error).not.toHaveBeenCalled();
	});

	it('picks the {#case} branch for the current value', async () => {
		// §9.3 item 1: {#case} (§6.6: a value in an arm is listed under it; only the active arm is read).
		// r2 has no owner, so reading the {:else} arm's getter for it would throw.
		const view = await mount();
		expect(texts(view.element, '.kind li')).toEqual(['Alpha:Ada', 'Beta', 'Other:CAL']);

		await settle(() => twin.change(view, 'r1', { label: 'Ann' }));
		expect(texts(view.element, '.kind li')).toEqual(['Alpha:Ann', 'Beta', 'Other:CAL']);

		await settle(() => twin.change(view, 'r3', { kind: 'c' }));
		await settle(() => twin.change(view, 'r1', { kind: 'q' }));

		expect(texts(view.element, '.kind li')).toEqual(['Other:ANN', 'Beta', 'Beta']);
	});

	it('updates a nested loop that reads the outer row and view state', async () => {
		// §9.3 item 1: a nested loop reading the outer variable and view state (§6.5).
		const view = await mount();
		const cells = () => view.findAll('.grid tr').map((tr) => texts(tr, 'td'));
		const sorted = () => view.findAll('.grid tr').map((tr) => [...tr.children].map((td) => td.className));
		expect(cells()).toEqual([['Ada', 'a'], ['Bea', 'b'], ['Cy', 'z']]);
		expect(sorted()).toEqual([['sorted', ''], ['sorted', ''], ['sorted', '']]);

		await settle(() => view.instance.setState({ sortBy: 'kind' }));
		expect(sorted()).toEqual([['', 'sorted'], ['', 'sorted'], ['', 'sorted']]);

		await settle(() => view.instance.setState({ columns: ['kind', 'label'] }));
		expect(cells()).toEqual([['a', 'Ada'], ['b', 'Bea'], ['z', 'Cy']]);
		expect(sorted()).toEqual([['sorted', ''], ['sorted', ''], ['sorted', '']]);

		await settle(() => twin.change(view, 'r2', { label: 'Bee' }));
		expect(cells()[1]).toEqual(['b', 'Bee']);
	});

	it('stamps snippet arguments in a wrapper row', async () => {
		// §9.3 item 1: snippet arguments in a wrapper row (§8.2: slot arguments are handed on).
		const view = await mount();
		expect(texts(view.element, '.snip')).toEqual(['Ada/v1', 'Bea/v1', 'Cy/v1']);

		// New item objects, so the wrapper row must follow its argument. This runs
		// first because the record twin's replaceAll re-seeds from SEED.
		await settle(() => twin.replaceAll(view));
		await settle(() => twin.change(view, 'r1', { label: 'Ann' }));
		expect(texts(view.element, '.snip')).toEqual(['Ann/v1', 'Bea/v1', 'Cy/v1']);

		await settle(() => view.instance.setState({ suffix: 'v2' }));
		expect(texts(view.element, '.snip')).toEqual(['Ann/v2', 'Bea/v2', 'Cy/v2']);

		await settle(() => twin.change(view, 'r2', { label: 'Bee' }));
		expect(texts(view.element, '.snip')).toEqual(['Ann/v2', 'Bee/v2', 'Cy/v2']);

		await settle(() => twin.reverse(view));
		expect(texts(view.element, '.snip')).toEqual(['Cy/v2', 'Bee/v2', 'Ann/v2']);
		await view.click(view.findAll('.snip')[0]);
		expect(view.instance.seen).toEqual([['pick', 'r3']]);
	});

	it('keeps the loop counter current through a reorder', async () => {
		// §9.3 item 1: the counter through a reorder (§6.2: the counter is an ordinary input).
		const view = await mount();
		expect(texts(view.element, '.order li')).toEqual(['0:Ada', '1:Bea', '2:Cy']);

		await settle(() => twin.reverse(view));
		expect(texts(view.element, '.order li')).toEqual(['0:Cy', '1:Bea', '2:Ada']);

		await view.click(view.findAll('.order li')[0]);
		await view.click(view.findAll('.order li')[2]);
		expect(view.instance.seen).toEqual([
			['at', 0, 'r3'],
			['at', 2, 'r1'],
		]);
	});

	it('re-renders `t` and a number function on a locale switch', async () => {
		// §9.3 item 2: a locale switch with `t` and a number function (§6.7: a switch builds fresh views).
		const restore = formatLocale;
		const app = await createTestApp({
			routes: [{ path: '/', view: twin.View }],
			models: { row: Row },
			functions: { stamp },
			__i18n: {
				manifest: { defaultLocale: 'en', locales: { en: '', de: '' } },
				tables: STRINGS,
				locale: 'en',
			},
		});
		handles.push(app);
		try {
			await settle(() => twin.seed(app.store));
			expect(texts(app.element, '.locale li')).toEqual(['Qty 1 / 1,234.5', 'Qty 2 / 20', 'Qty 3 / 3,000,000']);

			await app.app.i18n.setLocale('de');
			await settled();
			expect(texts(app.element, '.locale li')).toEqual(['Menge 1 / 1.234,5', 'Menge 2 / 20', 'Menge 3 / 3.000.000']);
		} finally {
			setFormatLocale(restore);
		}
	});
});

describe('row contract — purity of app functions in a reused record row', () => {
	it('does not re-run an impure app function on an unrelated parent render', async () => {
		// §9.3 item 3, first half: an app function is taken at its word (§6.7, SPEC template §6).
		// Proof mode asks the function again to check each reused row, which is
		// what this test must not see, so it is off here. With it on, these rows
		// are the fault tests/list-proof.test.js plants.
		vi.stubGlobal('__PUZZLE_PROVE_ROWS__', undefined);
		const view = await mountView(RecordRows, {
			...TWINS[1].options(),
			i18n: { locale: 'en', strings: STRINGS.en },
		});
		handles.push(view);
		expect(texts(view.element, '.stamp li')).toEqual(['Ada@1', 'Bea@1', 'Cy@1']);
		stamped.length = 0;

		clock = 2;
		view.instance.setState({ title: 'Renamed' });
		await settled();
		expect(view.find('.title').textContent).toBe('Renamed');
		expect(texts(view.element, '.stamp li')).toEqual(['Ada@1', 'Bea@1', 'Cy@1']);
		expect(stamped).toEqual([]);

		view.store.findOne('row', 'r2').update({ label: 'Bee' });
		await settled();
		expect(texts(view.element, '.stamp li')).toEqual(['Ada@1', 'Bee@2', 'Cy@1']);
		expect(stamped).toEqual(['Bee']);
	});
});
