// @vitest-environment jsdom
//
// A copy that keeps a record's prototype but was not built by its class (what
// lodash `cloneDeep`/`clone` and Ramda `clone` return) is a record outside any
// store (D206): the hidden names read undefined, as they did before D206 kept
// them in private fields. Built here without a dependency, the way those
// helpers build it.
import { afterEach, describe, expect, it } from 'vitest';
import { mountView, settled } from '../client-runtime/testing/index.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode } from '../client-runtime/views/ViewNode.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { RENDER_REV } from '../client-runtime/renderRev.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });
const cloneKeepingPrototype = (record) =>
	Object.assign(Object.create(Object.getPrototypeOf(record)), record);

class Todo extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		text: Puzzle.string(),
	};
}

const handles = [];
afterEach(() => {
	for (const handle of handles.splice(0)) handle.destroy();
	document.body.innerHTML = '';
});

function setup() {
	const store = new Store({ todo: Todo });
	const record = store.createRecord('todo', { id: 't1', text: 'a' });
	store.flush();
	return { store, record, copy: cloneKeepingPrototype(record) };
}

describe('a copy that keeps a record prototype (D206)', () => {
	it('reads the hidden names as undefined and update() edits only the copy', () => {
		const { store, record, copy } = setup();
		expect(copy._store).toBeUndefined();
		expect(copy._type).toBeUndefined();
		expect(copy._synced).toBeUndefined();
		expect(copy._deleted).toBeUndefined();
		expect(copy[RENDER_REV]).toBeUndefined();

		copy.update({ text: 'b' });
		expect(copy.text).toBe('b');
		expect(record.text).toBe('a');
		expect(store.findOne('todo', 't1')).toBe(record);
		copy.destroy();
		expect(store.findOne('todo', 't1')).toBe(record);
	});

	it('mounts as a component prop', async () => {
		const { store, copy } = setup();
		class Item extends PuzzleView {
			render() {
				return h('p', { class: 'item' }, [text(this.props.todo.text)]);
			}
		}
		class Parent extends PuzzleView {
			render() {
				return h('div', {}, [new ViewNode(Item, { todo: copy }, [])]);
			}
		}

		const view = await mountView(Parent, { store });
		handles.push(view);
		expect(view.find('.item').textContent).toBe('a');
	});

	it('takes a bound input write as a plain object', async () => {
		const { store, record, copy } = setup();
		class Edit extends PuzzleView {
			data() {
				return { draft: copy };
			}
			render() {
				const draft = this.getData().draft;
				return h('div', {}, [
					h('input', { type: 'text', value: draft.text, '@input:bind': this.__bind(draft, 'text', 'v') }),
				]);
			}
		}

		const view = await mountView(Edit, { store });
		handles.push(view);
		const input = view.find('input');
		input.value = 'typed';
		view.instance.__bind(copy, 'text', 'v')({ target: input });
		await settled();
		expect(copy.text).toBe('typed');
		expect(record.text).toBe('a');
	});
});
