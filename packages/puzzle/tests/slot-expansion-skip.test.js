// @vitest-environment jsdom
//
// Slot expansion walks a subtree that holds no marker once.
//
// Expansion looks for `<Children>`, `<Slot>` and `<Outlet>` markers in the tree
// a render() returns. The first time it finds none below a vnode it sets
// `noSlot` on that vnode, and every later pass hands the vnode back without
// walking it. A vnode comes back in a later render when it is a reused list row
// or a cached static subtree, so those are walked once in their life.
//
// The flag is on the vnode, never on a class or a template. A vnode with a
// marker below it carries no flag and is expanded on every pass, whoever built
// it: a hand-written render(), a view that only passes its slot content down, a
// subclass that brings its own render().
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode, SLOT_TAG } from '../client-runtime/views/ViewNode.js';
import { expandSlots } from '../client-runtime/views/viewManager.js';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { mountView } from '../client-runtime/testing/index.js';
// Compiler output: `npm run build:list-proof`. A list of store records, no marker.
import Inbox from './fixtures/list-proof/Inbox.compiled.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });
const slot = () => new ViewNode(SLOT_TAG);

const handles = [];

afterEach(() => {
	for (const handle of handles.splice(0)) handle.destroy();
	vi.restoreAllMocks();
});

// A wrapper with a default slot in its own template.
class Card extends PuzzleView {
	render() {
		return h('div', { class: 'card' }, [slot()]);
	}
}

class Message extends PuzzleModel {
	static schema = {
		id: Puzzle.number().primary(),
		subject: Puzzle.string(),
	};
}

describe('a subtree with no marker', () => {
	it('is handed back by a later pass without a walk', () => {
		const leaf = h('h1', {}, [text('Puzzle')]);
		const reused = h('header', {}, [leaf]);
		const render = () => h('div', {}, [reused, h('main', {}, [slot()])]);
		expandSlots(render(), []);

		// The walk reads `isText` on every vnode it visits.
		const visited = vi.spyOn(ViewNode.prototype, 'isText', 'get');
		const tree = render();
		const expanded = expandSlots(tree, [h('p')]);

		expect(visited.mock.contexts).toContain(tree);
		expect(visited.mock.contexts).not.toContain(reused);
		expect(visited.mock.contexts).not.toContain(leaf);
		expect(expanded.children[0]).toBe(reused);
		expect(expanded.children[1].children[0].tag).toBe('p');
	});
});

describe('a vnode with a marker below it', () => {
	it('is expanded on every pass when the same tree comes back', () => {
		const tree = h('div', {}, [h('main', {}, [slot()])]);

		expect(expandSlots(tree, [h('p')]).children[0].children[0].tag).toBe('p');
		expect(expandSlots(tree, [h('em')]).children[0].children[0].tag).toBe('em');
	});

	it('is filled on every render of a view that only passes its slot content down', async () => {
		// `<Card><Children/></Card>`, built once and returned by every render().
		class Layout extends PuzzleView {
			tree = h('section', {}, [h('h1', {}, [text('Title')]), h(Card, {}, [slot()])]);

			render() {
				return this.tree;
			}
		}
		const view = await mountView(Layout, { children: [h('p', {}, [text('first')])] });
		handles.push(view);
		expect(view.find('.card').innerHTML).toBe('<p>first</p>');

		view.instance.applyParentUpdate({ children: [h('em', {}, [text('second')])] });

		expect(view.find('.card').innerHTML).toBe('<em>second</em>');
		expect(view.find('slot')).toBeNull();
	});

	it('is filled in a subclass that brings its own render() to a compiled view', async () => {
		class Framed extends Inbox {
			render() {
				return h('section', {}, [super.render(), h('footer', {}, [slot()])]);
			}
		}
		const store = new Store({ message: Message });
		store.createRecord('message', { id: 1, subject: 'Hello' });
		const view = await mountView(Framed, {
			store,
			functions: { stamp: (subject) => subject.toUpperCase() },
			children: [h('p', {}, [text('first')])],
		});
		handles.push(view);
		expect(view.find('footer').innerHTML).toBe('<p>first</p>');

		// The record did not change, so this render reuses the row.
		view.instance.applyParentUpdate({ children: [h('em', {}, [text('second')])] });

		expect(view.find('td').textContent).toBe('Hello');
		expect(view.find('footer').innerHTML).toBe('<em>second</em>');
		expect(view.find('slot')).toBeNull();
	});
});
