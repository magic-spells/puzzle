// @vitest-environment jsdom
//
// Implicit two-way form binding — the RUNTIME half (D147).
//
// The compiler synthesizes `'@input:bind': this.__bind(target, key, spec)` on
// qualifying form controls; this suite pins what that call must do. The views
// under test are the Go compiler's ACTUAL output
// (tests/fixtures/binding/*.compiled.js, produced by `npm run build:binding`
// from the .pzl sources beside them), so a green run proves the emitted shape
// and the runtime dispatch agree.
//
// Three write arms, chosen at write time from the target: null → local state
// (setState + refresh), a duck-typed record (update + string _type) →
// PuzzleModel.update(), anything else → direct property mutation + refresh.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mountView, measureRenders, settled, type } from '../client-runtime/testing/index.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { setErrorHandler } from '../client-runtime/errors.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode, SLOT_TAG } from '../client-runtime/views/ViewNode.js';
import LocalForm from './fixtures/binding/LocalForm.compiled.js';
import RecordForm from './fixtures/binding/RecordForm.compiled.js';
import PlainForm from './fixtures/binding/PlainForm.compiled.js';
import TodoTitles from './fixtures/binding/TodoTitles.compiled.js';
import ClobberForm from './fixtures/binding/ClobberForm.compiled.js';
import PrimitiveForm from './fixtures/binding/PrimitiveForm.compiled.js';

class Todo extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		text: Puzzle.string().required(),
		completed: Puzzle.boolean().default(false),
		rank: Puzzle.number().default(0),
	};
}

const makeStorage = () => {
	const cells = new Map();
	return {
		getItem: vi.fn((key) => (cells.has(key) ? cells.get(key) : null)),
		setItem: vi.fn((key, value) => cells.set(key, value)),
		removeItem: vi.fn((key) => cells.delete(key)),
	};
};

const todoStore = (options = {}) => {
	const store = new Store({ todo: Todo }, options);
	store.createRecord('todo', { id: '1', text: 'wash', rank: 1 });
	store.createRecord('todo', { id: '2', text: 'fold', rank: 2 });
	return store;
};

// A bubbling event on the bound element. InputEvent carries `isComposing`, which
// the IME guard reads; a plain Event leaves it undefined (falsy), same as a
// programmatic dispatch in a real browser.
const fire = (el, name, init = {}) =>
	el.dispatchEvent(new InputEvent(name, { bubbles: true, ...init }));

const handles = [];
const mount = async (View, options) => {
	const handle = await mountView(View, options);
	handles.push(handle);
	return handle;
};

afterEach(() => {
	handles.splice(0).forEach((handle) => handle.destroy());
	vi.restoreAllMocks();
});

describe('implicit binding — local-state arm', () => {
	it('writes the bound field and re-runs data() so derived values stay live', async () => {
		const view = await mount(LocalForm);
		const input = view.find('input.draft');
		// every word contains '' — the derived count starts at 4
		expect(view.find('p.matches').textContent).toBe('4');

		input.value = 'al';
		fire(input, 'input');
		await settled();

		expect(view.instance.getData().draft).toBe('al');
		// data() re-ran: only 'alpha' contains 'al'. A bare setState would have left
		// this at 4 — the search-box case the refresh() exists for.
		expect(view.find('p.matches').textContent).toBe('1');
	});

	it('costs exactly one render per keystroke', async () => {
		const view = await mount(LocalForm);
		const input = view.find('input.draft');

		const report = await measureRenders(async () => {
			input.value = 'be';
			fire(input, 'input');
			await settled();
		});

		// setState arms a frame, the synchronous refresh() renders and disarms it.
		expect(report.renders).toBe(1);
		expect(view.instance.getData().draft).toBe('be');
	});

	it('renders a change-committed write before a submit in the same task', async () => {
		// <form @submit={ save(event) }><input type="number" value={ qty } />
		// <button type="submit" disabled={ !valid } /></form>, total and valid from data()
		const seen = [];
		class Order extends PuzzleView {
			created() {
				this.setState({ qty: 0 });
			}
			data() {
				const { qty } = this.getState();
				return { total: qty * 10, valid: qty > 0 };
			}
			render() {
				const d = this.getData();
				return new ViewNode('form', { '@submit': () => seen.push(this.getData().total) }, [
					new ViewNode('input', { type: 'number', value: d.qty, '@change:bind': this.__bind(null, 'qty', 'vn') }),
					new ViewNode('button', { type: 'submit', disabled: !d.valid }),
				]);
			}
		}
		const view = await mount(Order);
		const input = view.find('input');
		input.value = '5';
		// Enter in the field, as Chromium and WebKit run it: `change` commits the
		// edit, then implicit submission checks the default button and fires
		// `submit`, all in one task with no frame between them.
		input.dispatchEvent(new Event('change', { bubbles: true }));
		const enabled = !view.find('button').disabled;
		if (enabled) view.element.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

		expect(enabled).toBe(true);
		expect(seen).toEqual([50]);
	});

	it('writes nothing back to the element on the echo render — caret preserved', async () => {
		// Mirrors the value-setter spy in tests/vdom.test.js: the bound value the
		// patch sees already equals the live DOM property, so patchAttrs must skip
		// the write. A write here would reset the caret to the end on every keystroke.
		const view = await mount(LocalForm);
		const input = view.find('input.draft');
		const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
		let writes = 0;
		Object.defineProperty(input, 'value', {
			configurable: true,
			get: desc.get,
			set(v) {
				writes++;
				desc.set.call(this, v);
			},
		});

		input.value = 'ab'; // the user's typing
		writes = 0; // count only what the framework does from here
		fire(input, 'input');
		await settled();

		expect(view.instance.getData().draft).toBe('ab');
		expect(writes).toBe(0);
		expect(input.value).toBe('ab');
	});

	it('ignores an input event fired mid-IME-composition', async () => {
		const view = await mount(LocalForm);
		const input = view.find('input.draft');

		input.value = 'にほ';
		fire(input, 'input', { isComposing: true });
		await settled();
		expect(view.instance.getData().draft).toBe('');

		// the final input after compositionend carries isComposing:false — it lands
		fire(input, 'input', { isComposing: false });
		await settled();
		expect(view.instance.getData().draft).toBe('にほ');
	});

	it('funnels a sync data() failure after the write with phase "bind"', async () => {
		const view = await mount(LocalForm);
		const failure = new Error('local bind refresh failed');
		const onError = vi.fn();
		setErrorHandler(view.ctx, onError);
		view.instance.data = () => {
			throw failure;
		};

		const input = view.find('input.draft');
		input.value = 'typed';
		fire(input, 'input');
		await settled();

		expect(onError).toHaveBeenCalledOnce();
		expect(onError).toHaveBeenCalledWith(
			failure,
			expect.objectContaining({ phase: 'bind', view: view.instance })
		);
		setErrorHandler(view.ctx, null);
	});
});

describe('implicit binding — coercion matrix', () => {
	it('binds a text input as a string on input', async () => {
		const view = await mount(LocalForm);
		const input = view.find('input.draft');
		input.value = 'hello';
		fire(input, 'input');
		await settled();
		expect(view.instance.getData().draft).toBe('hello');
	});

	it('binds a textarea as a string on input', async () => {
		const view = await mount(LocalForm);
		const area = view.find('textarea.notes');
		area.value = 'a note';
		fire(area, 'input');
		await settled();
		expect(view.instance.getData().notes).toBe('a note');
	});

	it('binds a single select as a string on change', async () => {
		const view = await mount(LocalForm);
		const select = view.find('select.sort');
		select.value = 'done';
		fire(select, 'change');
		await settled();
		expect(view.instance.getData().sort).toBe('done');
	});

	it('binds a checkbox as a boolean on change', async () => {
		const view = await mount(LocalForm);
		const box = view.find('input.agree');
		box.checked = true;
		fire(box, 'change');
		await settled();
		expect(view.instance.getData().agree).toBe(true);

		box.checked = false;
		fire(box, 'change');
		await settled();
		expect(view.instance.getData().agree).toBe(false);
	});

	it('binds a number input as a number on change, and an emptied one as null', async () => {
		const view = await mount(LocalForm);
		const age = view.find('input.age');

		age.value = '42';
		fire(age, 'change');
		await settled();
		expect(view.instance.getData().age).toBe(42);

		age.value = '';
		fire(age, 'change');
		await settled();
		// Number('') is 0, which would rewrite a just-cleared field to "0" and jump
		// the caret. null renders as '' (displayValue), so the field stays cleared.
		expect(view.instance.getData().age).toBe(null);
		expect(age.value).toBe('');
	});

	it('binds a range input as a number on input', async () => {
		const view = await mount(LocalForm);
		const range = view.find('input.volume');
		range.value = '7';
		fire(range, 'input');
		await settled();
		expect(view.instance.getData().volume).toBe(7);
	});

	it('skips the write entirely when a numeric coercion yields NaN', async () => {
		// jsdom (like every browser) sanitizes an unparseable number-input value to
		// '' before it is readable, so this row is unreachable through a real
		// dispatch. Drive the memoized handler directly with a constructed event —
		// it is the same function identity the render installed.
		const view = await mount(LocalForm);
		const age = view.find('input.age');
		age.value = '42';
		fire(age, 'change');
		await settled();
		expect(view.instance.getData().age).toBe(42);

		const handler = view.instance.__bind(null, 'age', 'vn');
		const report = await measureRenders(async () => {
			handler({ target: { value: '-' } });
			await settled();
		});

		expect(view.instance.getData().age).toBe(42); // untouched, never NaN
		expect(report.renders).toBe(0); // no write at all, so no render
	});
});

describe('implicit binding — handler memoization', () => {
	it('returns one stable handler per (target, key, spec) across renders', async () => {
		const view = await mount(LocalForm);
		const first = view.instance.__bind(null, 'draft', 'v');

		view.instance.refresh();
		await settled();

		expect(view.instance.__bind(null, 'draft', 'v')).toBe(first);
		// key and spec both participate in the memo key
		expect(view.instance.__bind(null, 'notes', 'v')).not.toBe(first);
		expect(view.instance.__bind(null, 'draft', 'vn')).not.toBe(first);
	});

	it('memoizes member handlers per target object, and a replaced record gets a new one', async () => {
		const store = todoStore();
		const view = await mount(RecordForm, { store });
		const first = store.findOne('todo', '1');
		const second = store.findOne('todo', '2');

		const handler = view.instance.__bind(first, 'text', 'v');
		expect(view.instance.__bind(first, 'text', 'v')).toBe(handler);
		expect(view.instance.__bind(first, 'rank', 'vn')).not.toBe(handler);
		// a DIFFERENT record object is a different memo bucket
		expect(view.instance.__bind(second, 'text', 'v')).not.toBe(handler);
	});
});

describe('implicit binding — a primitive bind root', () => {
	// `value={ title.length }` over a string title: a legal one-way display
	// binding whose shape the compiler cannot distinguish from a writable member
	// path, so the runtime has to degrade rather than throw.
	it('renders instead of throwing, and typing writes nothing', async () => {
		// mount() renders, and render CALLS __bind — a throw here fails the mount.
		const view = await mount(PrimitiveForm);
		expect(view.find('input.len').value).toBe('4');

		const input = view.find('input.len');
		input.value = '9';
		fire(input, 'input');
		fire(input, 'change');
		await settled();

		expect(view.instance.getData().title).toBe('wash');
		expect(view.find('p.title').textContent).toBe('wash');
		// still a live DISPLAY binding: the next render re-asserts the derived value
		view.instance.refresh();
		await settled();
		expect(view.find('input.len').value).toBe('4');
	});

	it('hands back one identity-stable inert handler for every primitive root', async () => {
		const view = await mount(PrimitiveForm);
		const first = view.instance.__bind('wash', 'length', 'vn');

		view.instance.refresh();
		await settled();

		// stable across renders, so the differ never churns the listener...
		expect(view.instance.__bind('wash', 'length', 'vn')).toBe(first);
		// ...and shared across roots, keys and specs, since it writes nothing
		expect(view.instance.__bind('other', 'length', 'vn')).toBe(first);
		expect(view.instance.__bind(7, 'toFixed', 'v')).toBe(first);
		expect(view.instance.__bind(true, 'valueOf', 'c')).toBe(first);
		// and it is genuinely inert
		expect(first({ target: { value: 'x' } })).toBeUndefined();
	});
});

describe('implicit binding — record arm', () => {
	it('writes through update(), re-renders a subscribed sibling, and persists', async () => {
		const storage = makeStorage();
		const store = todoStore({ storage });
		const view = await mount(RecordForm, { store });
		const sibling = await mount(TodoTitles, { store });
		expect(sibling.find('.titles').textContent).toBe('wash|fold');

		const record = store.findOne('todo', '1');
		const update = vi.spyOn(record, 'update');
		const input = view.findAll('input.text')[0];

		input.value = 'wash up';
		fire(input, 'input');
		await settled();

		// the write goes through the model's validated mutation path, not a raw set
		expect(update).toHaveBeenCalledTimes(1);
		expect(update).toHaveBeenCalledWith({ text: 'wash up' });
		expect(record.text).toBe('wash up');
		// the sibling's data() query auto-subscribed, so the store flush re-rendered it
		expect(sibling.find('.titles').textContent).toBe('wash up|fold');
		// and the batched persistence write observed the change
		expect(storage.setItem).toHaveBeenCalled();
		expect(storage.setItem.mock.calls.at(-1)[1]).toContain('wash up');
	});

	it('coerces record binds the same way as local ones', async () => {
		const store = todoStore();
		const view = await mount(RecordForm, { store });
		const record = store.findOne('todo', '1');

		const box = view.findAll('input.done')[0];
		box.checked = true;
		fire(box, 'change');
		await settled();
		expect(record.completed).toBe(true);

		const rank = view.findAll('input.rank')[0];
		rank.value = '9';
		fire(rank, 'change');
		await settled();
		expect(record.rank).toBe(9);
	});

	it('routes a validation throw to onError with phase "bind" and leaves state and DOM alone', async () => {
		const store = todoStore();
		const view = await mount(RecordForm, { store });
		const onError = vi.fn();
		setErrorHandler(view.ctx, onError);

		const record = store.findOne('todo', '1');
		const input = view.findAll('input.text')[0];
		input.value = ''; // `text` is required() — update() throws before mutating
		fire(input, 'input');
		await settled();

		expect(onError).toHaveBeenCalledTimes(1);
		const [error, info] = onError.mock.calls[0];
		expect(error.name).toBe('PuzzleValidationError');
		expect(info.phase).toBe('bind');
		expect(info.view).toBe(view.instance);
		// the record never moved, and nothing re-rendered — the typed text survives
		expect(record.text).toBe('wash');
		expect(input.value).toBe('');

		setErrorHandler(view.ctx, null);
	});

	it('logs the rejected write when the app declares no onError hook', async () => {
		const store = todoStore();
		const view = await mount(RecordForm, { store });
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

		const input = view.findAll('input.text')[0];
		input.value = '';
		fire(input, 'input');
		await settled();

		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0][0]).toContain('[puzzle]');
		expect(store.findOne('todo', '1').text).toBe('wash');
	});
});

describe('implicit binding — plain-object arm', () => {
	it('mutates the object and re-renders its owner', async () => {
		const view = await mount(PlainForm);
		const hue = view.find('input.hue');

		const report = await measureRenders(async () => {
			hue.value = 'blue';
			fire(hue, 'input');
			await settled();
		});

		expect(view.instance.profile.hue).toBe('blue');
		expect(report.renders).toBe(1);
		expect(view.find('input.hue').value).toBe('blue');
	});

	it('applies the numeric coercion on a plain-object member too', async () => {
		const view = await mount(PlainForm);
		const size = view.find('input.size');
		size.value = '9';
		fire(size, 'change');
		await settled();
		expect(view.instance.profile.size).toBe(9);
	});

	it('takes the plain arm for an object with update() but no string _type', async () => {
		// Record detection is duck-typed on BOTH members together, so a plain object
		// that merely owns an update() method is mutated directly.
		const view = await mount(PlainForm);
		const update = vi.fn();
		view.instance.ducky.update = update;

		const input = view.find('input.ducky');
		input.value = 'moo';
		fire(input, 'input');
		await settled();

		expect(update).not.toHaveBeenCalled();
		expect(view.instance.ducky.label).toBe('moo');

		// adding the second half of the duck-type flips it to the record arm
		view.instance.ducky._type = 'todo';
		input.value = 'quack again';
		fire(input, 'input');
		await settled();

		expect(update).toHaveBeenCalledWith({ label: 'quack again' });
		expect(view.instance.ducky.label).toBe('moo'); // the stub update() writes nothing
	});

	it('funnels an async data() failure after the write with phase "bind"', async () => {
		const view = await mount(PlainForm);
		const failure = new Error('plain bind refresh failed');
		const onError = vi.fn();
		setErrorHandler(view.ctx, onError);
		view.instance.data = async () => {
			throw failure;
		};

		const input = view.find('input.hue');
		input.value = 'blue';
		fire(input, 'input');
		await settled();

		expect(onError).toHaveBeenCalledOnce();
		expect(onError).toHaveBeenCalledWith(
			failure,
			expect.objectContaining({ phase: 'bind', view: view.instance })
		);
		setErrorHandler(view.ctx, null);
	});
});

describe('implicit binding — a change fired inside a patch', () => {
	// {#if editing}<input type="number" value={ qty } />{:else}<button/>{/if}<p>{ total }</p>,
	// bound to local state or to a plain object
	const editor = (plain) =>
		class extends PuzzleView {
			line = { qty: 1 };
			created() {
				this.setState({ editing: true, qty: 1 });
			}
			data() {
				return { total: (plain ? this.line.qty : this.getState().qty) * 10 };
			}
			render() {
				const d = this.getData();
				const input = new ViewNode('input', {
					type: 'number',
					value: plain ? this.line.qty : d.qty,
					'@change:bind': this.__bind(plain ? this.line : null, 'qty', 'vn'),
				});
				return new ViewNode('div', {}, [
					d.editing ? input : new ViewNode('button', {}),
					new ViewNode('p', {}, [new ViewNode('text', { value: String(d.total) })]),
				]);
			}
		};

	// Types 7 into `field` without committing it, and makes remove() act like
	// Chromium's, which jsdom never imitates: removing a subtree that holds the
	// focused, edited control fires `change` on it once, first, and throws
	// NotFoundError if a listener already took the node out.
	const typeUncommitted = (field) => {
		field.value = '7';
		const remove = Element.prototype.remove;
		vi.spyOn(Element.prototype, 'remove').mockImplementation(function () {
			const parent = this.parentNode;
			if (field && this.contains(field)) {
				const edited = field;
				field = null;
				edited.dispatchEvent(new Event('change', { bubbles: true }));
				if (this.parentNode !== parent) throw new DOMException('no longer a child', 'NotFoundError');
			}
			remove.call(this);
		});
	};

	it.each([false, true])('a render removing the edited field keeps the view and the write (plain=%s)', async (plain) => {
		const view = await mount(editor(plain));
		typeUncommitted(view.find('input'));
		view.instance.setState({ editing: false });
		await settled();

		expect(view.instance.isDestroyed).toBe(false);
		expect(view.find('button')).not.toBeNull();
		expect(view.find('p').textContent).toBe('70');
	});

	it('a wrapper hiding its slot keeps itself and the write of the field the parent owns', async () => {
		// <Wrap><input type="number" value={ qty } /></Wrap><p>{ total }</p>, where Wrap
		// renders {#if open}<div><Children/></div>{:else}<em/>{/if}
		let wrap;
		class Wrap extends PuzzleView {
			created() {
				wrap ??= this;
				this.setState({ open: true });
			}
			render() {
				const slot = new ViewNode('div', {}, [new ViewNode(SLOT_TAG)]);
				return new ViewNode('section', {}, [this.getData().open ? slot : new ViewNode('em', {})]);
			}
		}
		class Page extends PuzzleView {
			created() {
				this.setState({ qty: 1 });
			}
			data() {
				return { total: this.getState().qty * 10 };
			}
			render() {
				const d = this.getData();
				const input = new ViewNode('input', { type: 'number', value: d.qty, '@change:bind': this.__bind(null, 'qty', 'vn') });
				return new ViewNode('div', {}, [
					new ViewNode(Wrap, {}, [input]),
					new ViewNode('p', {}, [new ViewNode('text', { value: String(d.total) })]),
				]);
			}
		}
		const view = await mount(Page);
		typeUncommitted(view.find('input'));
		wrap.setState({ open: false });
		await settled();

		expect(wrap.isDestroyed).toBe(false);
		expect(view.find('em')).not.toBeNull();
		expect(view.find('p').textContent).toBe('70');
	});
});

describe('implicit binding — rebuilt member-target diagnostic', () => {
	class RebuiltForm extends PuzzleView {
		data() {
			return { form: { name: '' } };
		}

		render() {
			const form = this.getData().form;
			return new ViewNode('puzzle-view', { class: 'rebuilt-form' }, [
				new ViewNode(
					'input',
					{
						class: 'name',
						value: form.name,
						'@input:bind': this.__bind(form, 'name', 'v'),
					},
					[]
				),
			]);
		}
	}

	const rebuiltWarnings = (spy) =>
		spy.mock.calls.filter((call) => String(call[0]).includes('object behind a bound path'));

	it('warns once, naming the key, when a fresh data() object loses the write', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const view = await mount(RebuiltForm);
		const input = view.find('input.name');

		input.value = 'Ada';
		fire(input, 'input');
		await settled();

		// data() returned a new object with the old value, so the controlled render
		// visibly erased the write; the diagnostic must describe that exact failure.
		expect(input.value).toBe('');
		const warnings = rebuiltWarnings(warn);
		expect(warnings).toHaveLength(1);
		expect(warnings[0][0]).toContain("'name'");
		expect(warnings[0][0]).toContain('return a stable object (this.memo(...))');

		input.value = 'Grace';
		fire(input, 'input');
		await settled();
		expect(rebuiltWarnings(warn)).toHaveLength(1);
	});

	it('does not allocate a pending diagnostic or warn in production', async () => {
		globalThis.__PUZZLE_DEV__ = false;
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const view = await mount(RebuiltForm);
			const input = view.find('input.name');
			input.value = 'Ada';
			fire(input, 'input');
			await settled();
			expect(rebuiltWarnings(warn)).toHaveLength(0);

			// Turning the unbundled test probe back on cannot discover stale work: the
			// production-gated write recorded nothing for a later render to inspect.
			delete globalThis.__PUZZLE_DEV__;
			view.instance.refresh();
			await settled();
			expect(rebuiltWarnings(warn)).toHaveLength(0);
		} finally {
			delete globalThis.__PUZZLE_DEV__;
		}
	});
});

describe('implicit binding — the layer-clobber diagnostic', () => {
	// Hazard #4: a bare bind writes the STATE layer, but #recompose composes
	// { ...local, ...model } with the model LAST — so a key data() also derives
	// from a record is silently reverted on the next commit. Dev-only.
	const clobberWarnings = (spy) =>
		spy.mock.calls.filter((call) => String(call[0]).includes('reverted the bound key'));

	it('warns once, naming the key, when a data() commit reverts a bound local write', async () => {
		const store = todoStore();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const view = await mount(ClobberForm, { store });

		const title = view.find('input.title');
		title.value = 'wash up';
		fire(title, 'input');
		await settled();

		// the hazard itself: data() re-derived `title` from the record and the
		// composition put the model's value back over the typed one
		expect(view.instance.getData().title).toBe('wash');
		const warnings = clobberWarnings(warn);
		expect(warnings).toHaveLength(1);
		expect(warnings[0][0]).toContain('[puzzle]');
		expect(warnings[0][0]).toContain("'title'");
		// and it teaches the fix rather than just reporting
		expect(warnings[0][0]).toContain('bind the source path');

		// the next keystroke arms and reverts all over again — once per KEY per view,
		// not once per clobbered commit, or every character would print a line
		title.value = 'wash up again';
		fire(title, 'input');
		await settled();
		expect(clobberWarnings(warn)).toHaveLength(1);

		// and an unrelated store-driven commit recomposes the same way
		store.findOne('todo', '1').update({ rank: 9 });
		await settled();
		expect(clobberWarnings(warn)).toHaveLength(1);
	});

	it('never warns for the echo idiom, where data() returns its own bound local back', async () => {
		// `note` IS present in the derived layer — a naive `key in model` check would
		// false-positive here. The composed value equals what the bind wrote, so
		// nothing was reverted and nothing is reported.
		const store = todoStore();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const view = await mount(ClobberForm, { store });

		const note = view.find('input.note');
		note.value = 'hello';
		fire(note, 'input');
		await settled();

		expect(view.instance.getData().note).toBe('hello');
		expect(clobberWarnings(warn)).toHaveLength(0);

		// a store-driven commit re-runs data(), which echoes the local write again
		store.findOne('todo', '1').update({ rank: 9 });
		await settled();
		expect(view.instance.getData().note).toBe('hello');
		expect(clobberWarnings(warn)).toHaveLength(0);
	});

	it('records and reports nothing when __PUZZLE_DEV__ is false', async () => {
		// The whole diagnostic gates inline on the build define, so a production
		// bundle DCEs it — no pending map, no compare, no warning.
		globalThis.__PUZZLE_DEV__ = false;
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const store = todoStore();
			const view = await mount(ClobberForm, { store });

			const title = view.find('input.title');
			title.value = 'wash up';
			fire(title, 'input');
			await settled();

			// the clobber still HAPPENS — only the diagnostic is gone
			expect(view.instance.getData().title).toBe('wash');
			expect(clobberWarnings(warn)).toHaveLength(0);

			store.findOne('todo', '1').update({ rank: 9 });
			await settled();
			expect(clobberWarnings(warn)).toHaveLength(0);

			// nothing was RECORDED either: with the probe back on, the next commit
			// finds no pending bind write to compare against and stays silent.
			delete globalThis.__PUZZLE_DEV__;
			store.findOne('todo', '1').update({ rank: 10 });
			await settled();
			expect(clobberWarnings(warn)).toHaveLength(0);
		} finally {
			delete globalThis.__PUZZLE_DEV__;
		}
	});
});

describe('implicit binding — the type() test helper', () => {
	it('types into a bound input and settles the write', async () => {
		const view = await mount(LocalForm);

		await type(view.find('input.draft'), 'hello');

		expect(view.instance.getData().draft).toBe('hello');
		// the same settle the hand-rolled tests above do explicitly
		expect(view.find('p.matches').textContent).toBe('0');
	});

	it('resolves a selector against the handle and drives change-committed controls', async () => {
		const view = await mount(LocalForm);

		await view.type('input.age', '42');
		await view.type('select.sort', 'done');

		// `input` alone would never commit these two — the helper fires `change` too
		expect(view.instance.getData().age).toBe(42);
		expect(view.instance.getData().sort).toBe('done');
	});

	it('reports an unmatched selector the same way click() does', async () => {
		const view = await mount(LocalForm);
		await expect(view.type('input.missing', 'x')).rejects.toThrow(
			/no element matches selector/
		);
	});

	it('steers to click() when asked to type into a checkable control', async () => {
		const view = await mount(LocalForm);
		// Setting .value on a checkbox names its submitted value and moves nothing
		// the bind reads, so this would silently pass while writing nothing.
		await expect(view.type('input.agree', 'true')).rejects.toThrow(/use click\(\)/);
		expect(view.instance.getData().agree).toBe(false);
	});
});
