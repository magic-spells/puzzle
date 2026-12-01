// @vitest-environment jsdom
// Keyed reconciliation identity (batch-2 hardening): the (tag, key) pair is
// compared by native SameValueZero via tag-partitioned nested Maps, NOT by
// `tag + '\x00' + key` string concatenation. Concatenation collapsed keys that
// only differ by type (`1` vs `"1"`, `NaN` vs `"NaN"`) and stringified component
// class tags to their source — unmounting a live row, aliasing two logical rows
// onto one DOM node, and firing a false duplicate-key warning. Plus: a component
// whose FIRST mount throws is torn down and replaced by a fresh working instance
// on the next render (not reused forever in a permanently-broken state).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ViewManager } from '../client-runtime/views/viewManager.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode } from '../client-runtime/views/ViewNode.js';
import { listRows as __l, loopRange as __r } from '../client-runtime/views/listBlock.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });
const comp = (Class, attrs = {}, children = []) => new ViewNode(Class, attrs, children);
// setState re-renders schedule through requestAnimationFrame (jsdom fires that on a
// ~16ms timer), and a fresh child mount then resolves data() across microtasks —
// so flush past several rAF ticks + microtask drains.
const flush = async () => {
	for (let i = 0; i < 3; i++) {
		await new Promise((r) => setTimeout(r, 20));
		await Promise.resolve();
	}
};

function mount(tree) {
	const container = document.createElement('div');
	document.body.appendChild(container);
	const vm = new ViewManager(container);
	vm.render(tree);
	return { vm, container };
}

// Each row's text encodes its key value AND type, so a collision (one node reused
// for two logical rows) is visible as a wrong/duplicated label.
const stamp = (k) => `${String(k)}@${typeof k}`;
const list = (keys) => h('ul', {}, keys.map((k) => h('li', { key: k }, [text(stamp(k))])));

afterEach(() => {
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

describe('keyed identity — type-preserving (tag, key) pairs', () => {
	it('sibling keys 1 (number) and "1" (string) stay distinct — no collision, no false warning', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { vm, container } = mount(list([1, '1']));
		const [liNum, liStr] = [...container.querySelectorAll('li')];
		expect(liNum.textContent).toBe('1@number');
		expect(liStr.textContent).toBe('1@string');

		// Reorder: the SAME two nodes move; neither is torn down or aliased.
		vm.render(list(['1', 1]));
		const after = [...container.querySelectorAll('li')];
		expect(after).toHaveLength(2);
		expect(after[0]).toBe(liStr); // "1" now first — same node, moved
		expect(after[1]).toBe(liNum); // 1 now second — same node, moved
		expect(after[0].textContent).toBe('1@string');
		expect(after[1].textContent).toBe('1@number');
		expect(warn).not.toHaveBeenCalled();
	});

	it('NaN (number) and "NaN" (string) keys stay distinct; a NaN key self-matches', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { vm, container } = mount(list([NaN, 'NaN']));
		const [liNum, liStr] = [...container.querySelectorAll('li')];
		expect(liNum.textContent).toBe('NaN@number');
		expect(liStr.textContent).toBe('NaN@string');

		// Re-render identical: NaN matches NaN (SameValueZero) — same nodes reused,
		// no remount, no duplicate warning despite two "NaN"-stringifying keys.
		vm.render(list([NaN, 'NaN']));
		const after = [...container.querySelectorAll('li')];
		expect(after[0]).toBe(liNum);
		expect(after[1]).toBe(liStr);
		expect(warn).not.toHaveBeenCalled();
	});

	it('true (boolean) and "true" (string) keys stay distinct', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { vm, container } = mount(list([true, 'true']));
		const [liBool, liStr] = [...container.querySelectorAll('li')];
		vm.render(list([true, 'true']));
		const after = [...container.querySelectorAll('li')];
		expect(after[0]).toBe(liBool);
		expect(after[1]).toBe(liStr);
		expect(after[0].textContent).toBe('true@boolean');
		expect(after[1].textContent).toBe('true@string');
		expect(warn).not.toHaveBeenCalled();
	});

	it('component vnodes of identical source but different classes share a key without a false warning', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		// Two classes with byte-identical source but distinct identity — old
		// `String(tag)` concatenation made them collide; identity-keyed maps do not.
		const makeComp = () =>
			class extends PuzzleView {
				render() {
					return h('span', { class: 'c' }, [text('x')]);
				}
			};
		const A = makeComp();
		const B = makeComp();
		const tree = () => h('ul', {}, [comp(A, { key: 'k' }), comp(B, { key: 'k' })]);
		const { vm } = mount(tree());
		await flush();
		vm.render(tree()); // keyed patch pass — where the collision warning would fire
		await flush();
		expect(warn).not.toHaveBeenCalled();
	});

	it('siblings sharing a key under different tags keep their own nodes when they swap', () => {
		const tree = (tags) => h('ul', {}, tags.map((tag) => h(tag, { key: 'k' }, [text(tag)])));
		const { vm, container } = mount(tree(['li', 'p']));
		const [li, p] = container.querySelector('ul').children;
		vm.render(tree(['p', 'li']));
		const after = container.querySelector('ul').children;
		expect(after[0]).toBe(p);
		expect(after[1]).toBe(li);
	});

	it('a re-render with every keyed row in place builds no key map', () => {
		// A row key reaching Map#set can only be keyIndex's set(key, index): the dev
		// duplicate-key check keeps keys in a Set. The unkeyed head must not put the
		// rows out of step.
		const keys = ['k1', 'k2', 'k3'];
		const row = (k) => h('li', { key: k }, [text(k)]);
		const tree = () => h('ul', {}, [h('li', {}, [text('head')]), ...keys.map(row)]);
		const { vm } = mount(tree());
		const set = vi.spyOn(Map.prototype, 'set');
		vm.render(tree());
		expect(set.mock.calls.filter(([k]) => keys.includes(k))).toEqual([]);
	});

	it('a genuine duplicate (same tag AND same key) still warns', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { vm } = mount(list(['dup', 'dup']));
		vm.render(list(['dup', 'dup'])); // keyed patch pass detects the real duplicate
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0][0]).toContain('duplicate key');
	});
});

describe('keyed moves — only rows off the longest in-order run move', () => {
	const keys = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
	/** Render `next` over `keys` and list the rows already in the list it re-inserts. */
	function moves(next) {
		const { vm, container } = mount(list(keys));
		const ul = container.querySelector('ul');
		const insert = ul.insertBefore;
		const moved = [];
		ul.insertBefore = function (node, ref) {
			if (node.parentNode === this) moved.push(node.textContent);
			return insert.call(this, node, ref);
		};
		vm.render(list(next));
		expect([...ul.children].map((li) => li.textContent)).toEqual(next.map(stamp));
		return moved;
	}

	it('an adjacent swap re-inserts the row that moves down', () => {
		expect(moves([0, 1, 2, 4, 3, 5, 6, 7, 8, 9])).toEqual([stamp(3)]);
	});

	it('a swap of two distant rows moves those two, not the rows between them', () => {
		expect(moves([0, 8, 2, 3, 4, 5, 6, 7, 1, 9])).toHaveLength(2);
	});

	it('lifting a row to the top moves that one row', () => {
		expect(moves([5, 0, 1, 2, 3, 4, 6, 7, 8, 9])).toHaveLength(1);
	});

	it('removals and inserts that keep the order move nothing', () => {
		expect(moves([0, 2, 10, 3, 4, 5, 6, 7, 9, 11])).toHaveLength(0);
	});
});

// Two `{#for}` loops side by side spread their rows into one children list, and
// keyed children of one element share one key space, so two new rows can pair
// with the same old child. Each old child is claimed once: the first claim keeps
// the element and a repeat mounts fresh. The trees transcribe pzlc output.
describe('two {#for} loops in one element — each old child is claimed once', () => {
	/** Every child of `parent` is the same element as before, index by index. */
	const expectSame = (parent, before) => {
		expect(parent.children).toHaveLength(before.length);
		before.forEach((el, i) => expect(parent.children[i]).toBe(el));
	};

	// <p>{#for 1...on}<span class="on">★</span>{/for}{#for 1...(5 - on)}<span class="off">☆</span>{/for}</p>,
	// and with `<b>|</b>` between the loops when `bar` is '|'
	const stars = (on, bar) =>
		h('p', {}, [
			...__r(1, on).map((__i) => h('span', { key: __i, class: 'on' }, [text('★')])),
			...(bar ? [h('b', {}, [text(bar)])] : []),
			...__r(1, 5 - on).map((__i) => h('span', { key: __i, class: 'off' }, [text('☆')])),
		]);

	/** Mount at 3, re-render unchanged, then walk the rating, checking every step. */
	function rate(bar) {
		vi.spyOn(console, 'warn').mockImplementation(() => {}); // the dev duplicate-key warning
		const { vm, container } = mount(stars(3, bar));
		const p = container.querySelector('p');
		const shows = (on) => '★'.repeat(on) + bar + '☆'.repeat(5 - on);
		expect(p.textContent).toBe(shows(3));

		const before = [...p.children];
		vm.render(stars(3, bar));
		expectSame(p, before);

		for (const on of [4, 2, 5, 0, 3, 1, 4]) {
			vm.render(stars(on, bar));
			expect(p.textContent, `on = ${on}`).toBe(shows(on));
			const classes = [...p.querySelectorAll('span')].map((s) => s.className);
			expect(classes, `on = ${on}`).toEqual([...Array(on).fill('on'), ...Array(5 - on).fill('off')]);
		}
	}

	it('a star rating: two range loops of <span>', () => rate(''));

	it('a star rating with an unkeyed sibling between the loops', () => rate('|'));

	it('[span:1] → [span:1, span:1] keeps the first element and mounts the second', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { vm, container } = mount(h('p', {}, [h('span', { key: 1 }, [text('a')])]));
		const p = container.querySelector('p');
		const [first] = p.children;
		vm.render(h('p', {}, [h('span', { key: 1 }, [text('a')]), h('span', { key: 1 }, [text('b')])]));
		expect(p.textContent).toBe('ab');
		expect(p.children[0]).toBe(first);
	});

	it('two record loops whose ids overlap, rows reused by listRows', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		class Admin extends PuzzleModel {
			static schema = { id: Puzzle.number().primary(), name: Puzzle.string() };
		}
		class User extends PuzzleModel {
			static schema = { id: Puzzle.number().primary(), name: Puzzle.string() };
		}
		const store = new Store({ admin: Admin, user: User });
		const record = (type) => (id) => store.findOne(type, id) ?? store.createRecord(type, { id, name: `${type}${id}` });

		// <ul>
		//   {#for a in admins}<li class="admin">{ a.name }</li>{/for}
		//   {#for u in users}<li class="user">{ u.name }</li>{/for}
		// </ul>
		// `view` stands in for the compiled view's `this`, which holds the row blocks.
		const view = {};
		const META = { key: ViewNode.keyOf };
		const name = (s, v) => (v[0] = s.item.name);
		const people = (admins, users) =>
			h('ul', {}, [
				...__l(view, view, 0, admins, (s) => h('li', { key: s.k, class: 'admin' }, [text(s.item.name)]), META, name),
				...__l(view, view, 1, users, (s) => h('li', { key: s.k, class: 'user' }, [text(s.item.name)]), META, name),
			]);

		// [admin ids, user ids] per render; the second render changes nothing.
		const STEPS = [
			[[1, 2, 3], [2, 3, 4]],
			[[1, 2, 3], [2, 3, 4]],
			[[1, 3], [1, 2, 3, 4]],
			[[], [3, 2, 1]],
			[[2, 3, 4], [4]],
			[[3, 2], [2, 3]],
			[[1, 2, 3], []],
		];
		const { vm, container } = mount(people([], []));
		const ul = container.querySelector('ul');
		let before;
		for (const [step, [a, u]] of STEPS.entries()) {
			const admins = a.map(record('admin'));
			const users = u.map(record('user'));
			vm.render(people(admins, users));
			if (step === 1) expectSame(ul, before);
			const names = [...ul.children].map((li) => li.textContent);
			expect(names, `step ${step}`).toEqual([...admins, ...users].map((r) => r.name));
			before = [...ul.children];
		}
	});
});

describe('first-mount failure recovery', () => {
	it('a child whose first mount throws is replaced by a fresh working instance next render', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		let shouldThrow = true;
		const mountedInstances = [];

		class Child extends PuzzleView {
			data() {
				if (shouldThrow) throw new Error('boom');
				return { ok: true };
			}
			mounted() {
				mountedInstances.push(this);
			}
			render() {
				return h('span', { class: 'child' }, [text(this.getData()?.ok ? 'ok' : 'no')]);
			}
		}

		class Host extends PuzzleView {
			render() {
				return h('div', { id: 'host' }, [comp(Child, { n: this.getData()?.n ?? 0 })]);
			}
		}

		const el = document.createElement('div');
		document.body.appendChild(el);
		const host = await new Host().mount(el);
		await flush(); // let the rejected child-mount microtask settle

		// First mount threw: error logged, no child content rendered, mounted() never fired.
		expect(err).toHaveBeenCalledWith(
			'[puzzle] component mount failed — the component was destroyed and will remount on the next patch:',
			expect.any(Error)
		);
		expect(el.querySelector('.child')).toBe(null);
		expect(mountedInstances).toHaveLength(0);

		// data() will now succeed; force the host to re-render this position.
		shouldThrow = false;
		host.setState({ n: 1 });
		await flush();

		const child = el.querySelector('.child');
		expect(child).not.toBe(null);
		expect(child.textContent).toBe('ok');
		expect(mountedInstances).toHaveLength(1); // a FRESH instance mounted and fired mounted()

		// And the fresh instance is live — a local re-render works.
		mountedInstances[0].setState({});
		await flush();
		expect(el.querySelector('.child').textContent).toBe('ok');
	});

	it('a nested component whose mounted() throws leaves a placeholder and remounts fresh on the next parent patch', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		let shouldThrow = true;
		const instances = [];

		class Child extends PuzzleView {
			constructor(ctx) {
				super(ctx);
				instances.push(this);
			}
			mounted() {
				if (shouldThrow) throw new Error('mounted boom');
			}
			render() {
				return h('span', { class: 'child' }, [text('ok')]);
			}
		}

		class Host extends PuzzleView {
			render() {
				return h('div', { id: 'host' }, [comp(Child, { n: this.getData()?.n ?? 0 })]);
			}
		}

		const el = document.createElement('div');
		document.body.appendChild(el);
		const host = await new Host().mount(el);
		await flush();

		expect(err).toHaveBeenCalledWith(
			'[puzzle] component mount failed — the component was destroyed and will remount on the next patch:',
			expect.any(Error)
		);
		const placeholder = el.querySelector('#host').childNodes[0];
		expect(placeholder.nodeType).toBe(8 /* COMMENT_NODE */);
		expect(placeholder.nodeValue).toBe('puzzle');
		expect(instances).toHaveLength(1);
		expect(instances[0].isDestroyed).toBe(true);

		shouldThrow = false;
		host.setState({ n: 1 });
		await flush();

		expect(instances).toHaveLength(2);
		expect(instances[1]).not.toBe(instances[0]);
		expect(instances[1].isDestroyed).toBe(false);
		expect(el.querySelector('.child').textContent).toBe('ok');
		expect(el.innerHTML).not.toContain('<!--puzzle-->');
	});

	it('a failed-mount child that is removed before recovery leaves no stray placeholder', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		class Child extends PuzzleView {
			data() {
				throw new Error('boom');
			}
			render() {
				return h('span', { class: 'child' }, []);
			}
		}
		class Host extends PuzzleView {
			render() {
				const show = this.getData()?.show ?? true;
				return h('div', { id: 'host' }, show ? [comp(Child, {})] : []);
			}
		}
		const el = document.createElement('div');
		document.body.appendChild(el);
		const host = await new Host().mount(el);
		await flush();
		expect(err).toHaveBeenCalled();

		host.setState({ show: false }); // unmount the failed child
		await flush();
		// No leftover comment placeholder or element under #host.
		expect(el.querySelector('#host').childNodes).toHaveLength(0);
	});
});
