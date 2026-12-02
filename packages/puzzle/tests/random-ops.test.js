// @vitest-environment jsdom
//
// A seeded stream of random operations against real compiled templates, one
// fixture per row shape (tests/fixtures/random-ops, built by
// `npm run build:random-ops`). After every operation the live page must match a
// FRESH mount of the same state: the DOM, every form control's value, and the
// arguments every handler receives when it fires. The fresh mount is the oracle,
// so whatever the list cache, the patcher or a handler gets wrong shows up as a
// difference, with no switch to turn caching off.
//
// Replay a failure with the seed it prints:
//   PUZZLE_RANDOM_OPS_SEED=<seed> npx vitest run tests/random-ops.test.js -t <Fixture>
import { afterAll, describe, it, expect, vi } from 'vitest';
import { installFakeAnimate, mountView, settled } from '../client-runtime/testing/index.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { fired } from './fixtures/random-ops/log.js';
import PlainRows from './fixtures/random-ops/PlainRows.compiled.js';
import RecordRows from './fixtures/random-ops/RecordRows.compiled.js';
import CallRows from './fixtures/random-ops/CallRows.compiled.js';
import ArrowRows from './fixtures/random-ops/ArrowRows.compiled.js';
import ClockRows from './fixtures/random-ops/ClockRows.compiled.js';
import IfRows from './fixtures/random-ops/IfRows.compiled.js';
import ComponentRows from './fixtures/random-ops/ComponentRows.compiled.js';
import BindRows from './fixtures/random-ops/BindRows.compiled.js';
import NestedRows from './fixtures/random-ops/NestedRows.compiled.js';
import SnippetRows from './fixtures/random-ops/SnippetRows.compiled.js';
import FallbackRows from './fixtures/random-ops/FallbackRows.compiled.js';
import DynamicRows, { swapCurrent } from './fixtures/random-ops/DynamicRows.compiled.js';
import CheckRows from './fixtures/random-ops/CheckRows.compiled.js';
import CheckRecords from './fixtures/random-ops/CheckRecords.compiled.js';
import MarkRows from './fixtures/random-ops/MarkRows.compiled.js';
import RangeRows from './fixtures/random-ops/RangeRows.compiled.js';
import TurnRows from './fixtures/random-ops/TurnRows.compiled.js';
import ToggleRows from './fixtures/random-ops/ToggleRows.compiled.js';
import ControlRows from './fixtures/random-ops/ControlRows.compiled.js';
import KeylessRows from './fixtures/random-ops/KeylessRows.compiled.js';
import DeclinedRows from './fixtures/random-ops/DeclinedRows.compiled.js';
import ShelfRows from './fixtures/random-ops/ShelfRows.compiled.js';
import LeaveRows from './fixtures/random-ops/LeaveRows.compiled.js';

const SEED = Number(process.env.PUZZLE_RANDOM_OPS_SEED) || 20261130;
const OPS = 150;

// Out animations run until `animate.finishAll()`. Only LeaveRows has one.
const animate = installFakeAnimate();
afterAll(() => animate.uninstall());

class Item extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		label: Puzzle.string(),
		done: Puzzle.boolean().default(false),
		rank: Puzzle.number().default(0),
		due: Puzzle.string(),
		tags: Puzzle.array(),
	};

	// throws unless the template's {#if row.due} guards it
	get dueLabel() {
		return this.due.toUpperCase();
	}
}

// mulberry32: small, fast, and the same stream on every machine
function random(seed) {
	const next = () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const int = (n) => Math.floor(next() * n);
	const pick = (list) => list[int(list.length)];
	const words = ['ash', 'bay', 'elm', 'fir', 'ivy', 'oak', 'rye', 'yew'];
	return { next, int, pick, bool: () => next() < 0.5, word: () => pick(words) };
}

// --- the fixtures
//
// `row` makes a plain item and `edit` changes one of its fields. A changed
// replacement is a copy with `edit` applied; the same edit is also made in
// place, then `refresh()`, unless `inPlace` is false.

const label = (r) => ({ label: r.word() });
// an edit that makes one field of `make`'s items again
const one = (make) => (row, r) => {
	const fresh = make(r);
	const key = r.pick(Object.keys(fresh));
	row[key] = fresh[key];
};
const day = (r) => new Date(2001 + r.int(20), r.int(12), 1);
const ifRow = (r) => ({
	open: r.bool(),
	detail: r.word(),
	summary: r.word(),
	kind: r.pick(['a', 'b', 'c', 'd']),
	extra: r.word(),
	on: r.bool(),
	left: r.word(),
	flag: r.bool(),
	right: r.word(),
	note: r.bool() ? r.word() : null,
	n: r.int(10),
	big: r.word(),
});
const bindRow = (r) => ({ text: r.word(), done: r.bool(), size: r.pick(['s', 'm', 'l']) });
const kindRow = (r) => ({ label: r.word(), kind: r.pick(['a', 'b']) });
const checkRow = (r) => ({ label: r.word(), done: r.bool() });
const snippetRow = (r) => ({ label: r.word(), n: r.int(3) });
const cellRow = (r) => ({ cells: cells(r) });
const cellEdit = (row, r) =>
	r.pick([
		() => row.cells.reverse(),
		() => (r.pick(row.cells).text = r.word()),
		() => row.cells.push(...cells(r)),
	])();
const recs = (r, { store }) => r.pick(store.findMany('item'))?.id ?? null;

// A child given no slot content does not refresh when handed the same plain
// object, so an in-place change to it is not shown: the documented limit of
// propsEqual (D170, "A child component in a row renders again"), not a fault
// to find here. Fixtures whose rows hand the item to a child set
// `inPlace: false`.
const fixtures = {
	// `{ row.label }`, `row.id === selected`, the counter, cached handlers
	PlainRows: {
		View: PlainRows,
		row: label,
		edit: one(label),
		state: { selected: (r, { rows }) => r.pick(rows)?.id ?? null },
	},
	// record revisions, a bound checkbox through update(), a guarded getter
	RecordRows: {
		View: RecordRows,
		records: true,
		state: { selected: recs },
		controls: true,
	},
	// an app function, a method, a built-in, t() with a literal; an array field
	CallRows: {
		View: CallRows,
		row: (r) => ({
			price: r.int(10000) / 100,
			name: r.word(),
			tags: [r.word()],
			score: r.next() * 10,
			count: r.int(3),
		}),
		edit: (row, r) =>
			r.pick([
				() => (row.price = r.int(10000) / 100),
				() => (row.name = r.word()),
				() => row.tags.push(r.word()),
				() => (row.score = r.next() * 10),
				() => (row.count = r.int(3)),
			])(),
		options: {
			functions: { money: (n) => `$${n.toFixed(2)}` },
			i18n: { locale: 'en', strings: { items: { one: '{count} item', other: '{count} items' } } },
		},
	},
	// a handler that reads view data; arrows reading view data
	ArrowRows: {
		View: ArrowRows,
		row: (r) => ({ label: r.word(), parts: [r.int(5), r.int(5)] }),
		edit: (row, r) =>
			r.pick([
				() => (row.label = r.word()),
				() => row.parts.push(r.int(5)),
				() => (row.parts[0] = r.int(5)),
			])(),
		state: {
			showDone: (r) => r.bool(),
			scale: (r) => r.int(3) + 1,
			items: (r) => Array.from({ length: r.int(4) }, () => ({ done: r.bool() })),
		},
	},
	// a clock function, with an operation that moves the clock
	ClockRows: {
		View: ClockRows,
		row: (r) => ({ label: r.word(), at: day(r) }),
		edit: one((r) => ({ label: r.word(), at: day(r) })),
		more: [
			({ r, live }) => {
				vi.setSystemTime(new Date(2021 + r.int(5), r.int(12), 1));
				live.instance.refresh();
				return 'move the clock, then refresh()';
			},
		],
	},
	// {#if}/{:else}, {#case}, && ?: ??, a condition that is a call; one field
	// per position, so it needs more operations to reach them all
	IfRows: {
		View: IfRows,
		row: ifRow,
		edit: one(ifRow),
		state: { mark: (r) => r.word() },
		options: { functions: { isBig: (n) => n > 5 } },
		ops: 900,
	},
	// the item handed to a child with no slot content, and with some
	ComponentRows: {
		View: ComponentRows,
		row: label,
		edit: one(label),
		// not pinned: whether a child with slot content shows an in-place change is undecided
		inPlace: false,
		records: true,
		state: { mark: (r) => r.word() },
	},
	// two-way binds whose target is the row's item; a stale target needs a
	// replacement and then an edit of that row, so it gets more operations
	BindRows: {
		View: BindRows,
		row: bindRow,
		edit: one(bindRow),
		state: { filter: (r) => r.word() },
		controls: true,
		ops: 300,
	},
	// rows inside rows, reading the outer variable and view state
	NestedRows: {
		View: NestedRows,
		row: (r) => ({ label: r.word(), cells: cells(r) }),
		edit: (row, r) =>
			r.pick([
				() => (row.label = r.word()),
				() => row.cells.reverse(),
				() => row.cells.length && (r.pick(row.cells).text = r.word()),
				() => row.cells.push(...cells(r)),
			])(),
		records: true,
		state: { highlight: (r) => r.word() },
	},
	// a snippet stamped per row by a child, and one declared inside a row
	SnippetRows: {
		View: SnippetRows,
		row: snippetRow,
		edit: one(snippetRow),
		state: { suffix: (r) => r.word() },
	},
	// slot fallback content that reads view state
	FallbackRows: {
		View: FallbackRows,
		row: label,
		edit: one(label),
		state: { suffix: (r) => r.word() },
	},
	// <Component is> from a constant map and from a mutable module binding
	DynamicRows: {
		View: DynamicRows,
		row: kindRow,
		edit: one(kindRow),
		inPlace: false,
		records: true,
		more: [
			({ live }) => {
				swapCurrent();
				live.instance.refresh();
				return 'swap the module binding, then refresh()';
			},
		],
	},
	// a row with a slot marker and a bound control, plain items
	CheckRows: {
		View: CheckRows,
		row: checkRow,
		edit: one(checkRow),
		inPlace: false,
		controls: true,
	},
	// the same over records
	CheckRecords: {
		View: CheckRecords,
		records: true,
		controls: true,
	},
	// a marker whose argument is a plain value, so the row beside the control is
	// reused: the patcher only ever gets a clone of it
	MarkRows: {
		View: MarkRows,
		row: checkRow,
		edit: one(checkRow),
		records: true,
		controls: true,
	},
	// a range loop inside a row, and a slot marker inside a range loop
	RangeRows: {
		View: RangeRows,
		row: (r) => ({ rating: r.int(4) }),
		edit: (row, r) => (row.rating = r.int(4)),
		state: { mark: (r) => r.word(), count: (r) => r.int(4) },
	},
	// two snippet declarations taking turns in one marker
	TurnRows: {
		View: TurnRows,
		row: label,
		edit: one(label),
		state: { alt: (r) => r.bool() },
	},
	// lists under a toggling {#if}
	ToggleRows: {
		View: ToggleRows,
		records: true,
		state: { show: (r) => r.bool(), selected: recs },
		controls: true,
	},
	// bound controls below a root of a snippet body
	ControlRows: {
		View: ControlRows,
		row: (r) => ({ text: r.word(), done: r.bool() }),
		edit: one((r) => ({ text: r.word(), done: r.bool() })),
		controls: true,
	},
	// a snippet declared in a row with no key, whose handler reads the row
	KeylessRows: {
		View: KeylessRows,
		row: cellRow,
		edit: cellEdit,
	},
	// the same in a body the compiler does not describe
	DeclinedRows: {
		View: DeclinedRows,
		row: cellRow,
		edit: cellEdit,
		state: { suffix: (r) => r.word() },
	},
	// a child given a plain object and a handler, under markers that sit out
	// the renders while the shelf is closed
	ShelfRows: {
		View: ShelfRows,
		row: (r) => ({ meta: label(r) }),
		edit: (row, r) => (row.meta.label = r.word()),
		inPlace: false,
		state: { open: (r) => r.bool() },
	},
	// the component that stamps the snippet leaves with an animation
	LeaveRows: {
		View: LeaveRows,
		row: label,
		edit: one(label),
		inPlace: false,
		more: [leaveOp],
	},
};

let uid = 0;
function cells(r) {
	return Array.from({ length: r.int(3) + 1 }, () => ({ id: ++uid, text: r.word() }));
}

// --- the operations. Each one changes the live page and says what it did.

const listOps = [
	({ r, live, spec }) => {
		const rows = live.instance.getState().rows;
		if (rows.length >= 8) return null;
		const at = r.int(rows.length + 1);
		live.instance.setState({ rows: rows.toSpliced(at, 0, { id: ++uid, ...spec.row(r) }) });
		return `insert a row at ${at}`;
	},
	({ r, live }) => {
		const rows = live.instance.getState().rows;
		if (!rows.length) return null;
		const at = r.int(rows.length);
		live.instance.setState({ rows: rows.toSpliced(at, 1) });
		return `remove row ${at}`;
	},
	({ r, live }) => {
		const rows = live.instance.getState().rows;
		if (rows.length < 2) return null;
		const a = r.int(rows.length);
		const b = r.int(rows.length);
		live.instance.setState({ rows: rows.with(a, rows[b]).with(b, rows[a]) });
		return `swap rows ${a} and ${b}`;
	},
	({ r, live, spec }) => {
		const rows = live.instance.getState().rows;
		if (!rows.length) return null;
		const at = r.int(rows.length);
		const copy = structuredClone(rows[at]);
		const changed = r.bool();
		if (changed) spec.edit(copy, r);
		live.instance.setState({ rows: rows.with(at, copy) });
		return `replace row ${at} with ${changed ? 'a changed' : 'an equal'} object`;
	},
];

const editOp = ({ r, live, spec }) => {
	const rows = live.instance.getState().rows;
	if (!rows.length) return null;
	const at = r.int(rows.length);
	spec.edit(rows[at], r);
	live.instance.refresh();
	return `change row ${at} in place, then refresh()`;
};

const recordOps = [
	({ r, store }) => {
		const records = store.findMany('item');
		if (!records.length) return null;
		const rec = r.pick(records);
		const patch = r.pick([
			() => ({ label: r.word() }),
			() => ({ label: r.word() }),
			() => ({ done: !rec.done }),
			() => ({ rank: r.int(20) }),
			() => ({ due: r.bool() ? r.word() : null }),
			() => ({ tags: r.pick([[], ['ash'], ['ash', 'bay'], ['bay', 'ash']]) }),
		])();
		rec.update(patch);
		return `update record ${rec.id} with ${JSON.stringify(patch)}`;
	},
	({ r, store }) => {
		if (store.findMany('item').length >= 8) return null;
		const rec = store.createRecord('item', newRecord(r));
		return `create record ${rec.id}`;
	},
	({ r, store }) => {
		const records = store.findMany('item');
		if (!records.length) return null;
		const rec = r.pick(records);
		rec.destroy();
		return `remove record ${rec.id}`;
	},
];

function newRecord(r) {
	return {
		id: `r${++uid}`,
		label: r.word(),
		done: r.bool(),
		rank: r.int(20),
		due: r.bool() ? r.word() : null,
		tags: [r.word()],
	};
}

const stateOp = ({ r, live, store, spec }) => {
	const key = r.pick(Object.keys(spec.state));
	const value = spec.state[key](r, { rows: live.instance.getState().rows, store });
	live.instance.setState({ [key]: value });
	return `setState ${key} = ${JSON.stringify(value)}`;
};

const refreshOp = ({ live }) => {
	live.instance.refresh();
	return 'refresh()';
};

// Type into a bound text input or select, or click a bound checkbox, the way a
// user would, and the control must still hold what was entered: a write that
// lands on the wrong object is lost on both pages, so only this sees it. Or let
// a control drift from its bound value with no event (what a change-committed
// field shows between keystrokes and blur), then run any other operation: the
// render it causes must put the bound value back.
const controlOp = async (ctx) => {
	const { r, live, where } = ctx;
	const controls = [...live.container.querySelectorAll('input, select')];
	if (!controls.length) return null;
	const at = r.int(controls.length);
	const el = controls[at];
	const checkbox = el.type === 'checkbox';
	const text = el.tagName === 'SELECT' ? r.pick(['s', 'm', 'l']) : r.word();
	if (r.bool()) {
		if (checkbox) el.checked = !el.checked;
		else el.value = text;
		const did = (await r.pick(ctx.ops.filter((op) => op !== controlOp))(ctx)) ?? refreshOp(ctx);
		return `drift control ${at} with no event, then ${did}`;
	}
	if (checkbox) {
		const want = !el.checked;
		await live.click(el);
		expect(el.checked, `${where}the click on checkbox ${at} was lost`).toBe(want);
		return `click checkbox ${at}`;
	}
	await live.type(el, text);
	expect(el.value, `${where}the text typed into control ${at} was lost`).toBe(text);
	return `type ${JSON.stringify(text)} into control ${at}`;
};

// Start a leave of the component that stamps the snippet: hide it and show it
// again, or replace it under another key. Other operations run while the old
// one is still on the page. The leave ends before the pages are compared.
async function leaveOp(ctx) {
	const { r, live } = ctx;
	const others = ctx.ops.filter((op) => op !== leaveOp);
	const did = [];
	const during = async () => {
		await settled();
		for (let n = r.int(3); n > 0; n--) {
			did.push((await r.pick(others)(ctx)) ?? 'nothing');
			await settled();
		}
	};
	if (r.bool()) {
		live.instance.setState({ show: false });
		did.push('hide');
		await during();
		live.instance.setState({ show: true });
		did.push('show');
	} else {
		live.instance.setState({ turn: live.instance.getState().turn + 1 });
		did.push('replace');
	}
	await during();
	animate.finishAll();
	return `${did.join(', ')}, end the leave`;
}

function opsFor(spec) {
	return [
		...(spec.row ? listOps : []),
		...(spec.row && spec.inPlace !== false ? [editOp] : []),
		...(spec.records ? recordOps : []),
		...(spec.state ? [stateOp] : []),
		...(spec.controls ? [controlOp] : []),
		...(spec.more ?? []),
		refreshOp,
	];
}

// --- what is compared: the page as text, then what every handler receives

const CONTROLS = new Set(['INPUT', 'SELECT', 'TEXTAREA', 'OPTION']);

// One line per node, attributes sorted (a patch may add them in another order
// than a first build does) and each control's live value and checked state.
function serialize(node, depth = 0, out = []) {
	const pad = '  '.repeat(depth);
	if (node.nodeType === 3) {
		if (node.data) out.push(pad + JSON.stringify(node.data));
		return out;
	}
	if (node.nodeType === 8) {
		out.push(`${pad}<!--${node.data}-->`);
		return out;
	}
	const attrs = [...node.attributes].map((a) => `${a.name}=${JSON.stringify(a.value)}`).sort();
	if (CONTROLS.has(node.tagName) && node.tagName !== 'OPTION') {
		attrs.push(`.value=${JSON.stringify(node.value)}`);
	}
	if (node.type === 'checkbox') attrs.push(`.checked=${node.checked}`);
	out.push(`${pad}<${node.tagName.toLowerCase()}${attrs.map((a) => ' ' + a).join('')}>`);
	for (const child of node.childNodes) serialize(child, depth + 1, out);
	return out;
}

// The same object on both pages gets the same name, so a handler holding an
// old item, even one equal to the new one, shows up.
const names = new WeakMap();
let named = 0;
const nameOf = (value) => {
	if (value === null || typeof value !== 'object') return JSON.stringify(value);
	if (!names.has(value)) names.set(value, ++named);
	return `{id: ${JSON.stringify(value.id)}}#${names.get(value)}`;
};

// Fire a click on every element but a form control, without bubbling, so each
// listener runs alone, and list what each element's click called, by its DOM
// position. The fixtures' handlers only log what they receive. A click on a
// <label> would toggle the checkbox inside it, so no fixture has one.
function fireAll(container) {
	const out = [];
	const all = container.querySelectorAll('*');
	fired.length = 0;
	for (let i = 0; i < all.length; i++) {
		if (CONTROLS.has(all[i].tagName)) continue;
		all[i].dispatchEvent(new MouseEvent('click', { bubbles: false }));
		const calls = fired.splice(0).map(([name, ...args]) => `${name}(${args.map(nameOf).join(', ')})`);
		if (calls.length) out.push(`${i} <${all[i].tagName.toLowerCase()}> ${calls.join(' ')}`);
	}
	return out;
}

const page = (handle) => ({
	dom: serialize(handle.container).join('\n'),
	handlers: fireAll(handle.container),
});

// The view class with `state` already written before its first render. The
// fresh mount copies the live view's state layer and shares its store and row
// objects, which is a faithful copy only while a fixture has no child with
// state of its own, no key both written by setState and returned by data(), no
// unbound control, and no handler with a side effect.
const seeded = (View, state) =>
	class extends View {
		created() {
			super.created();
			this.setState(state);
		}
	};

async function run(name, spec, seed) {
	const r = random(seed);
	uid = 0;
	const store = new Store({ item: Item });
	if (spec.records) for (let i = 0; i < 4; i++) store.createRecord('item', newRecord(r));
	const state = {};
	if (spec.row) state.rows = Array.from({ length: 4 }, () => ({ id: ++uid, ...spec.row(r) }));
	for (const key in spec.state) state[key] = spec.state[key](r, { rows: state.rows, store });
	const options = { ...spec.options, store };
	const live = await mountView(seeded(spec.View, state), options);
	const ops = opsFor(spec);
	const done = [];
	try {
		for (let n = 0; n < (spec.ops ?? OPS); n++) {
			const where =
				`${name}, seed ${seed}, operation ${done.length + 1}\n` +
				`replay: PUZZLE_RANDOM_OPS_SEED=${seed} npx vitest run tests/random-ops.test.js -t ${name}\n` +
				`last operations:\n  ${done.slice(-6).join('\n  ')}\n`;
			const did = await r.pick(ops)({ r, live, store, spec, ops, where });
			if (did == null) continue;
			done.push(did);
			await settled();
			const fresh = await mountView(seeded(spec.View, live.instance.getState()), options);
			const expected = page(fresh);
			fresh.destroy();
			const actual = page(live);
			expect(actual.dom, `${where}${did}: the DOM differs from a fresh mount`).toBe(expected.dom);
			expect(actual.handlers, `${where}${did}: handlers receive different arguments`).toEqual(
				expected.handlers
			);
		}
	} finally {
		live.destroy();
		vi.useRealTimers();
	}
}

describe('random operations match a fresh mount', () => {
	for (const [name, spec] of Object.entries(fixtures)) {
		it(name, () => run(name, spec, SEED));
	}
});
