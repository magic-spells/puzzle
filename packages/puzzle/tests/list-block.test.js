// @vitest-environment jsdom
//
// Persistent list blocks (D170).
//
// An item-form `{#for}` compiles to `__l(this, owner, id, items, factory,
// meta, inputs)` — `listRows`, imported from the package root as `__l` only by
// a module that lowers a loop, so a loop-free app never carries this file. It
// keeps one ROW STATE per key across renders and returns the SAME vnode subtree
// for a row whose inputs did not change: `inputs` writes the values the row
// shows into an array, and the row is built again when one of them has changed.
// A call with no inputs function builds every row on every pass. These tests
// drive the block directly (the algorithm) and through a mounted view (the
// consequences the patcher sees), because the whole value of the feature is an
// object identity: a reused row is only free because `patch()` short-circuits
// on it. tests/list-changed.test.js covers the compare of one value.
//
// The oracle everywhere is the FACTORY: it records the key of every row it is
// asked to build, so "reused" means "the factory did not run and the same vnode
// object came back".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode } from '../client-runtime/views/ViewNode.js';
import { listRows } from '../client-runtime/views/listBlock.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { devperfInstallSink } from '../client-runtime/devperf.js';
import { mountView, settled } from '../client-runtime/testing/index.js';

class Todo extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		text: Puzzle.string(),
		done: Puzzle.boolean().default(false),
	};
}

class Author extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		name: Puzzle.string(),
	};
}

class Post extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		title: Puzzle.string(),
		authorId: Puzzle.string(),
		author: Puzzle.belongsTo('author'),
	};

	// Not a schema field: the record's revision says nothing about it.
	get shout() {
		return String(this.title).toUpperCase();
	}
}

// Proof mode off (tests/setup.js): the oracle here is how often the factory runs,
// and proof mode runs it a second time for every row the block reuses.
// tests/list-proof.test.js covers proof mode itself.
globalThis.__PUZZLE_PROVE_ROWS__ = undefined;

const KEY = { key: (item) => ViewNode.keyOf(item) };
/** A row that only hands its item on, as `<Row todo={ todo }/>` does. */
const HANDS_ON = { ...KEY, p: 1 };
const item = (s, v) => (v[0] = s.item);
/** A row that shows nothing that can change: what the compiler writes for it. */
const nothing = () => {};
const handles = [];

afterEach(() => {
	for (const handle of handles.splice(0)) handle.destroy();
	vi.restoreAllMocks();
});

/** A bare view to host blocks — no DOM, no mount: `listRows` needs neither. */
function host() {
	return new PuzzleView({});
}

/** A factory that logs every row it builds and returns a fresh row vnode. */
function recorder(built) {
	return (s) => {
		built.push(s.k);
		return new ViewNode('li', { key: s.k }, []);
	};
}

describe('list block — reused rows', () => {
	it('returns the SAME vnode object for a clean record row', () => {
		const store = new Store({ todo: Todo });
		const a = store.createRecord('todo', { id: 'a', text: 'A' });
		const b = store.createRecord('todo', { id: 'b', text: 'B' });
		const view = host();
		const built = [];

		const first = listRows(view, view, 0, [a, b], recorder(built), HANDS_ON, item);
		const second = listRows(view, view, 0, [a, b], recorder(built), HANDS_ON, item);

		// Both rows built once, on the first pass; the second pass handed back the
		// very objects the first pass produced — which is what patch() skips.
		expect(built).toEqual(['a', 'b']);
		expect(second[0]).toBe(first[0]);
		expect(second[1]).toBe(first[1]);
	});

	it('rebuilds a row whose record revision advanced, and only that row', () => {
		const store = new Store({ todo: Todo });
		const a = store.createRecord('todo', { id: 'a', text: 'A' });
		const b = store.createRecord('todo', { id: 'b', text: 'B' });
		const view = host();
		const built = [];
		const first = listRows(view, view, 0, [a, b], recorder(built), HANDS_ON, item);

		// The reference never moves — a record mutates in place — so the stored
		// render revision is the ONLY thing that can report this.
		a.update({ text: 'A2' });
		const second = listRows(view, view, 0, [a, b], recorder(built), HANDS_ON, item);

		expect(built).toEqual(['a', 'b', 'a']);
		expect(second[0]).not.toBe(first[0]);
		expect(second[1]).toBe(first[1]);
	});

	it('rebuilds when the same key carries a REPLACEMENT record', () => {
		const store = new Store({ todo: Todo });
		let a = store.createRecord('todo', { id: 'a', text: 'A' });
		const view = host();
		const built = [];
		const first = listRows(view, view, 0, [a], recorder(built), HANDS_ON, item);

		// Delete + recreate: same key, different object (walkthrough D).
		a.destroy();
		a = store.createRecord('todo', { id: 'a', text: 'again' });
		const second = listRows(view, view, 0, [a], recorder(built), HANDS_ON, item);

		expect(built).toEqual(['a', 'a']);
		expect(second[0]).not.toBe(first[0]);
	});

	it('builds a moved row again only when the row shows its counter', () => {
		const store = new Store({ todo: Todo });
		const a = store.createRecord('todo', { id: 'a' });
		const b = store.createRecord('todo', { id: 'b' });

		const plain = host();
		const plainBuilt = [];
		listRows(plain, plain, 0, [a, b], recorder(plainBuilt), KEY, nothing);
		listRows(plain, plain, 0, [b, a], recorder(plainBuilt), KEY, nothing);
		// A reorder moves DOM nodes; it does not change what a row RENDERS unless
		// the body prints the index.
		expect(plainBuilt).toEqual(['a', 'b']);

		const counting = host();
		const countingBuilt = [];
		const counter = (s, v) => (v[0] = s.i);
		listRows(counting, counting, 0, [a, b], recorder(countingBuilt), KEY, counter);
		listRows(counting, counting, 0, [b, a], recorder(countingBuilt), KEY, counter);
		expect(countingBuilt).toEqual(['a', 'b', 'b', 'a']);
	});

	it('builds again the rows whose view value changed, and no other row', () => {
		const view = host();
		const built = [];
		const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
		const d = { selected: null, unrelated: 0 };
		// `class={ item.id === selected ? 'on' : '' }`: the row lists what it shows.
		const selected = (s, v) => (v[0] = s.item.id === d.selected);
		const pass = () => listRows(view, view, 0, items, recorder(built), KEY, selected);

		pass();
		built.length = 0;

		// A view value no row shows changed: nothing is built.
		d.unrelated = 1;
		pass();
		expect(built).toEqual([]);

		// Selecting a row changes what one row shows.
		d.selected = 'a';
		pass();
		expect(built).toEqual(['a']);

		// Moving the selection changes two rows: the old one and the new one.
		built.length = 0;
		d.selected = 'c';
		pass();
		expect(built).toEqual(['a', 'c']);
	});

	it('builds every row on every pass for a call with no inputs function', () => {
		const store = new Store({ todo: Todo });
		const a = store.createRecord('todo', { id: 'a' });
		const view = host();
		const built = [];

		listRows(view, view, 0, [a], recorder(built), KEY);
		listRows(view, view, 0, [a], recorder(built), KEY);

		// The compiler leaves the inputs function out when it cannot list what a
		// row shows: `timeago` reads the clock, a handler that is not cached reads
		// the view, a nested list has rows of its own.
		expect(built).toEqual(['a', 'a']);
	});

	it('reuses a primitive row by its value and a plain-object row by the values it shows', () => {
		const view = host();
		const built = [];
		const meta = { key: (item) => item };
		listRows(view, view, 0, ['x', 'y'], recorder(built), meta, item);
		listRows(view, view, 0, ['x', 'y'], recorder(built), meta, item);
		expect(built).toEqual(['x', 'y']);

		const objects = host();
		const objectBuilt = [];
		const items = [{ id: 'p', text: 'one' }];
		const text = (s, v) => (v[0] = s.item.text);
		const pass = () => listRows(objects, objects, 0, items, recorder(objectBuilt), KEY, text);
		pass();
		pass();
		// Same object, same text: the row is reused.
		expect(objectBuilt).toEqual(['p']);

		// A change in place is read on the next pass, because the row lists the
		// value and not the object.
		items[0].text = 'two';
		pass();
		expect(objectBuilt).toEqual(['p', 'p']);

		// A new object that shows the same text is the same row.
		items[0] = { id: 'p', text: 'two' };
		pass();
		expect(objectBuilt).toEqual(['p', 'p']);
	});

	it('builds a row that shows an object whole on every pass', () => {
		const view = host();
		const built = [];
		const items = [{ id: 'p' }];

		// `{ json(item) }`: any field of the object can change in place, and the
		// row lists the object itself, so it has always changed.
		listRows(view, view, 0, items, recorder(built), KEY, item);
		listRows(view, view, 0, items, recorder(built), KEY, item);

		expect(built).toEqual(['p', 'p']);
	});

	it('keeps s.c and s.hN across the rebuilds of a row', () => {
		const view = host();
		const items = [{ id: 'p' }];
		const seen = [];
		const factory = (s) => {
			s.h0 ??= () => s.item;
			s.c[0] ??= new ViewNode('span', {}, []);
			seen.push({ handler: s.h0, cached: s.c[0] });
			return new ViewNode('li', { key: s.k }, [s.c[0]]);
		};

		listRows(view, view, 0, items, factory, KEY);
		listRows(view, view, 0, items, factory, KEY);

		// The ROW is rebuilt (no inputs function) but its handler and its static
		// subtree come off the row state, so allocation drops to the dynamic vnodes.
		expect(seen).toHaveLength(2);
		expect(seen[1].handler).toBe(seen[0].handler);
		expect(seen[1].cached).toBe(seen[0].cached);
	});
});

describe('list block — dev counters', () => {
	it('reports rows reused and rows built', () => {
		const store = new Store({ author: Author, post: Post });
		const post = store.createRecord('post', { id: 'p1', title: 'hi' });
		const view = host();
		const events = [];
		const off = devperfInstallSink((event) => {
			if (event.type === 'list-rows') events.push(event);
		});
		try {
			listRows(view, view, 0, [post], recorder([]), KEY, nothing);
			listRows(view, view, 0, [post], recorder([]), KEY, nothing);
			// A second site with no inputs function builds its row on every pass —
			// the counter is how an author finds out that a list is still slow.
			listRows(view, view, 1, [post], recorder([]), KEY);
			listRows(view, view, 1, [post], recorder([]), KEY);
		} finally {
			off();
		}

		expect(events.map((event) => [event.cached, event.built])).toEqual([
			[0, 1],
			[1, 0],
			[0, 1],
			[0, 1],
		]);
	});
});

describe('list block — keys', () => {
	it('builds a null-keyed row on every pass, warning through ViewNode.keyOf only', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const view = host();
		const built = [];
		const items = [{ name: 'no key here' }];

		listRows(view, view, 0, items, recorder(built), KEY, nothing);
		listRows(view, view, 0, items, recorder(built), KEY, nothing);

		// Positional diffing, today's semantics — and no second voice: keyOf owns
		// the diagnostic and warns once per session.
		expect(built).toEqual([null, null]);
		expect(view.__lists[0].rows.size).toBe(0);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0][0])).toContain('no usable key');
	});

	it('builds the DUPLICATE of a key on every pass and warns once', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new Store({ todo: Todo });
		const a = store.createRecord('todo', { id: 'a' });
		const view = host();
		const built = [];

		const first = listRows(view, view, 0, [a, a], recorder(built), KEY, nothing);
		const second = listRows(view, view, 0, [a, a], recorder(built), KEY, nothing);

		// The first occurrence owns the row state; the second can never be reused
		// (one state cannot describe two positions), so it is rebuilt every pass.
		expect(built).toEqual(['a', 'a', 'a']);
		expect(second[0]).toBe(first[0]);
		expect(second[1]).not.toBe(first[1]);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0][0])).toContain('duplicate key');
	});
});

describe('list block — values a record does not hold itself', () => {
	// The record's own revision says nothing about a related record or a
	// getter's inputs. The row lists the VALUE it shows, so it is reused while
	// the value is the same and built when the value changes, whoever changed it.
	const cases = [
		[
			'a relation',
			(s, v) => (v[0] = s.item.author?.name),
			(store) => store.findOne('author', 'u1').update({ name: 'Grace' }),
		],
		[
			'a computed getter',
			(s, v) => (v[0] = s.item.shout),
			(store) => store.findOne('post', 'p1').update({ title: 'yo' }),
		],
		[
			'a deep path',
			(s, v) => (v[0] = s.item.author?.name?.length),
			(store) => store.findOne('author', 'u1').update({ name: 'Grace' }),
		],
	];

	for (const [what, inputs, change] of cases) {
		it(`reuses a record row that shows ${what}, and builds it when the value changes`, () => {
			const store = new Store({ author: Author, post: Post });
			store.createRecord('author', { id: 'u1', name: 'Ada' });
			store.createRecord('author', { id: 'u2', name: 'Bob' });
			const post = store.createRecord('post', { id: 'p1', title: 'hi', authorId: 'u1' });
			const view = host();
			const built = [];
			const pass = () => listRows(view, view, 0, [post], recorder(built), KEY, inputs);

			pass();
			pass();
			expect(built).toEqual(['p1']);

			// A record this row does not show changed.
			store.findOne('author', 'u2').update({ name: 'Bobby' });
			pass();
			expect(built).toEqual(['p1']);

			change(store);
			pass();
			expect(built).toEqual(['p1', 'p1']);
		});
	}

	it('reuses a record row that shows plain fields, until one of them changes', () => {
		const store = new Store({ author: Author, post: Post });
		const post = store.createRecord('post', { id: 'p1', title: 'hi' });
		const view = host();
		const built = [];
		const fields = (s, v) => ((v[0] = s.item.title), (v[1] = s.item.id));
		const pass = () => listRows(view, view, 0, [post], recorder(built), KEY, fields);

		pass();
		pass();
		expect(built).toEqual(['p1']);

		// A field the row does not show moves the record's revision and no value
		// the row lists.
		post.update({ authorId: 'u9' });
		pass();
		expect(built).toEqual(['p1']);

		post.update({ title: 'hello' });
		pass();
		expect(built).toEqual(['p1', 'p1']);
	});
});

describe('list block — row lifetime', () => {
	it('drops the rows a pass did not visit, and rebuilds them if they return', () => {
		const store = new Store({ todo: Todo });
		const a = store.createRecord('todo', { id: 'a' });
		const b = store.createRecord('todo', { id: 'b' });
		const view = host();
		const built = [];

		listRows(view, view, 0, [a, b], recorder(built), KEY, nothing);
		listRows(view, view, 0, [a], recorder(built), KEY, nothing);
		expect(view.__lists[0].rows.size).toBe(1);

		listRows(view, view, 0, [a, b], recorder(built), KEY, nothing);
		expect(built).toEqual(['a', 'b', 'b']);
	});

	// A factory that throws must not leave a row that looks clean. The block records
	// the row (and its new item) before building it, so the next pass over the same
	// items used to hand back `null` for a new key, or the PREVIOUS item's vnode for
	// an existing one. The hybrid/static takeover is the path that renders the same
	// instance twice, and it reported `TypeError … 'isSlot'` instead of the real error.
	it('rebuilds a row whose factory threw, on the next pass', () => {
		const view = host();
		const byFirstChar = { key: (item) => item[0] };
		const built = [];
		let throwFor = 'b1';
		const factory = (s) => {
			built.push(s.item);
			if (s.item === throwFor) throw new Error('row failed');
			return new ViewNode('li', { key: s.k }, [new ViewNode('text', { value: s.item })]);
		};
		const label = (vnode) => vnode?.children[0].attrs.value;
		const pass = (items) => listRows(view, view, 0, items, factory, byFirstChar, item);

		// A NEW key whose first build throws.
		pass(['a1']);
		expect(() => pass(['a1', 'b1'])).toThrow('row failed');
		throwFor = null;
		// The values are the ones the failed pass stored, so only the missing
		// vnode says this row still has to be built.
		const second = pass(['a1', 'b1']);
		expect(label(second[1])).toBe('b1');

		// An EXISTING key whose new item throws.
		throwFor = 'a2';
		expect(() => pass(['a2', 'b1'])).toThrow('row failed');
		throwFor = null;
		const third = pass(['a2', 'b1']);
		expect(label(third[0])).toBe('a2');
		expect(third[1]).toBe(second[1]);

		expect(built).toEqual(['a1', 'b1', 'b1', 'a2', 'a2']);
	});

	// The values are compared, and stored, before the missing vnode is looked at.
	// The other order would skip the compare for the row built after a throw, and
	// leave the values of the pass that threw as that row's own.
	it('stores the values of the pass that builds a row after a throw', () => {
		const view = host();
		const built = [];
		let throwFor = 'a2';
		const factory = (s) => {
			built.push(s.item);
			if (s.item === throwFor) throw new Error('row failed');
			return new ViewNode('li', { key: s.k }, [new ViewNode('text', { value: s.item })]);
		};
		const label = (vnode) => vnode.children[0].attrs.value;
		const pass = (value) => listRows(view, view, 0, [value], factory, { key: (v) => v[0] }, item);

		pass('a1');
		expect(() => pass('a2')).toThrow('row failed');
		throwFor = null;
		expect(label(pass('a3')[0])).toBe('a3');
		// 'a2' is what the throwing pass stored. The row shows 'a3' now.
		expect(label(pass('a2')[0])).toBe('a2');

		expect(built).toEqual(['a1', 'a2', 'a3', 'a2']);
	});

	it('keeps its rows while the site is NOT VISITED (an {#if} around the loop)', () => {
		const store = new Store({ todo: Todo });
		const a = store.createRecord('todo', { id: 'a' });
		const view = host();
		const built = [];
		const other = [];
		const first = listRows(view, view, 0, [a], recorder(built), KEY, nothing);

		// Two renders in which the enclosing branch was false: site 0 is not called
		// at all while the rest of the template renders (site 1 stands in for it),
		// so nothing expires (walkthrough G). Dropping happens only inside a pass,
		// and memory stays bounded by what the site last showed.
		listRows(view, view, 1, [{ id: 'z' }], recorder(other), KEY);
		listRows(view, view, 1, [{ id: 'z' }], recorder(other), KEY);
		expect(view.__lists[0].rows.size).toBe(1);

		const revisited = listRows(view, view, 0, [a], recorder(built), KEY, nothing);

		expect(built).toEqual(['a']);
		expect(revisited[0]).toBe(first[0]);
	});

	it('keys a NESTED list per outer row and lets it die with that row', () => {
		const store = new Store({ todo: Todo });
		const a = store.createRecord('todo', { id: 'a' });
		const b = store.createRecord('todo', { id: 'b' });
		const view = host();
		const inner = [];
		const rows = new Map();

		const render = (items) =>
			listRows(
				view,
				view,
				0,
				items,
				(s) => {
					rows.set(s.k, s);
					// The compiler passes the ROW as the owner for a nested site.
					const kids = listRows(view, s, 1, [{ id: s.k + '-1' }], (t) => {
						inner.push(t.k);
						return new ViewNode('li', { key: t.k }, []);
					}, KEY);
					return new ViewNode('ul', { key: s.k }, kids);
				},
				// No inputs function: a row with a list of its own is built every pass.
				KEY
			);

		render([a, b]);
		expect(inner).toEqual(['a-1', 'b-1']);
		// Each row owns its own block — separate site tables, not one shared by id.
		expect(rows.get('a').__lists[1]).not.toBe(rows.get('b').__lists[1]);

		render([a]);
		// b's row state is gone, and its nested block went with it.
		expect(view.__lists[0].rows.has('b')).toBe(false);
		expect(rows.get('b').__lists[1].rows.size).toBe(1); // detached, unreachable
	});
});

describe('list block — controlled values in a reused row', () => {
	it('collects controls when meta.ctrl and re-asserts a drifted value', async () => {
		const store = new Store({ todo: Todo });
		const todo = store.createRecord('todo', { id: 'a', text: 'typed' });
		const meta = { ...KEY, ctrl: true };

		class Form extends PuzzleView {
			data() {
				return { todos: this.ctx.store.findMany('todo') };
			}

			render() {
				return new ViewNode(
					'form',
					{},
					listRows(
						this,
						this,
						0,
						this.getData().todos,
						(s) =>
							new ViewNode('div', { key: s.k }, [
								new ViewNode('input', { type: 'text', value: s.item.text }, []),
							]),
						meta,
						(s, v) => (v[0] = s.item.text)
					)
				);
			}
		}

		const view = await mountView(Form, { store });
		handles.push(view);
		const input = view.find('input');
		expect(input.value).toBe('typed');

		// The user typed without committing (a change-committed field, an IME
		// composition): the live DOM now disagrees with state. A clean pass returns
		// the same vnode, so the ONLY thing that can correct this is the control
		// list patch() re-asserts on the identity short-circuit.
		input.value = 'drifted';
		view.instance.setState('tick', 1);
		await settled();

		expect(input.value).toBe('typed');
	});
});

describe('list block — component rows', () => {
	let dataRuns = {};

	class Row extends PuzzleView {
		data() {
			const id = this.props.todo.id;
			dataRuns[id] = (dataRuns[id] ?? 0) + 1;
			return { text: this.props.todo.text };
		}

		render() {
			return new ViewNode('li', { 'data-id': this.props.todo.id }, [
				new ViewNode('text', { value: this.getData().text }),
			]);
		}
	}

	class List extends PuzzleView {
		data() {
			return { todos: this.ctx.store.findMany('todo') };
		}

		render() {
			return new ViewNode(
				'ul',
				{},
				listRows(
					this,
					this,
					0,
					this.getData().todos,
					(s) =>
						new ViewNode(
							Row,
							{
								key: s.k,
								todo: s.item,
								remove: (s.h0 ??= () => this.ctx.store.findOne('todo', s.item.id)),
							},
							[]
						),
					HANDS_ON,
					item
				)
			);
		}
	}

	it('leaves a clean row\'s child alone and refreshes a dirty one exactly once', async () => {
		const store = new Store({ todo: Todo });
		for (const id of ['a', 'b', 'c']) store.createRecord('todo', { id, text: id });
		const view = await mountView(List, { store });
		handles.push(view);
		dataRuns = {};

		store.findOne('todo', 'b').update({ text: 'changed' });
		await settled();

		// The cached `remove` handler is the whole point: with a fresh closure per
		// row per render (D62's inline arm) all three children would re-run data().
		expect(dataRuns).toEqual({ b: 1 });
		expect(view.find('[data-id="b"]').textContent).toBe('changed');
		expect(view.findAll('li')).toHaveLength(3);
	});
});
