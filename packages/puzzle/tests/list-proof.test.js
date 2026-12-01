// @vitest-environment jsdom
//
// Proof mode for reused list rows: the development-only check at the end of
// client-runtime/views/listBlock.js.
//
// When a list returns a row from its cache, proof mode builds that row again on
// a throwaway row state and compares the fresh vnodes with the cached ones. A
// row that differs is reported to `globalThis.__PUZZLE_PROVE_ROWS__`.
// tests/setup.js installs a reporter there that fails the running test, so
// every other suite proves the rows it reuses. This suite causes reports on
// purpose, so it collects them instead.
//
// In order: the switch; the report, on a row the compiler emits; what "equal"
// means, one test per rule; and that the second build changes nothing a render
// without proof mode would see.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode, PORTAL_TAG, SLOT_TAG } from '../client-runtime/views/ViewNode.js';
import { listRows as __l, stamp } from '../client-runtime/views/listBlock.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { devperfInstallSink } from '../client-runtime/devperf.js';
import { mountView, settled } from '../client-runtime/testing/index.js';
// Compiler output: `npm run build:list-proof`.
import Inbox from './fixtures/list-proof/Inbox.compiled.js';

const installedBySetup = globalThis.__PUZZLE_PROVE_ROWS__;
const reports = [];
const collect = (report) => reports.push(report);
globalThis.__PUZZLE_PROVE_ROWS__ = collect;

const handles = [];

afterEach(() => {
	for (const handle of handles.splice(0)) handle.destroy();
	vi.restoreAllMocks();
	reports.length = 0;
	globalThis.__PUZZLE_PROVE_ROWS__ = collect;
});

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });

// A primitive item is its own key.
const KEY = { key: (item) => item };
// The inputs function of a row that shows nothing which can change, so the row
// is reused on every pass. Most rows here show more than that on purpose: the
// difference is what proof mode has to find.
const nothing = () => {};

/** A bare view to host a block: `listRows` needs no DOM and no mount. */
function host() {
	return new PuzzleView({});
}

/**
 * One row, two passes. The first pass builds the row with `cached`. The second
 * pass reuses it, so proof mode builds it again, this time with `fresh`.
 * Returns what proof mode reported.
 */
function prove(cached, fresh = cached) {
	const view = host();
	let build = cached;
	const factory = (s) => build(s);
	__l(view, view, 0, ['k'], factory, KEY, nothing);
	build = fresh;
	__l(view, view, 0, ['k'], factory, KEY, nothing);
	return reports.splice(0);
}

// Every report from `prove` starts with this.
const AT = '[puzzle] row cache proof: PuzzleView list #0 key "k" at ';

class Message extends PuzzleModel {
	static schema = {
		id: Puzzle.number().primary(),
		subject: Puzzle.string(),
	};
}

describe('proof mode: the switch', () => {
	it('is on in every suite, through tests/setup.js', () => {
		expect(installedBySetup).toBeTypeOf('function');
		expect(installedBySetup).not.toBe(collect);
	});

	// The reporter and the check of tests/setup.js together, as every other
	// suite runs them. Nothing in the test itself fails: it leaves a report
	// behind, and the check setup runs after every test fails it for that.
	it.fails('fails the test that reused a row which would build differently', () => {
		globalThis.__PUZZLE_PROVE_ROWS__ = installedBySetup;
		const row = (value) => (s) => h('li', { key: s.k }, [text(value)]);
		prove(row('A'), row('B'));
	});

	it('builds a reused row a second time only while the switch is a function', () => {
		let builds = 0;
		const row = (s) => {
			builds++;
			return h('li', { key: s.k });
		};

		prove(row);
		expect(builds).toBe(2);

		for (const off of [undefined, true]) {
			builds = 0;
			globalThis.__PUZZLE_PROVE_ROWS__ = off;
			prove(row);
			expect(builds).toBe(1);
		}
	});
});

describe('proof mode: a reused row that would build differently', () => {
	it('reports an impure function with the view, the list, the key and the path', async () => {
		const store = new Store({ message: Message });
		store.createRecord('message', { id: 42, subject: 'Hello' });
		// Not a function of its argument: each call gives the next letter.
		let calls = 0;
		const stamp = () => 'ABC'[calls++];

		const view = await mountView(Inbox, { store, functions: { stamp } });
		handles.push(view);
		expect(view.findAll('td')[1].textContent).toBe('A');
		expect(reports).toEqual([]);

		// A parent render that touches nothing the row shows. The subject is the
		// same subject, so the row is reused, and `stamp` is not asked again.
		view.instance.setState('tick', 1);
		await settled();

		expect(reports).toEqual([
			'[puzzle] row cache proof: Inbox list #0 key 42 at tr>td[1]>text: cached "A", fresh "B"',
		]);
		// The report is all proof mode does. The page still shows the cached row,
		// as it does with proof mode off.
		expect(view.findAll('td')[1].textContent).toBe('A');
	});

	it('reports a fresh build that throws, and lets the pass finish', () => {
		const view = host();
		let fail = false;
		const factory = (s) => {
			if (fail) throw new Error('boom');
			return h('li', { key: s.k });
		};
		const first = __l(view, view, 0, ['k'], factory, KEY, nothing);
		fail = true;
		const second = __l(view, view, 0, ['k'], factory, KEY, nothing);

		expect(second[0]).toBe(first[0]);
		expect(reports).toEqual([AT + 'li: the fresh build threw Error: boom']);
	});

	// The nodes a slot marker keeps for its snippet are the same claim.
	it('reports a kept stamp with what the snippet fits, its parameters and the path', () => {
		let calls = 0;
		const snippet = {
			fits: 'row',
			params: ['item', 'index'],
			in: nothing,
			fn: () => [h('b', {}, [text('ABC'[calls++])])],
		};
		const marker = { args: {}, st: {} };

		const first = stamp(snippet, marker);
		expect(reports).toEqual([]);
		const second = stamp(snippet, marker);

		expect(second).toBe(first);
		expect(reports).toEqual([
			'[puzzle] row cache proof: snippet "row" (item,index) at #snippet>b>text: cached "A", fresh "B"',
		]);
	});
});

describe('proof mode: what equal means', () => {
	it('the same tag', () => {
		const row = (tag) => (s) => h('li', { key: s.k }, [h(tag)]);
		expect(prove(row('b'), row('b'))).toEqual([]);
		expect(prove(row('b'), row('i'))).toEqual([AT + 'li>b.tag: cached "b", fresh "i"']);

		// A component's tag is its class.
		class Avatar extends PuzzleView {}
		class Badge extends PuzzleView {}
		expect(prove(row(Avatar), row(Avatar))).toEqual([]);
		expect(prove(row(Avatar), row(Badge))).toEqual([
			AT + 'li>Avatar.tag: cached "Avatar", fresh "Badge"',
		]);
	});

	it('the very same key', () => {
		const row = (key) => (s) => h('ul', { key: s.k }, [h('li', { key })]);
		expect(prove(row('a'), row('a'))).toEqual([]);
		expect(prove(row(NaN), row(NaN))).toEqual([]);
		expect(prove(row('a'), row('b'))).toEqual([AT + 'ul>li.key: cached "a", fresh "b"']);

		// The patcher matches a key by identity, so two objects with the same
		// fields are two keys: a fresh render would replace the element.
		const key = { id: 1 };
		expect(prove(row(key), row(key))).toEqual([]);
		expect(prove(row(key), row({ id: 1 }))).toEqual([
			AT + 'ul>li.key: cached Object, fresh another Object',
		]);
	});

	it('the same attribute values', () => {
		const row = (attrs) => (s) => h('li', { key: s.k, ...attrs });
		expect(prove(row({ class: 'a', width: NaN }), row({ class: 'a', width: NaN }))).toEqual([]);
		expect(prove(row({ class: 'a' }), row({ class: 'b' }))).toEqual([
			AT + 'li.class: cached "a", fresh "b"',
		]);
		// An attribute only one of the two has, even one with no value: a missing
		// attribute and an undefined one are different to the patcher (`'value' in
		// attrs` decides what a `text` vnode is) and to a component's prop count.
		expect(prove(row({ hidden: undefined }), row({}))).toEqual([
			AT + 'li.hidden: only the cached build has it',
		]);
		expect(prove(row({}), row({ hidden: undefined }))).toEqual([
			AT + 'li.hidden: only the fresh build has it',
		]);

		// A text node's value, and the number of children.
		const cells = (...values) => (s) =>
			h('tr', { key: s.k }, values.map((value) => h('td', {}, [text(value)])));
		expect(prove(cells('x', 'A'), cells('x', 'B'))).toEqual([
			AT + 'tr>td[1]>text: cached "A", fresh "B"',
		]);
		expect(prove(cells('x', 'A'), cells('x'))).toEqual([
			AT + 'tr.children.length: cached 2, fresh 1',
		]);
	});

	it('an array or a plain object by its contents, any other object by identity', () => {
		const row = (value) => (s) => h('li', { key: s.k, value });
		// An object literal in a template is a new object on every build.
		expect(prove(row({ a: [1, { b: 2 }] }), row({ a: [1, { b: 2 }] }))).toEqual([]);
		expect(prove(row({ a: [1, { b: 2 }] }), row({ a: [1, { b: 3 }] }))).toEqual([
			AT + 'li.value.a.1.b: cached 2, fresh 3',
		]);
		// An array's length is part of its contents, holes included.
		expect(prove(row(Array(1)), row(Array(3)))).toEqual([
			AT + 'li.value.length: cached 1, fresh 3',
		]);

		// Two records with the same fields are still two records.
		const one = new Store({ message: Message }).createRecord('message', { id: 1, subject: 'x' });
		const two = new Store({ message: Message }).createRecord('message', { id: 1, subject: 'x' });
		expect(prove(row(one), row(one))).toEqual([]);
		expect(prove(row(one), row(two))).toEqual([
			AT + 'li.value: cached Object, fresh another Object',
		]);
	});

	it('a Date by its time', () => {
		// The row compare takes a shown Date by its time, so a row is reused when
		// its item was replaced by one with an equal Date. Proof mode has to call
		// the two Dates equal as well.
		const row = (value) => (s) => h('time', { key: s.k, datetime: value });
		expect(prove(row(new Date(5)), row(new Date(5)))).toEqual([]);
		expect(prove(row(new Date(5)), row(new Date(6)))).toEqual([
			AT + 'time.datetime: cached 5, fresh 6',
		]);
	});

	it('a handler equals a handler, and a class only itself', () => {
		// A new closure on every build. An uncached handler is one, and so is a
		// row-cached handler when the throwaway row builds its own.
		const row = (s) => h('button', { key: s.k, '@click': () => s.item });
		expect(prove(row, row)).toEqual([]);

		// A handler that went away is still a difference.
		const off = (s) => h('button', { key: s.k, '@click': null });
		expect(prove(row, off)).toEqual([AT + 'button.@click: cached Function, fresh Null']);

		// A class is a value the row was handed, not a closure the row made.
		class Card extends PuzzleView {}
		class Chart extends PuzzleView {}
		const show = (renderer) => (s) => h('li', { key: s.k, renderer });
		expect(prove(show(Card), show(Card))).toEqual([]);
		expect(prove(show(Card), show(Chart))).toEqual([
			AT + 'li.renderer: cached Function, fresh another Function',
		]);
	});

	it('a bind attribute must be the same function', () => {
		const owner = host();
		const first = { text: 'x' };
		const second = { text: 'x' };
		const row = (target) => (s) =>
			h('div', { key: s.k }, [
				h('input', { value: target.text, '@input:bind': owner.__bind(target, 'text', 'v') }),
			]);

		// `__bind` hands out one function per target, so a row bound to the same
		// object proves equal however often it is built.
		expect(prove(row(first), row(first))).toEqual([]);
		// A different function means the cached row would write to an object the
		// list no longer holds.
		expect(prove(row(first), row(second))).toEqual([
			AT + 'div>input.@input:bind: cached Function, fresh another Function',
		]);
	});

	it('a component by its props and its slot content', () => {
		class Card extends PuzzleView {}
		const row = (label, body) => (s) =>
			h('li', { key: s.k }, [h(Card, { label }, [text(body)])]);

		expect(prove(row('a', 'x'), row('a', 'x'))).toEqual([]);
		expect(prove(row('a', 'x'), row('b', 'x'))).toEqual([
			AT + 'li>Card.label: cached "a", fresh "b"',
		]);
		expect(prove(row('a', 'x'), row('a', 'y'))).toEqual([
			AT + 'li>Card>text: cached "x", fresh "y"',
		]);
	});

	it("a component's own tree is not compared", async () => {
		const counters = [];

		class Counter extends PuzzleView {
			created() {
				counters.push(this);
			}

			render() {
				return h('b', {}, [text(String(this.getData().n ?? 0))]);
			}
		}

		class Counters extends PuzzleView {
			render() {
				return h(
					'ul',
					{},
					__l(this, this, 0, ['k'], (s) => h('li', { key: s.k }, [h(Counter)]), KEY, nothing)
				);
			}
		}

		const view = await mountView(Counters);
		handles.push(view);

		// The child changes what it shows by itself. Its row in the parent is the
		// same row: same class, same props, same slot content.
		counters[0].setState('n', 1);
		await settled();
		view.instance.setState('tick', 1);
		await settled();

		expect(view.find('b').textContent).toBe('1');
		expect(reports).toEqual([]);
	});

	it('a record prop the mounted child has seen change', async () => {
		class Subject extends PuzzleView {
			data({ props }) {
				return { subject: props.message.subject };
			}

			render() {
				return h('b', {}, [text(this.getData().subject)]);
			}
		}

		// Rows keyed by an id. Each hands the record it looks up to a child, and
		// lists nothing: a template cannot write this row, and that is the point.
		class Subjects extends PuzzleView {
			render() {
				const { store } = this.ctx;
				return h(
					'ul',
					{},
					__l(
						this,
						this,
						0,
						[1],
						(s) => h('li', { key: s.k }, [h(Subject, { message: store.findOne('message', s.item) })]),
						KEY,
						nothing
					)
				);
			}
		}

		const store = new Store({ message: Message });
		const message = store.createRecord('message', { id: 1, subject: 'old' });
		const view = await mountView(Subjects, { store });
		handles.push(view);
		view.instance.setState('tick', 1);
		await settled();
		expect(reports).toEqual([]);

		// The record changes in place, so the prop is the same object in both
		// builds. The id is the same id, so the row is reused, and a reused vnode
		// is never patched: the child keeps showing the old subject.
		message.update({ subject: 'new' });
		view.instance.setState('tick', 2);
		await settled();

		expect(view.find('b').textContent).toBe('old');
		expect(reports).toEqual([
			'[puzzle] row cache proof: Subjects list #0 key 1 at li>Subject: a record prop changed since the child last refreshed',
		]);
	});

	it('a slot marker by its name, its arguments and the fallback it showed', () => {
		const row = (name, item, body, shown) => (s) => {
			const marker = h(SLOT_TAG, { name, args: { item }, fallback: () => [text(body)] });
			if (shown) {
				// What viewManager's `fill` leaves on a marker that showed its fallback.
				marker.children = marker.attrs.fallback();
				marker.attrs.fallback = null;
			}
			return h('li', { key: s.k }, [marker]);
		};

		expect(prove(row('cell', 1, 'A', true), row('cell', 1, 'A'))).toEqual([]);
		expect(prove(row('cell', 1, 'A', true), row('cell', 2, 'A'))).toEqual([
			AT + 'li>slot.args.item: cached 1, fresh 2',
		]);
		expect(prove(row('cell', 1, 'A', true), row('head', 1, 'A'))).toEqual([
			AT + 'li>slot.name: cached "cell", fresh "head"',
		]);
		expect(prove(row('cell', 1, 'A', true), row('cell', 1, 'B'))).toEqual([
			AT + 'li>slot>text: cached "A", fresh "B"',
		]);

		// A fallback nothing showed is not built to be compared (D141).
		const body = vi.fn(() => [text('A')]);
		expect(prove((s) => h('li', { key: s.k }, [h(SLOT_TAG, { fallback: body })]))).toEqual([]);
		expect(body).not.toHaveBeenCalled();
	});

	// The same rule on the patcher itself, so a change to what `fill` leaves on
	// a cached marker shows up here.
	it('a fallback the patcher built into the cached marker', async () => {
		let label = 'A';

		class Cells extends PuzzleView {
			render() {
				return h(
					'ul',
					{},
					__l(
						this,
						this,
						0,
						['k'],
						(s) =>
							h('li', { key: s.k }, [
								h(SLOT_TAG, {
									name: 'cell',
									args: { item: s.item },
									fallback: () => [text(label)],
								}),
							]),
						KEY,
						(s, v) => (v[0] = s.item)
					)
				);
			}
		}

		// Nothing fills the marker, so the first render builds its fallback into
		// the cached marker and clears the thunk.
		const view = await mountView(Cells);
		handles.push(view);
		view.instance.setState('tick', 1);
		await settled();
		expect(reports).toEqual([]);

		// The row is reused, so the page keeps the fallback it built first.
		label = 'B';
		view.instance.setState('tick', 2);
		await settled();

		expect(view.find('li').textContent).toBe('A');
		expect(reports).toEqual([
			'[puzzle] row cache proof: Cells list #0 key "k" at li>slot>text: cached "A", fresh "B"',
		]);
	});

	it('the children under a portal', () => {
		const row = (body) => (s) => h('li', { key: s.k }, [h(PORTAL_TAG, {}, [text(body)])]);
		expect(prove(row('A'), row('A'))).toEqual([]);
		expect(prove(row('A'), row('B'))).toEqual([AT + 'li>portal>text: cached "A", fresh "B"']);
	});

	it('the seed of an island, like any other children', () => {
		// A mounted island keeps the children it was seeded with, but a row that
		// is mounted again shows the seed of that render, so an old seed in a
		// reused row is a difference.
		const row = (seed) => (s) => h('div', { key: s.k, island: true }, [text(seed)]);
		expect(prove(row('old'), row('new'))).toEqual([AT + 'div>text: cached "old", fresh "new"']);
	});
});

describe('proof mode: the second build leaves real state alone', () => {
	// A row with everything a row state holds: a cached handler, a static
	// subtree, and a nested list whose block lives on the row.
	function nestedRows(view, states = []) {
		const factory = (s) => {
			states.push(s);
			s.h0 ??= () => s.item;
			s.c[0] ??= h('span');
			return h('ul', { key: s.k, '@click': s.h0 }, [
				s.c[0],
				...__l(view, s, 1, ['n'], (t) => h('li', { key: t.k }), KEY, nothing),
			]);
		};
		// The compiler gives a row with a list of its own no inputs function. This
		// one has one, so that there is a reused row whose state holds a block.
		return () => __l(view, view, 0, ['k'], factory, KEY, nothing);
	}

	it('fills the handlers, static subtrees and nested blocks of a throwaway row', () => {
		const states = [];
		const pass = nestedRows(host(), states);

		const first = pass();
		const real = states[0];
		const handler = real.h0;
		const subtree = real.c[0];
		const block = real.__lists[1];
		const gen = block.gen;

		const second = pass();
		const throwaway = states[1];

		// The pass returned the cached row. Proof mode built one more beside it.
		expect(second[0]).toBe(first[0]);
		expect(states).toHaveLength(2);
		expect(throwaway).not.toBe(real);

		expect(real.h0).toBe(handler);
		expect(real.c[0]).toBe(subtree);
		expect(real.__lists[1]).toBe(block);
		expect(block.gen).toBe(gen);

		expect(throwaway.h0).not.toBe(handler);
		expect(throwaway.c[0]).not.toBe(subtree);
		expect(throwaway.__lists[1]).not.toBe(block);
		expect(reports).toEqual([]);
	});

	it("stays out of the view's bind diagnostics", async () => {
		// The shape the compiler emits for a plain-object bind beside record rows
		// that bind the same field, hand-written so the row can count its builds:
		//
		//   <input class="draft" value={ draft.subject } />
		//   {#for message in messages}
		//     <input value={ message.subject } />
		//   {/for}
		let builds = 0;

		class Notes extends PuzzleView {
			data() {
				// A new `draft` on every run: the mistake the diagnostic names.
				return { draft: { subject: '' }, messages: this.ctx.store.findMany('message') };
			}
		}

		const __L1 = { key: ViewNode.keyOf, ctrl: true, p: 1 };

		Notes.prototype.render = function () {
			const __d = this.getData();

			return new ViewNode('puzzle-view', {}, [
				new ViewNode('input', {
					class: 'draft',
					value: __d.draft?.subject,
					'@input:bind': this.__bind(__d.draft ?? 0, 'subject', 'v'),
				}, []),
				...__l(this, this, 0, __d.messages, (s) => (
					builds++,
					new ViewNode('input', {
						key: s.k,
						value: s.item?.subject,
						'@input:bind': this.__bind(s.item ?? 0, 'subject', 'v'),
					}, [])
				), __L1, (s, v) => (v[0] = s.item, v[1] = s.item?.subject)),
			]);
		};

		const store = new Store({ message: Message });
		store.createRecord('message', { id: 1, subject: 'one' });
		store.createRecord('message', { id: 2, subject: 'two' });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const view = await mountView(Notes, { store });
		handles.push(view);
		expect(builds).toBe(2);

		// Typing writes to the old `draft`; the render that follows gets a new one,
		// so the write is lost and the view says so, once.
		const draft = view.find('.draft');
		draft.value = 'typed';
		draft.dispatchEvent(new InputEvent('input', { bubbles: true }));
		await settled();

		// Both rows were reused in that render, and proven: two more builds, with
		// the same bound function each, so nothing to report.
		expect(builds).toBe(4);
		expect(reports).toEqual([]);
		// Those two builds called `__bind` for two more objects under the same
		// field. Had the view counted them, it could no longer tell which object
		// replaced the one written to, and would have kept quiet.
		const lost = warn.mock.calls.filter((call) =>
			String(call[0]).includes('object behind a bound path')
		);
		expect(lost).toHaveLength(1);
	});

	it('stays out of the development counters', () => {
		const pass = nestedRows(host());
		const events = [];
		const off = devperfInstallSink((event) => {
			if (event.type === 'list-rows') events.push([event.cached, event.built]);
		});
		try {
			pass();
			// The nested list, then the list that holds it.
			expect(events.splice(0)).toEqual([[0, 1], [0, 1]]);

			pass();
			// One reused row. The nested list the throwaway row built is not counted.
			expect(events).toEqual([[1, 0]]);
		} finally {
			off();
		}
	});
});
