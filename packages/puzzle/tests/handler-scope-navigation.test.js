// @vitest-environment jsdom
//
// D146 — while a params-only navigation is loading, the reused view is still on
// screen on the OLD route. Every handler it authored must read that route from
// this.params / this.route, wherever the handler is rendered: in the view's own
// template, in content handed to another component (default slot, named slot,
// snippet, a slot forwarded twice), or as a callback prop a child calls.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Router } from '../client-runtime/router/router.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode, SLOT_TAG, SNIPPET_TAG } from '../client-runtime/views/ViewNode.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });
const tick = () => new Promise((r) => setTimeout(r, 0));

let router;
beforeEach(() => history.replaceState({}, '', '/'));
afterEach(() => {
	router?.stop();
	router = null;
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

class Card extends PuzzleView {
	render() {
		return h('div', { class: 'card' }, [
			h('header', {}, [h(SLOT_TAG, { name: 'actions' })]),
			h(SLOT_TAG),
			h(SLOT_TAG, { name: 'row', args: { n: 1 } }),
		]);
	}
}
class Forwarder extends PuzzleView {
	render() {
		return h('div', { class: 'forwarder' }, [h(Card, {}, [h(SLOT_TAG)])]);
	}
}
class Button extends PuzzleView {
	render() {
		return h('button', { class: this.props.class, '@click': (e) => this.props.press(e) }, [text('go')]);
	}
}
// Calls its parent from a lifecycle hook rather than from a DOM event.
class Notifier extends PuzzleView {
	afterUpdate() {
		this.props.changed();
	}
	render() {
		return h('button', { class: 'notifier', '@click': () => this.setState('n', 1) }, [
			text(String(this.getData().n ?? 0)),
		]);
	}
}

/**
 * Boot at /item/1 with a view whose content() is authored by the view, then hold
 * a navigation to /item/2 open inside the view's async data().
 */
async function boot(content) {
	let open;
	let gate = null;
	let view;
	const seen = [];
	const loads = [];
	class Item extends PuzzleView {
		created() {
			view = this;
			this.read = () => seen.push([this.params.id, this.route.params.id]);
		}
		async data() {
			await gate;
			loads.push(this.params.id);
			return { id: this.params.id };
		}
		render() {
			return h('puzzle-view', {}, [h('h1', {}, [text(this.getData().id ?? '')]), content(this)]);
		}
	}
	const el = document.body.appendChild(document.createElement('div'));
	history.replaceState({}, '', '/item/1');
	router = new Router([{ path: '/item/:id', name: 'item', view: Item }]);
	await router.start(el, { store: null, router, formatters: null });
	gate = new Promise((r) => (open = r));
	return { el, seen, loads, view: () => view, open: () => open() };
}

const button = (view, cls = 'go', attrs = {}) =>
	h('button', { class: cls, '@click': view.read, ...attrs }, [text('go')]);

const cases = {
	'its own template': (v) => button(v),
	'a default slot': (v) => h(Card, {}, [button(v)]),
	'a named slot': (v) => h(Card, {}, [button(v, 'go', { slot: 'actions' })]),
	'a slot forwarded twice': (v) => h(Forwarder, {}, [button(v)]),
	'a snippet': (v) =>
		h(Card, {}, [
			h(SNIPPET_TAG, { fits: 'row', params: ['n'], o: v, in: (s, a) => (a[0] = s.a.n), fn: () => [button(v)] }),
		]),
	'a callback prop': (v) => h(Button, { class: 'go', press: v.read }),
};

describe('handlers read the committed route while a navigation loads (D146)', () => {
	for (const [where, content] of Object.entries(cases)) {
		it(`rendered in ${where}`, async () => {
			const { el, seen, loads, open } = await boot(content);
			const nav = router.push('/item/2');
			await tick();
			expect(location.pathname).toBe('/item/1');

			el.querySelector('.go').click();
			expect(seen).toEqual([['1', '1']]);

			open();
			await nav;
			// The fence did not leak into the gated run, and the commit lifts it.
			expect(loads).toEqual(['1', '2']);
			expect(el.querySelector('h1').textContent).toBe('2');
			el.querySelector('.go').click();
			expect(seen[1]).toEqual(['2', '2']);
		});
	}

	it('called by a child from a lifecycle hook', async () => {
		const { el, seen, open } = await boot((v) => h(Notifier, { changed: v.read }));
		const nav = router.push('/item/2');
		await tick();
		el.querySelector('.notifier').click();
		await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
		expect(seen[0]).toEqual(['1', '1']);
		open();
		await nav;
	});
});
