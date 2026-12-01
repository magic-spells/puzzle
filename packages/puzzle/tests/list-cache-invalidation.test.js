// @vitest-environment jsdom
//
// What makes a list block build a row again that it would otherwise hand back
// from the cache (D170).
//
// A row is compared with the values it stored the last time ITS BLOCK ran, not
// with the last render. A block that was not invoked in a render — its `{#if}`
// was false — has stored nothing for that render, so when it runs again it
// still finds the change that happened while it was away, and it keeps a row
// that shows the same values as before.
//
// The last block pins an errorView retry reaching a failed child that is
// sitting under a cached row: the owner's refresh would otherwise short-circuit
// at the row root and never revisit the destroyed child below it (the retry's
// one-shot walk — tests/failed-child-under-cached-vnode.test.js covers the
// slot-content and no-errorView shapes).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, mountView, settled } from '../client-runtime/testing/index.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode } from '../client-runtime/views/ViewNode.js';
import { listRows } from '../client-runtime/views/listBlock.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });
const comp = (Class, attrs = {}, children = []) => new ViewNode(Class, attrs, children);

// Proof mode off (tests/setup.js): these views count how often a row is built,
// and proof mode builds every reused row a second time.
globalThis.__PUZZLE_PROVE_ROWS__ = undefined;

// The shape `key={item}` compiles to: for a primitive row the key IS the item.
const KEY = { key: (item) => item };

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

describe('a block that skipped a render compares with what it last stored', () => {
	// `{#if show}{#for item in items}<p key={item}>{label}</p>{/for}{/if}`: the
	// row shows `label`, so that is the one value it lists.
	class Toggled extends PuzzleView {
		created() {
			this.show = true;
			this.label = 'A';
			this.builds = 0;
		}

		data() {
			return { show: this.show, label: this.label, items: ['x'] };
		}

		set(patch) {
			Object.assign(this, patch);
			return this.refresh();
		}

		render() {
			const d = this.getData();
			return h(
				'div',
				{},
				d.show
					? listRows(
							this,
							this,
							0,
							d.items,
							(s) => {
								this.builds++;
								return h('p', { key: s.k }, [text(d.label)]);
							},
							KEY,
							(s, v) => (v[0] = d.label)
						)
					: []
			);
		}
	}

	it('rebuilds rows built before the renders it sat out', async () => {
		const view = await mountView(Toggled);
		handles.push(view);
		expect(view.find('p').textContent).toBe('A');

		// Three commits, separately: hide (the block is not invoked), change the
		// value the row shows (still not invoked), show again.
		await view.instance.set({ show: false });
		await view.instance.set({ label: 'B' });
		await view.instance.set({ show: true });

		expect(view.find('p').textContent).toBe('B');
		expect(view.instance.builds).toBe(2);
	});

	it('keeps a row across the renders it sat out when nothing it shows changed', async () => {
		const view = await mountView(Toggled);
		handles.push(view);

		await view.instance.set({ show: false });
		await view.instance.set({ show: true });

		// The element was removed and mounted again; the row was not built again.
		expect(view.find('p').textContent).toBe('A');
		expect(view.instance.builds).toBe(1);
	});

	it('still caches a row for a list invoked on every render', async () => {
		const view = await mountView(Toggled);
		handles.push(view);
		expect(view.instance.builds).toBe(1);

		// Two renders that change nothing the row shows: the row is handed back
		// from the cache both times.
		await view.instance.set({});
		await view.instance.set({});
		expect(view.instance.builds).toBe(1);

		// And a value the row DOES show still rebuilds it, once.
		await view.instance.set({ label: 'B' });
		expect(view.instance.builds).toBe(2);
		expect(view.find('p').textContent).toBe('B');
	});

	it('builds a NESTED row when its own value changed, and not when the outer row is built', async () => {
		// The outer row shows `bump` and holds a list, so the compiler gives it no
		// inputs function: it is built on every render, and the inner block runs
		// on every render. The inner row shows `tag`.
		class Nested extends PuzzleView {
			created() {
				this.bump = 0;
				this.tag = 'A';
				this.inner = 0;
			}

			data() {
				return { groups: ['g'], items: ['i'], bump: this.bump, tag: this.tag };
			}

			set(patch) {
				Object.assign(this, patch);
				return this.refresh();
			}

			render() {
				const d = this.getData();
				return h(
					'div',
					{},
					listRows(
						this,
						this,
						0,
						d.groups,
						(s) =>
							h('section', { key: s.k, 'data-bump': String(d.bump) }, [
								...listRows(
									this,
									s,
									1,
									d.items,
									(t) => {
										this.inner++;
										return h('p', { key: t.k }, [text(d.tag)]);
									},
									KEY,
									(t, v) => (v[0] = d.tag)
								),
							]),
						KEY
					)
				);
			}
		}

		const view = await mountView(Nested);
		handles.push(view);
		expect(view.find('p').textContent).toBe('A');
		expect(view.instance.inner).toBe(1);

		// Only `tag` changes: the inner row shows it at once.
		await view.instance.set({ tag: 'B' });
		expect(view.find('section').dataset.bump).toBe('0');
		expect(view.find('p').textContent).toBe('B');
		expect(view.instance.inner).toBe(2);

		// The outer row is built for its own reason. The inner row is kept.
		await view.instance.set({ bump: 1 });
		expect(view.find('section').dataset.bump).toBe('1');
		expect(view.find('p').textContent).toBe('B');
		expect(view.instance.inner).toBe(2);
	});
});

describe('errorView retry through a cached list row', () => {
	it('remounts a failed child sitting under a row whose inputs never changed', async () => {
		let attempts = 0;
		let shouldFail = true;
		let retry;
		const lifecycle = [];

		class ErrorView extends PuzzleView {
			mounted() {
				retry = this.props.retry;
			}
			render() {
				return h('p', { class: 'app-error' }, [text(this.props.error.message)]);
			}
		}
		class Child extends PuzzleView {
			constructor(ctx) {
				super(ctx);
				attempts++;
				lifecycle.push('constructor');
			}
			data() {
				lifecycle.push('data');
				if (shouldFail) throw new Error('not yet');
				return {};
			}
			mounted() {
				lifecycle.push('mounted');
			}
			render() {
				return h('strong', { class: 'ready' }, [text('ready')]);
			}
		}
		// `{#for id in ids}<li key={id}><Child/></li>{/for}` — the row's item is a
		// primitive that never changes, so every ordinary refresh caches it.
		class Host extends PuzzleView {
			data() {
				return { ids: ['a'] };
			}
			render() {
				return h(
					'puzzle-view',
					{},
					listRows(this, this, 0, this.getData().ids, (s) => h('li', { key: s.k }, [comp(Child)]), KEY, () => {})
				);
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

		shouldFail = false;
		await retry();
		await flush();

		expect(app.find('.ready').textContent).toBe('ready');
		expect(app.find('.app-error')).toBeNull();
		expect(attempts).toBe(2);
		expect(lifecycle.slice(-3)).toEqual(['constructor', 'data', 'mounted']);
	});
});
