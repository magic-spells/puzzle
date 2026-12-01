// @vitest-environment jsdom
//
// A failed child component sitting UNDER an element vnode that the next patch
// receives as the very same object (D170's identity short-circuit).
//
// Two things hand a patch the same element object on both sides: a list block's
// cached row, and slot content a wrapper splices back in by reference. patch()
// returns at such an element without looking underneath, so a child whose mount
// failed below it was never revisited — an errorView retry blanked its position
// (DOC-SPEC-VIEW: "a retry never blanks its position"), and without an errorView
// the next parent patch never mounted a fresh instance (D115). 0.7.0 built every
// vnode fresh, so both recovered there.
//
// The failure handler and the retry both mark the view whose patch owns the
// position; that one render walks element vnodes instead of short-circuiting,
// reaching the destroyed child and remounting it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, mountView, settled } from '../client-runtime/testing/index.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { SLOT_TAG, SNIPPET_TAG, ViewNode } from '../client-runtime/views/ViewNode.js';
import { listRows } from '../client-runtime/views/listBlock.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });
const comp = (Class, attrs = {}, children = []) => new ViewNode(Class, attrs, children);

// The shape `key={item}` compiles to: for a primitive row the key IS the item.
const KEY = { key: (item) => item };
// The inputs function of a row that shows nothing which can change: the row is
// reused on every pass, which is what puts the failed child out of reach.
const nothing = () => {};

const handles = [];
const apps = [];

afterEach(() => {
	for (const handle of handles.splice(0)) handle.destroy();
	for (const app of apps.splice(0)) app.destroy();
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

async function flush() {
	for (let i = 0; i < 4; i++) {
		await new Promise((resolve) => setTimeout(resolve, 20));
		await settled();
	}
}

// `<div class="card"><Children/></div>` — places the caller's vnodes by reference.
class Card extends PuzzleView {
	render() {
		return h('div', { class: 'card' }, [new ViewNode(SLOT_TAG, {}, [])]);
	}
}

// A child whose data() rejects until `state.fail` is cleared.
function failingWidget(state) {
	return class Widget extends PuzzleView {
		async data() {
			state.attempts++;
			if (state.fail) throw new Error('not yet');
			return {};
		}
		render() {
			return h('b', { class: 'ready' }, [text('ready')]);
		}
	};
}

describe('errorView retry reaches a failed child under a reused element vnode', () => {
	async function retryThrough(hostRender) {
		const state = { fail: true, attempts: 0 };
		const Widget = failingWidget(state);
		let retry;
		class ErrorView extends PuzzleView {
			mounted() {
				retry = this.props.retry;
			}
			render() {
				return h('p', { class: 'app-error' }, [text(this.props.error.message)]);
			}
		}
		class Host extends PuzzleView {
			data() {
				return { ids: ['a'] };
			}
			render() {
				return hostRender(this, Widget);
			}
		}

		const app = await createTestApp({
			routes: [{ path: '/', view: Host }],
			errorView: ErrorView,
			onError() {},
		});
		apps.push(app);
		await flush();
		expect(app.find('.app-error')).not.toBeNull();
		expect(state.attempts).toBe(1);

		state.fail = false;
		await retry();
		await flush();
		return { app, state };
	}

	it('<Card><div><Widget/></div></Card>: the wrapper re-renders the same slot element', async () => {
		const { app, state } = await retryThrough((view, Widget) =>
			h('puzzle-view', {}, [comp(Card, {}, [h('div', { class: 'wrap' }, [comp(Widget)])])])
		);
		expect(app.find('.wrap .ready')?.textContent).toBe('ready');
		expect(app.find('.app-error')).toBeNull();
		expect(state.attempts).toBe(2);
	});

	it('<Card>{#for}<li><Widget/></li>{/for}</Card>: a cached row that is slot content', async () => {
		const { app, state } = await retryThrough((view, Widget) =>
			h('puzzle-view', {}, [
				comp(
					Card,
					{},
					listRows(view, view, 0, view.getData().ids, (s) => h('li', { key: s.k }, [comp(Widget)]), KEY, nothing)
				),
			])
		);
		expect(app.find('li .ready')?.textContent).toBe('ready');
		expect(app.find('.app-error')).toBeNull();
		expect(state.attempts).toBe(2);
	});

	it('{#for}<li><Card><Widget/></Card></li>{/for}: a wrapper inside a cached row', async () => {
		const { app, state } = await retryThrough((view, Widget) =>
			h(
				'puzzle-view',
				{},
				listRows(
					view,
					view,
					0,
					view.getData().ids,
					(s) => h('li', { key: s.k }, [comp(Card, {}, [comp(Widget)])]),
					KEY,
					nothing
				)
			)
		);
		expect(app.find('li .card .ready')?.textContent).toBe('ready');
		expect(app.find('.app-error')).toBeNull();
		expect(state.attempts).toBe(2);
	});
});

describe('without an errorView, the next parent patch remounts a failed child (D115)', () => {
	async function mountHost(row) {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const state = { fail: true, attempts: 0 };
		const Widget = failingWidget(state);
		// `{#for id in ids}<li key={id}><Widget/></li>{/for}` (or the row root
		// itself a component). `n` is read outside the loop, so bumping it is an
		// unrelated parent render: the row's inputs never change and it stays cached.
		class Host extends PuzzleView {
			created() {
				this.n = 0;
			}
			data() {
				return { ids: ['a'], n: this.n };
			}
			render() {
				const d = this.getData();
				return h('div', {}, [
					h('span', { class: 'n' }, [text(d.n)]),
					h('ul', {}, listRows(this, this, 0, d.ids, (s) => row(s, Widget), KEY, nothing)),
				]);
			}
		}
		const view = await mountView(Host);
		handles.push(view);
		await flush();
		expect(view.find('.ready')).toBeNull();
		expect(state.attempts).toBe(1);

		state.fail = false;
		view.instance.n = 1;
		await view.instance.refresh();
		await flush();
		expect(view.find('.n').textContent).toBe('1');
		return { view, state };
	}

	it('<li><Widget/></li>: a component nested under a cached row', async () => {
		const { view, state } = await mountHost((s, Widget) => h('li', { key: s.k }, [comp(Widget)]));
		expect(view.find('li .ready')?.textContent).toBe('ready');
		expect(state.attempts).toBe(2);
	});

	// The failed child's owner is the WRAPPER (Card mounts its slot content), and
	// both the row above Card and the Card vnode itself are cached. The failure
	// marks every view up the ownership chain, the host's walk goes through the
	// row, and a live component that is itself marked is re-rendered through its
	// ordinary parent-update path, so Card's own walk reaches Widget.
	it('<li><Card><Widget/></Card></li>: a failed slot child of a wrapper in a cached row', async () => {
		const { view, state } = await mountHost((s, Widget) =>
			h('li', { key: s.k }, [comp(Card, {}, [comp(Widget)])])
		);
		expect(view.find('li .card .ready')?.textContent).toBe('ready');
		expect(state.attempts).toBe(2);
	});

	it('control: <Widget/> as the row root', async () => {
		const { view, state } = await mountHost((s, Widget) => comp(Widget, { key: s.k }));
		expect(view.find('ul .ready')?.textContent).toBe('ready');
		expect(state.attempts).toBe(2);
	});
});

// A child that is mounted and then fails on an update is destroyed by its own
// failure (PuzzleView#__showErrorView), with no mount to report it. The row or
// the stamp above it is reused on the next render, as above.
describe('without an errorView, the next parent patch remounts a child that failed on an update', () => {
	// `<div class="card"><Slot name="row" n={ n }/></div>`, as the compiler writes it.
	class Stamper extends PuzzleView {
		render() {
			return h('div', { class: 'card' }, [
				new ViewNode(SLOT_TAG, { name: 'row', args: { n: this.props.n }, st: (this.__c[0] ??= {}) }),
			]);
		}
	}
	const PARAMS = ['n'];

	// `body` shows `n` through a Widget below an element. The Widget fails on
	// the update that hands it 2. `unrelated` is read outside `body`.
	async function failOnUpdate(body) {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		let fail = false;
		class Widget extends PuzzleView {
			data({ props }) {
				if (fail) throw new Error('not yet');
				return { n: props.n };
			}
			render() {
				return h('b', { class: 'ready' }, [text(this.getData().n)]);
			}
		}
		class Host extends PuzzleView {
			created() {
				this.n = 1;
				this.unrelated = 0;
			}
			data() {
				return { n: this.n, unrelated: this.unrelated };
			}
			render() {
				const d = this.getData();
				return h('div', {}, [h('i', {}, [text(d.unrelated)]), body(this, d.n, Widget)]);
			}
		}
		const view = await mountView(Host);
		handles.push(view);
		await flush();
		expect(view.find('.ready').textContent).toBe('1');

		fail = true;
		view.instance.n = 2;
		await view.instance.refresh();
		await flush();
		expect(view.find('.ready')).toBeNull();

		fail = false;
		view.instance.unrelated = 1;
		await view.instance.refresh();
		await flush();
		expect(view.find('i').textContent).toBe('1');
		return view;
	}

	it('<li><Widget/></li>: under a reused list row', async () => {
		const view = await failOnUpdate((host, n, Widget) =>
			h(
				'ul',
				{},
				listRows(host, host, 0, ['a'], (s) => h('li', { key: s.k }, [comp(Widget, { n })]), KEY, (s, v) => (v[0] = n))
			)
		);
		expect(view.find('li .ready')?.textContent).toBe('2');
	});

	it('<span><Widget/></span>: under a kept stamp of a snippet', async () => {
		const view = await failOnUpdate((host, n, Widget) =>
			comp(Stamper, { n }, [
				new ViewNode(SNIPPET_TAG, {
					fits: 'row',
					params: PARAMS,
					in: (s, v) => (v[0] = s.a.n),
					fn: (s) => [h('span', {}, [comp(Widget, { n: s.a.n })])],
				}),
			])
		);
		expect(view.find('.card span .ready')?.textContent).toBe('2');
	});
});

// After a prerendered page is taken over, a child whose preparation threw has
// no instance: ssg/preload.js marks its vnode, and the mount parks a comment
// there. A reused row hands the next parent render that same vnode, below an
// element the patch does not look under (plan New-Render-Pipeline §6.11 #8).
describe('a child whose takeover preload failed recovers on the next parent render', () => {
	class Widget extends PuzzleView {
		render() {
			return h('b', { class: 'ready' }, [text('ready')]);
		}
	}

	async function mountHost(row) {
		class Host extends PuzzleView {
			render() {
				return h('div', {}, [
					h('span', { class: 'n' }, [text(this.getData().n ?? 0)]),
					h(
						'ul',
						{},
						listRows(
							this,
							this,
							0,
							['a'],
							(s) => {
								const widget = comp(Widget);
								// What ssg/preload.js leaves on the vnode.
								widget.takeoverFailed = true;
								return row(s, widget);
							},
							KEY,
							nothing
						)
					),
				]);
			}
		}
		const view = await mountView(Host);
		handles.push(view);
		expect(view.find('.ready')).toBeNull();

		view.instance.setState('n', 1);
		await flush();
		expect(view.find('.n').textContent).toBe('1');
		return view;
	}

	it('<li><Widget/></li>: under the element of a reused row', async () => {
		const view = await mountHost((s, widget) => h('li', { key: s.k }, [widget]));
		expect(view.find('li .ready')?.textContent).toBe('ready');
	});

	it('<Widget/> as the root of a reused row', async () => {
		const view = await mountHost((s, widget) => {
			widget.key = s.k;
			return widget;
		});
		expect(view.find('ul .ready')?.textContent).toBe('ready');
	});
});
