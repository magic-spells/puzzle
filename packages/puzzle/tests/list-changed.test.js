// `changed()` in client-runtime/views/listBlock.js: the one compare that says
// whether a list row must be built again (plan New-Render-Pipeline §6.1, §6.3
// and §6.9).
//
// A row lists the values it shows. A primitive or a function has changed when
// it is a different value. A shown `Date` has changed when its time has. Any
// other shown object has always changed. An object the row only hands on, to a
// child component or a two-way bind, is compared as `propsEqual` compares a
// prop: by identity, plus the revision when it is a record.
//
// Every case runs on a real row state and its block, taken from one `listRows`
// pass, so the state a case starts from is the state a new row really has.
import { describe, expect, it } from 'vitest';
import { CalendarDate } from '../client-runtime/dates.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { RENDER_REV } from '../client-runtime/renderRev.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode } from '../client-runtime/views/ViewNode.js';
import { changed, listRows } from '../client-runtime/views/listBlock.js';
import { propsEqual } from '../client-runtime/views/viewManager.js';

class Todo extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		text: Puzzle.string(),
	};
}

const store = () => new Store({ todo: Todo });
const todo = (from = store(), id = 'a') => from.createRecord('todo', { id, text: 'A' });
/** Two records of one store. */
const pair = (from = store()) => [todo(from), todo(from, 'b')];
/** The record, after a change that moves its revision. */
const moved = (record) => (record.update({ text: record.text + '!' }), record);

/** A record, and the record that took its place under the same key. */
function replaced() {
	const from = store();
	const a = todo(from);
	a.destroy();
	const b = todo(from);
	expect(b[RENDER_REV]).not.toBe(a[RENDER_REV]);
	return [a, b];
}

/** Two records with one revision: each store counts its own. */
function twins() {
	const [a, b] = [todo(), todo()];
	expect(b[RENDER_REV]).toBe(a[RENDER_REV]);
	return [a, b];
}

/** An object, and a function that hands it over with its next revision read set to throw. */
function fragile() {
	let broken = false;
	const o = {
		get [RENDER_REV]() {
			if (!broken) return undefined;
			broken = false;
			throw new Error('the revision could not be read');
		},
	};
	return [o, () => ((broken = true), o)];
}

/** The block of one list site and its row states, one row for each item. */
function site(count = 1) {
	const view = new PuzzleView({});
	const rows = [];
	const items = Array.from({ length: count }, (_, i) => i);
	const factory = (s) => (rows.push(s), new ViewNode('li', { key: s.k }, []));
	listRows(view, view, 0, items, factory, { key: (item) => item });
	return { block: view.__lists[0], rows };
}

// A pass: the values the row lists, and the answer `changed()` must give. `yes`
// is changed, `no` is not. Values written as a function are read during the
// pass, so the function can change something first, or throw.
//
// The second argument is the answer `propsEqual` must give for the same values
// as props. It is the opposite answer unless a line says otherwise.
const yes = (values, equal = false) => ({ values, changed: true, equal });
const no = (values, equal = true) => ({ values, changed: false, equal });

const unreadable = () => {
	throw new Error('a getter threw');
};

// One case per line: its name, how many of the row's values are handed on (they
// come first), and its passes in order. The first pass of a case is the row's
// first build.
const CASES = [
	// A value the row shows.
	['first build: changed, and the values are stored', 0, () => [yes(['a', 1]), no(['a', 1])]],
	['a string', 0, () => [yes(['a']), no(['a']), yes(['b']), no(['b'])]],
	['a number', 0, () => [yes([1]), no([1]), yes([2])]],
	['a boolean', 0, () => [yes([false]), no([false]), yes([true])]],
	['null', 0, () => [yes([null]), no([null])]],
	['undefined', 0, () => [yes([undefined]), no([undefined])]],
	['null against undefined', 0, () => [yes([null]), yes([undefined])]],
	['NaN', 0, () => [yes([NaN]), no([NaN])]],
	['0 against -0', 0, () => [yes([0]), yes([-0]), no([-0])]],
	['a function, the same and a different one', 0, (f = () => {}) => [yes([f]), no([f]), yes([() => {}])]],
	['no values at all', 0, () => [yes([]), no([])]],
	['two values change in one pass: both are stored', 0, () => [yes(['a', 1]), yes(['b', 2]), no(['b', 2])]],
	['a shown Date: the same time in a new object', 0, () => [yes([new Date(5)]), no([new Date(5)]), yes([new Date(6)])]],
	['a shown Date: its time changed with setTime', 0, (d = new Date(5)) => [yes([d]), yes(() => (d.setTime(6), [d])), no([d])]],
	['a shown Date: an invalid date twice', 0, () => [yes([new Date(NaN)]), no([new Date(NaN)])]],
	['a shown calendar date: the same day in a new object', 0, () => [yes([new CalendarDate(2026, 0, 5)]), no([new CalendarDate(2026, 0, 5)])]],
	['a shown Date after another value changed: its time is stored too', 0, () => [yes(['a', new Date(5)]), yes(['b', new Date(6)]), no(['b', new Date(6)])]],
	['a shown plain object: always changed', 0, (o = { a: 1 }) => [yes([o]), yes([o]), yes([o])]],
	['a shown array: always changed (`handed` is 0)', 0, (list = [1]) => [yes([list]), yes([list])]],
	['a shown array: always changed (`handed` is undefined)', undefined, (list = [1]) => [yes([list]), yes([list])]],
	['a shown store record: always changed', 0, (r = todo()) => [yes([r]), yes([r])]],
	['the inputs function throws: changed, and so is the pass after', 0, () => [yes(['a', 1]), no(['a', 1]), yes(unreadable), yes(['a', 1]), no(['a', 1])]],

	// A value the row hands on. `propsEqual` is asked too.
	['a handed-on Date: by identity, not by time', 1, (d = new Date(5)) => [yes([d]), no([d]), no(() => (d.setTime(6), [d])), yes([new Date(6)])]],
	['a handed-on plain object: an in-place edit is not seen', 1, (o = { a: 1 }) => [yes([o]), no([o]), no(() => ((o.a = 2), [o])), yes([{ a: 2 }])]],
	['a handed-on array', 1, (list = [1]) => [yes([list]), no([list]), yes([[1]])]],
	['a handed-on record: the same record and revision', 1, (r = todo()) => [yes([r]), no([r]), no([r])]],
	['a handed-on record: its revision moved', 1, (r = todo()) => [yes([r]), yes(() => [moved(r)]), no([r])]],
	['a handed-on record: replaced under the same key, and the stored revision follows it', 1, ([a, b] = replaced()) => [yes([a]), yes([b]), no([b])]],
	['a handed-on record: another record with the same revision', 1, ([a, b] = twins()) => [yes([a]), yes([b])]],
	['a handed-on plain object, then a record in its place', 1, (r = todo()) => [yes([{}]), yes([r]), no([r])]],
	['a handed-on record after another value changed: its revision is stored too', 2, (r = todo(), o = {}) => [yes([{}, r]), yes(() => [o, moved(r)]), no([o, r])]],
	['two handed-on records: each keeps its own revision', 2, ([a, b] = pair()) => [yes([a, b]), no([a, b]), yes(() => [a, moved(b)]), no([a, b])]],
	// One read of the revision throws. `propsEqual` is asked after it, sees the
	// same object, and calls it equal: the row is built, the child is left alone.
	['a revision that cannot be read: changed, and so is the pass after', 1, ([o, failing] = fragile()) => [yes([o]), no([o]), yes(() => [failing()], true), yes([o], true), no([o])]],
	// The two values `propsEqual` judges differently, because it compares with
	// `!==`: `NaN` never equals itself there, and `0` equals `-0`.
	['a handed-on NaN', 1, () => [yes([NaN]), no([NaN], false)]],
	['a handed-on 0 against -0', 1, () => [yes([0]), yes([-0], true)]],

	// Both kinds in one row: only the first value is handed on.
	['one handed on, one shown: the shown value changed', 1, (o = {}) => [yes([o, 'a']), no([o, 'a']), yes([o, 'b'])]],
	['one handed on, one shown: the same object in both places', 1, (o = {}) => [yes([o, o]), yes([o, o])]],
];

describe('changed(): must this row be built again?', () => {
	it.each(CASES)('%s', (_name, handed, passes) => {
		const { block, rows: [row] } = site();
		// A child that is handed the row's values as its props, when every value
		// is handed on, and the props it holds from the pass before.
		const child = new PuzzleView({});
		let before;
		for (const [n, pass] of passes().entries()) {
			let read;
			const answer = changed(block, row, (_s, v) => {
				read = typeof pass.values === 'function' ? pass.values() : pass.values;
				read.forEach((value, i) => (v[i] = value));
			}, handed);
			expect(answer, `pass ${n + 1}`).toBe(pass.changed);
			if (!handed || !read || read.length > handed) continue;
			const props = { ...read };
			if (before) {
				expect(propsEqual(before, props, child), `propsEqual, pass ${n + 1}`).toBe(pass.equal);
			}
			before = props;
			// The child stores the revisions of its record props as a refresh begins.
			child.refresh({ props });
		}
	});

	it('starts a new row with no stored values', () => {
		const { block, rows: [row] } = site();

		expect(row.v).toBeNull();
		expect(row.r).toBeNull();
		expect(block.t).toBeNull();
	});

	it('keeps the revisions of each row apart', () => {
		const { block, rows: [first, second] } = site(2);
		// Each row hands on its own record. A row's key is its place in the list.
		const records = pair();
		const inputs = (s, v) => (v[0] = records[s.k]);
		const pass = () => [changed(block, first, inputs, 1), changed(block, second, inputs, 1)];

		expect(pass()).toEqual([true, true]);
		expect(pass()).toEqual([false, false]);
	});

	it("allocates no array in a steady pass: a row's old array is the next row's scratch", () => {
		const { block, rows: [a, b] } = site(2);
		const given = [];
		const inputs = (s, v) => {
			given.push(v);
			v[0] = s.k;
		};
		const pass = () => [changed(block, a, inputs, 0), changed(block, b, inputs, 0)];

		// Each new row takes a new array. The first pass over two rows that exist
		// takes one more, the spare, and from then on three arrays go round.
		expect(pass()).toEqual([true, true]);
		expect(pass()).toEqual([false, false]);
		const arrays = [a.v, b.v, block.t];
		expect(new Set(arrays).size).toBe(3);

		const old = a.v;
		given.length = 0;
		expect(pass()).toEqual([false, false]);

		expect(b.v).toBe(old);
		expect(given.every((v) => arrays.includes(v))).toBe(true);
		expect([a.v, b.v, block.t].every((v) => arrays.includes(v))).toBe(true);
		expect(new Set([a.v, b.v, block.t]).size).toBe(3);
	});
});
