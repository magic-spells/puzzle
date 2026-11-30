// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazy } from '../client-runtime/index.js';
import { Router } from '../client-runtime/router/router.js';
import { setErrorConfig } from '../client-runtime/errors.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { SLOT_TAG, ViewNode } from '../client-runtime/views/ViewNode.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });
const slot = () => new ViewNode(SLOT_TAG);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const deferred = () => {
	let resolve;
	let reject;
	const promise = new Promise((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
};

class HomeView extends PuzzleView {
	render() {
		return h('puzzle-view', { class: 'home' }, [text('HOME')]);
	}
}

class LazyView extends PuzzleView {
	render() {
		return h('puzzle-view', { class: 'lazy' }, [text('LAZY')]);
	}
}

class DefaultLayout extends PuzzleView {
	render() {
		return h('puzzle-view', { class: 'layout' }, [slot()]);
	}
}

const routers = [];

async function boot(routes, { onError } = {}) {
	const el = document.createElement('div');
	document.body.appendChild(el);
	const context = { store: null, router: null, formatters: null };
	if (onError) setErrorConfig(context, onError, null);
	const router = new Router(routes);
	context.router = router;
	routers.push({ router, context });
	await router.start(el, context);
	return { router, el };
}

beforeEach(() => {
	history.replaceState({}, '', '/');
});

afterEach(() => {
	for (const { router, context } of routers.splice(0)) {
		router.stop();
		setErrorConfig(context, null, null);
	}
	document.body.replaceChildren();
	delete globalThis.__PUZZLE_HAS_LAZY__;
});

describe('lazy route views', () => {
	it('memoizes fulfillment for the marker lifetime', async () => {
		const loader = vi.fn(async () => ({ default: LazyView }));
		const Lazy = lazy(loader);
		const { router, el } = await boot([
			{ path: '/', view: HomeView, layout: DefaultLayout },
			{ path: '/lazy', view: Lazy, layout: DefaultLayout },
		]);

		await router.push('/lazy');
		expect(el.querySelector('.lazy')).not.toBeNull();
		await router.push('/');
		await router.push('/lazy');

		expect(loader).toHaveBeenCalledTimes(1);
		expect(el.textContent).toContain('LAZY');
	});

	it('shares one in-flight loader across concurrent navigations', async () => {
		const pending = deferred();
		const loader = vi.fn(() => pending.promise);
		const Lazy = lazy(loader);
		const { router, el } = await boot([
			{ path: '/', view: HomeView },
			{ path: '/one', view: Lazy },
			{ path: '/two', view: Lazy },
		]);

		const first = router.push('/one');
		await tick();
		const second = router.push('/two');
		await tick();
		expect(loader).toHaveBeenCalledTimes(1);

		pending.resolve({ default: LazyView });
		await Promise.all([first, second]);
		expect(router.current.path).toBe('/two');
		expect(el.querySelector('.lazy')).not.toBeNull();
	});

	// The router's first failed load finishes as a document load of the target
	// (tests/router-lazy-reload.test.js). Booting at the failing route stands in
	// for the document that reload loaded: navigation #0 fails and uses it up.
	it('leaves URL and DOM untouched on rejection and reports navigation phase', async () => {
		const failure = new Error('chunk unavailable');
		const errors = [];
		history.replaceState({}, '', '/lazy');
		const { router, el } = await boot(
			[
				{ path: '/', view: HomeView, layout: DefaultLayout },
				{ path: '/lazy', view: lazy(() => Promise.reject(failure)), layout: DefaultLayout },
			],
			{ onError: (error, info) => errors.push({ error, info }) }
		);
		await router.push('/');
		errors.length = 0;

		await router.push('/lazy');

		expect(location.pathname).toBe('/');
		expect(router.current.path).toBe('/');
		expect(el.querySelector('.home')).not.toBeNull();
		expect(el.querySelector('.lazy')).toBeNull();
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatchObject({ error: failure, info: { phase: 'navigation' } });
	});

	it('does not memoize rejection, so retry invokes the loader again', async () => {
		let attempt = 0;
		const loader = vi.fn(async () => {
			if (++attempt === 1) throw new Error('first attempt');
			return LazyView;
		});
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { router, el } = await boot([
			{ path: '/', view: HomeView },
			{ path: '/lazy', view: lazy(loader) },
		]);

		await router.push('/lazy');
		expect(router.current.path).toBe('/');
		await router.push('/lazy');

		expect(loader).toHaveBeenCalledTimes(2);
		expect(router.current.path).toBe('/lazy');
		expect(el.querySelector('.lazy')).not.toBeNull();
		errorSpy.mockRestore();
	});

	it('clears a shared in-flight promise that rejects, so the next push reloads', async () => {
		// Two concurrent navigations awaiting ONE rejecting load is the race the
		// memoization asymmetry has to survive: the in-flight slot must be empty by
		// the time either consumer sees the failure, or the marker would hand the
		// settled rejection to every later navigation forever.
		const pending = deferred();
		let attempt = 0;
		const loader = vi.fn(() => {
			if (++attempt === 1) return pending.promise;
			return Promise.resolve(LazyView);
		});
		const Lazy = lazy(loader);
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { router, el } = await boot([
			{ path: '/', view: HomeView },
			{ path: '/one', view: Lazy },
			{ path: '/two', view: Lazy },
		]);

		const first = router.push('/one');
		await tick();
		const second = router.push('/two');
		await tick();
		expect(loader).toHaveBeenCalledTimes(1);

		pending.reject(new Error('chunk 500'));
		await Promise.all([first, second]);
		expect(router.current.path).toBe('/');

		await router.push('/two');
		expect(loader).toHaveBeenCalledTimes(2);
		expect(router.current.path).toBe('/two');
		expect(el.querySelector('.lazy')).not.toBeNull();
		errorSpy.mockRestore();
	});

	it('runs guards before starting a lazy download', async () => {
		const loader = vi.fn(async () => LazyView);
		const { router, el } = await boot([
			{ path: '/', view: HomeView },
			{ path: '/admin', view: lazy(loader), guard: () => false },
		]);

		await router.push('/admin');

		expect(loader).not.toHaveBeenCalled();
		expect(router.current.path).toBe('/');
		expect(el.querySelector('.home')).not.toBeNull();
	});

	it('starts lazy layout and nested index-chain loaders in parallel', async () => {
		class ShellView extends PuzzleView {
			render() {
				return h('puzzle-view', { class: 'shell' }, [slot()]);
			}
		}
		class IndexView extends PuzzleView {
			render() {
				return h('puzzle-view', { class: 'index' }, [text('INDEX')]);
			}
		}

		const shell = deferred();
		const index = deferred();
		const layout = deferred();
		const calls = [];
		const { router, el } = await boot([
			{ path: '/', view: HomeView },
			{
				path: '/settings',
				view: lazy(() => {
					calls.push('shell');
					return shell.promise;
				}),
				layout: lazy(() => {
					calls.push('layout');
					return layout.promise;
				}),
				children: [
					{
						path: '',
						view: lazy(() => {
							calls.push('index');
							return index.promise;
						}),
					},
				],
			},
		]);

		const navigation = router.push('/settings');
		await tick();
		expect(calls.sort()).toEqual(['index', 'layout', 'shell']);

		shell.resolve(ShellView);
		index.resolve({ default: IndexView });
		layout.resolve({ default: DefaultLayout });
		await navigation;

		expect(el.querySelector('.layout .shell .index')).not.toBeNull();
		expect(el.textContent).toContain('INDEX');
	});

	it('accepts a lazy catch-all route', async () => {
		const { router, el } = await boot([
			{ path: '/', view: HomeView },
			{ path: '*', view: lazy(async () => ({ default: LazyView })) },
		]);

		await router.push('/missing');

		expect(router.current.path).toBe('/missing');
		expect(el.querySelector('.lazy')).not.toBeNull();
	});

	it('names a module with no default export and explains the fix', async () => {
		const errors = [];
		// a failed load like any other: jsdom reports the reload through console.error
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { router, el } = await boot(
			[
				{ path: '/', view: HomeView },
				{
					path: '/bad-module',
					view: lazy(() => import('./fixtures/lazy-route-named-only.js')),
				},
			],
			{ onError: (error, info) => errors.push({ error, info }) }
		);

		await router.push('/bad-module');
		errorSpy.mockRestore();

		expect(errors).toHaveLength(1);
		expect(errors[0].error.message).toContain('lazy-route-named-only.js');
		expect(errors[0].error.message).toContain('default export');
		expect(errors[0].info.phase).toBe('navigation');
		expect(router.current.path).toBe('/');
		expect(el.querySelector('.home')).not.toBeNull();
	});

	it('rejects bare loader functions instead of guessing class versus loader', () => {
		expect(
			() => new Router([{ path: '/', view: () => import('./fixtures/lazy-route-named-only.js') }])
		).toThrow(/wrap dynamic imports with lazy\(\(\) => import/);
		expect(
			() =>
				new Router([
					{
						path: '/',
						view: HomeView,
						layout: () => import('./fixtures/lazy-route-named-only.js'),
					},
				])
		).toThrow(/wrap dynamic imports with lazy\(\(\) => import/);
	});
});

// The D89 usage gate. The compiler defines __PUZZLE_HAS_LAZY__ false for an app
// whose source never calls lazy(), which folds every router→lazy.js reference
// dead so the resolver tree-shakes out. Here the define is a global, so the same
// probes are exercised without a build.
describe('__PUZZLE_HAS_LAZY__ gate', () => {
	it('resolves lazy routes when the define is on', async () => {
		globalThis.__PUZZLE_HAS_LAZY__ = true;
		const Lazy = lazy(async () => ({ default: LazyView }));
		const { router, el } = await boot([
			{ path: '/', view: HomeView },
			{ path: '/late', view: Lazy },
		]);

		await router.push('/late');
		expect(el.querySelector('.lazy')).not.toBeNull();
	});

	// The scan cannot see a marker produced inside node_modules (it walks
	// first-party source only), so a compiled-out build can still be handed one.
	// It must fail loudly at route-compile time rather than mount the opaque
	// marker as if it were a view class.
	it('rejects a marker that reaches the route table with the define off', () => {
		const Lazy = lazy(async () => ({ default: LazyView }));
		globalThis.__PUZZLE_HAS_LAZY__ = false;
		expect(() => new Router([{ path: '/', view: Lazy }])).toThrow(
			/lazy\(\) support was compiled out/
		);
	});

	// Validation itself is NOT part of what the gate removes — it lives in
	// router.js precisely so a lazy-free app keeps its route-table diagnostics.
	it('keeps ordinary route-view validation with the define off', async () => {
		globalThis.__PUZZLE_HAS_LAZY__ = false;
		expect(
			() =>
				new Router([{ path: '/', view: () => import('./fixtures/lazy-route-named-only.js') }])
		).toThrow(/wrap dynamic imports with lazy\(\(\) => import/);

		const { el } = await boot([{ path: '/', view: HomeView }]);
		expect(el.querySelector('.home')).not.toBeNull();
	});
});
