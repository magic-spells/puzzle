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
import { describe, it, expect } from 'vitest';
import { mountView, settled } from '../client-runtime/testing/index.js';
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

const SEED = Number(process.env.PUZZLE_RANDOM_OPS_SEED) || 20261130;
const OPS = 300;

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

// --- the fixtures: how to make a row, change one in place, and write view state

const label = (r) => ({ label: r.word() });
const relabel = (row, r) => {
	row.label = r.word();
};

const fixtures = {
	// `{ row.label }`, `row.id === selected`, the counter, cached handlers
	PlainRows: {
		View: PlainRows,
		row: label,
		edit: relabel,
		state: { selected: (r, { rows }) => r.pick(rows)?.id ?? null },
	},
	// record revisions, a bound checkbox through update(), a guarded getter
	RecordRows: {
		View: RecordRows,
		records: true,
		state: { selected: (r, { store }) => r.pick(store.findMany('item'))?.id ?? null },
		controls: true,
	},
	// an app function, a method, an array field, a built-in, t() with a literal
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
	// arrows reading view data, and a handler that reads view data
	ArrowRows: {
		View: ArrowRows,
		row: (r) => ({ parts: [r.int(5), r.int(5)] }),
		edit: (row, r) => (r.bool() ? row.parts.push(r.int(5)) : (row.parts[0] = r.int(5))),
		state: {
			showDone: (r) => r.bool(),
			scale: (r) => r.int(3) + 1,
			items: (r) => Array.from({ length: r.int(4) }, () => ({ done: r.bool() })),
		},
	},
	// a clock function
	ClockRows: {
		View: ClockRows,
		row: (r) => ({ label: r.word(), at: new Date(2001 + r.int(20), r.int(12), 1) }),
		edit: (row, r) => (r.bool() ? relabel(row, r) : (row.at = new Date(2001 + r.int(20), r.int(12), 1))),
	},
	// {#if}/{:else}, {#case}, && ?: ??, a condition that is a call
	IfRows: {
		View: IfRows,
		row: (r) => ({
			open: r.bool(),
			detail: r.word(),
			summary: r.word(),
			kind: r.pick(['a', 'b', 'c', 'd']),
			note: r.bool() ? r.word() : null,
			n: r.int(10),
		}),
		edit: (row, r) =>
			r.pick([
				() => (row.open = !row.open),
				() => (row.detail = r.word()),
				() => (row.summary = r.word()),
				() => (row.kind = r.pick(['a', 'b', 'c', 'd'])),
				() => (row.note = r.bool() ? r.word() : null),
				() => (row.n = r.int(10)),
			])(),
		state: { mark: (r) => r.word() },
		options: { functions: { isBig: (n) => n > 5 } },
	},
	// the item handed to a component with no slot content, and with some. No
	// in-place edit: a child given the same plain object does not refresh, which
	// is the documented limit of propsEqual (plan 6.3), not a fault to find here.
	ComponentRows: {
		View: ComponentRows,
		row: label,
		records: true,
		state: { mark: (r) => r.word() },
	},
	// two-way binds whose target is the row's item
	BindRows: {
		View: BindRows,
		row: (r) => ({ text: r.word(), done: r.bool(), size: r.pick(['s', 'm', 'l']) }),
		edit: (row, r) =>
			r.pick([
				() => (row.text = r.word()),
				() => (row.done = !row.done),
				() => (row.size = r.pick(['s', 'm', 'l'])),
			])(),
		state: { filter: (r) => r.word() },
		controls: true,
	},
	// rows inside rows, reading the outer variable and view state
	NestedRows: {
		View: NestedRows,
		row: (r) => ({ label: r.word(), cells: cells(r) }),
		edit: (row, r) =>
			r.pick([
				() => relabel(row, r),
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
		row: (r) => ({ label: r.word(), parts: cells(r).map(({ id, text }) => ({ id, label: text })) }),
		edit: (row, r) => (r.bool() ? relabel(row, r) : row.parts.reverse()),
		state: { suffix: (r) => r.word() },
	},
	// slot fallback content that reads view state
	FallbackRows: {
		View: FallbackRows,
		row: label,
		edit: relabel,
		state: { suffix: (r) => r.word() },
	},
	// <Component is> from a constant map and from a mutable module binding. The
	// only in-place edit is `kind`, for the same propsEqual reason as above.
	DynamicRows: {
		View: DynamicRows,
		row: (r) => ({ label: r.word(), kind: r.pick(['a', 'b']) }),
		edit: (row) => (row.kind = row.kind === 'a' ? 'b' : 'a'),
		records: true,
		more: [
			({ live }) => {
				swapCurrent();
				live.instance.refresh();
				return 'swap the module binding, then refresh()';
			},
		],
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
		const changed = spec.edit && r.bool();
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
// user would. Or let a control drift from its bound value with no event (what
// a change-committed field shows between keystrokes and blur), then render:
// the render must put the bound value back.
const controlOp = async ({ r, live }) => {
	const controls = [...live.container.querySelectorAll('input, select')];
	if (!controls.length) return null;
	const at = r.int(controls.length);
	const el = controls[at];
	const checkbox = el.type === 'checkbox';
	const text = el.tagName === 'SELECT' ? r.pick(['s', 'm', 'l']) : r.word();
	if (r.bool()) {
		if (checkbox) el.checked = !el.checked;
		else el.value = text;
		live.instance.refresh();
		return `drift control ${at} with no event, then refresh()`;
	}
	if (checkbox) {
		await live.click(el);
		return `click checkbox ${at}`;
	}
	await live.type(el, text);
	return `type ${JSON.stringify(text)} into control ${at}`;
};

function opsFor(spec) {
	return [
		...(spec.row ? listOps : []),
		...(spec.edit ? [editOp] : []),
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
	if (value instanceof Event) return 'event';
	if (value === null || typeof value !== 'object') return JSON.stringify(value);
	if (!names.has(value)) names.set(value, ++named);
	return `{id: ${JSON.stringify(value.id)}}#${names.get(value)}`;
};

// Fire a click on every element but a form control, without bubbling, so each
// listener runs alone; the fixtures' handlers only log what they receive.
function fireAll(container) {
	fired.length = 0;
	for (const el of container.querySelectorAll('*')) {
		if (!CONTROLS.has(el.tagName)) el.dispatchEvent(new MouseEvent('click', { bubbles: false }));
	}
	return fired.splice(0).map(([name, ...args]) => `${name}(${args.map(nameOf).join(', ')})`);
}

const page = (handle) => ({
	dom: serialize(handle.container).join('\n'),
	handlers: fireAll(handle.container),
});

// The view class with `state` already written before its first render.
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
		for (let n = 0; n < OPS; n++) {
			const did = await r.pick(ops)({ r, live, store, spec });
			if (did == null) continue;
			done.push(did);
			await settled();
			const fresh = await mountView(seeded(spec.View, live.instance.getState()), options);
			const expected = page(fresh);
			fresh.destroy();
			const actual = page(live);
			const where =
				`${name}, seed ${seed}, after operation ${done.length}: ${did}\n` +
				`replay: PUZZLE_RANDOM_OPS_SEED=${seed} npx vitest run tests/random-ops.test.js -t ${name}\n` +
				`last operations:\n  ${done.slice(-6).join('\n  ')}\n`;
			expect(actual.dom, `${where}the DOM differs from a fresh mount`).toBe(expected.dom);
			expect(actual.handlers, `${where}handlers receive different arguments`).toEqual(expected.handlers);
		}
	} finally {
		live.destroy();
	}
}

describe('random operations match a fresh mount', () => {
	for (const [name, spec] of Object.entries(fixtures)) {
		it(name, () => run(name, spec, SEED));
	}
});
