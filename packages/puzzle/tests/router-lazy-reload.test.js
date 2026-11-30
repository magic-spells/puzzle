// @vitest-environment jsdom
//
// A tab opened before a deploy holds the old route table, and the deploy removed
// the chunks it names: a lazy() load that fails can never succeed in this
// document. The router's first failed load finishes the navigation as a document
// load of the target (D163) — the URL written as the verb's commit would write
// it, then location.reload(), which fetches the current build. Navigation #0,
// memory mode and every later failure stay put.
//
// jsdom loads no documents: location.reload() reports "Not implemented:
// navigation" to the console and leaves the page as it was. That report is how
// these tests see a reload; the browser half is tests-browser/stale-chunk.spec.js.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazy } from '../client-runtime/index.js';
import { Router } from '../client-runtime/router/router.js';
import { hashRouter, memoryRouter } from '../client-runtime/router/modes.js';
import { setErrorConfig } from '../client-runtime/errors.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode } from '../client-runtime/views/ViewNode.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => new ViewNode('text', { value });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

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

// What a browser rejects import() with when the chunk is gone.
const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

const routers = [];
let consoleError;
let errors;

async function boot(routes, options = {}) {
	const el = document.createElement('div');
	document.body.appendChild(el);
	const context = { store: null, router: null, formatters: null };
	setErrorConfig(context, (error, info) => errors.push({ error, info, url: location.href }), null);
	const router = new Router(routes, options);
	context.router = router;
	routers.push({ router, context });
	await router.start(el, context);
	return { router, el };
}

const reloads = () =>
	consoleError.mock.calls.filter(([e]) => String(e?.message ?? e).includes('Not implemented: navigation'))
		.length;

const table = [
	{ path: '/', view: HomeView },
	{ path: '/next', view: lazy(gone) },
	{ path: '/other', view: lazy(gone) },
];

beforeEach(() => {
	history.replaceState({}, '', '/');
	errors = [];
	consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	for (const { router, context } of routers.splice(0)) {
		router.stop();
		setErrorConfig(context, null, null);
	}
	consoleError.mockRestore();
	document.body.replaceChildren();
});

describe('a failed lazy load finishes as a document load', () => {
	it('pushes the target URL, reports, then reloads', async () => {
		const { router, el } = await boot(table);
		const entries = history.length;

		const result = await router.push('/next');

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/next');
		expect(history.length).toBe(entries + 1);
		// onError heard it before the reload, with the URL still on the old page.
		expect(errors).toHaveLength(1);
		expect(errors[0].info.phase).toBe('navigation');
		expect(errors[0].url).toMatch(/\/$/);
		// the unloading document keeps its tree; push() resolves, never rejects
		expect(result).toMatchObject({ ok: false, reason: 'error', error: errors[0].error });
		expect(router.current.path).toBe('/');
		expect(el.querySelector('.home')).not.toBeNull();
	});

	it('rewrites the entry for a replace, adding none', async () => {
		const { router } = await boot(table);
		const entries = history.length;

		await router.replace('/next');

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/next');
		expect(history.length).toBe(entries);
	});

	it('reloads the entry a pop landed on instead of putting the URL back', async () => {
		const { router } = await boot(table);
		const entries = history.length;

		// the browser moves the URL first, then fires popstate
		history.replaceState(history.state, '', '/other');
		window.dispatchEvent(new PopStateEvent('popstate'));
		await tick();
		await tick();

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/other');
		expect(history.length).toBe(entries);
		expect(router.current.path).toBe('/');
	});

	it('gives a guard redirect its own verb: one entry for a push, the denied URL never', async () => {
		const { router } = await boot([...table, { path: '/old', view: HomeView, guard: () => '/next' }]);
		const entries = history.length;

		const result = await router.push('/old');

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/next');
		expect(history.length).toBe(entries + 1);
		expect(result.ok).toBe(false);
	});

	it('a pop’s guard redirect rewrites the popped entry', async () => {
		const { router } = await boot([...table, { path: '/old', view: HomeView, guard: () => '/next' }]);
		const entries = history.length;

		history.replaceState(history.state, '', '/old');
		window.dispatchEvent(new PopStateEvent('popstate'));
		await tick();
		await tick();

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/next');
		expect(history.length).toBe(entries);
		expect(router.current.path).toBe('/');
	});

	it('writes the router base into the URL', async () => {
		history.replaceState({}, '', '/app');
		await (await boot(table, { base: '/app' })).router.push('/next');

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/app/next');
	});

	it('writes the fragment in hash mode, then reloads', async () => {
		await (await boot(table, { mode: hashRouter() })).router.push('/next');

		// assigning a hash URL would load no document, so this is a reload too
		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/');
		expect(location.hash).toBe('#/next');
	});
});

describe('what stays put', () => {
	it('navigation #0 shows today’s failure, and then never reloads', async () => {
		history.replaceState({}, '', '/next');
		const { router, el } = await boot(table);

		expect(reloads()).toBe(0);
		expect(location.pathname).toBe('/next');
		expect(errors).toHaveLength(1);
		expect(router.current).toBeNull();
		expect(el.children).toHaveLength(0);

		// this document is the newest build, so its first failure was the router's
		// one reload: an app that navigates on onError and back again cannot loop.
		expect((await router.push('/other')).reason).toBe('error');
		expect(reloads()).toBe(0);
		expect(location.pathname).toBe('/next');
	});

	it('reloads once per router: a later failure stays put', async () => {
		const { router } = await boot(table);

		await router.push('/next');
		history.replaceState({}, '', '/');
		await router.push('/other');

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/');
		expect(errors).toHaveLength(2);
	});

	it('a misused lazy() is a failed load too: one reload, then its TypeError in place', async () => {
		const { router } = await boot([
			...table,
			{ path: '/bad', view: lazy(async () => ({ default: 'not a view' })) },
			{ path: '/sync', view: lazy(() => LazyView) },
		]);

		await router.push('/bad');
		expect(reloads()).toBe(1);
		history.replaceState({}, '', '/');
		await router.push('/sync');

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/');
		expect(errors.map((e) => e.error)).toEqual([expect.any(TypeError), expect.any(TypeError)]);
		expect(errors[1].error.message).toContain('must return a promise');
	});

	it('an onError that navigates away from navigation #0 still uses up the reload', async () => {
		// The loop this guards: onError sends the empty first page home, home sends
		// the app back into the broken route, and each failure there reloaded.
		history.replaceState({}, '', '/next');
		let home;
		const el = document.createElement('div');
		document.body.appendChild(el);
		const context = { store: null, router: null, formatters: null };
		const router = new Router(table);
		context.router = router;
		routers.push({ router, context });
		setErrorConfig(
			context,
			(error, info) => {
				errors.push({ error, info });
				if (!router.current && !home) home = router.push('/');
			},
			null
		);
		await router.start(el, context);
		expect((await home).ok).toBe(true);

		expect((await router.push('/other')).reason).toBe('error');
		expect(reloads()).toBe(0);
		expect(location.pathname).toBe('/');
	});

	it('a navigation #0 guard redirect into a failed load does not reload', async () => {
		history.replaceState({}, '', '/old');
		const { router, el } = await boot([...table, { path: '/old', view: HomeView, guard: () => '/next' }]);

		expect(reloads()).toBe(0);
		expect(errors).toHaveLength(1);
		expect(router.current).toBeNull();
		expect(el.children).toHaveLength(0);
		expect((await router.push('/other')).reason).toBe('error');
		expect(reloads()).toBe(0);
	});

	it('memory mode has no document URL and keeps today’s failure', async () => {
		const { router } = await boot(table, { mode: memoryRouter() });

		const result = await router.push('/next');

		expect(reloads()).toBe(0);
		expect(result.reason).toBe('error');
		expect(router.current.path).toBe('/');
		expect(location.pathname).toBe('/');
	});

	it('a superseded failure does nothing', async () => {
		let reject;
		const { router } = await boot([
			...table,
			{ path: '/slow', view: lazy(() => new Promise((_, no) => (reject = no))) },
			{ path: '/fast', view: lazy(async () => LazyView) },
		]);

		const slow = router.push('/slow');
		await tick();
		await router.push('/fast');
		reject(new TypeError('Failed to fetch dynamically imported module'));
		await slow;

		expect(reloads()).toBe(0);
		expect(location.pathname).toBe('/fast');
	});

	it('a failed prefetch is silent, and the click after it loads', async () => {
		let attempt = 0;
		const { router, el } = await boot([
			{ path: '/', view: HomeView },
			{ path: '/next', view: lazy(() => (++attempt === 1 ? gone() : Promise.resolve(LazyView))) },
		]);

		expect(await router.prefetch('/next')).toBe(false);
		expect(reloads()).toBe(0);
		expect(errors).toHaveLength(0);

		expect((await router.push('/next')).ok).toBe(true);
		expect(attempt).toBe(2);
		expect(reloads()).toBe(0);
		expect(el.querySelector('.lazy')).not.toBeNull();
	});
});
