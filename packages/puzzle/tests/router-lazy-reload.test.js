// @vitest-environment jsdom
//
// A tab opened before a deploy holds the old route table, and the deploy removed
// the chunks it names: a lazy() load that fails can never succeed in this
// document. The failed navigation resolves exactly as before, and beside it the
// router fetches puzzle-build.json (D203). Only when that file names another
// build than the shell's puzzle-build meta does it finish the navigation as a
// document load of the target: the URL written as the verb would write it, then
// location.reload(). The tab remembers the id it reloaded away from
// (sessionStorage.puzzleBuild) and never reloads a document that still carries
// it. Anything else stays put.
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
let fetchMock;

// The shell's id, as the build writes it.
function documentBuild(id) {
	document.head.querySelector('meta[name="puzzle-build"]')?.remove();
	if (id == null) return;
	const meta = document.createElement('meta');
	meta.name = 'puzzle-build';
	meta.content = id;
	document.head.append(meta);
}

// What the host answers for puzzle-build.json: a parsed body, or a rejection.
function serve(body) {
	fetchMock = vi.fn(async () => ({ json: async () => (body instanceof Error ? Promise.reject(body) : body) }));
	vi.stubGlobal('fetch', fetchMock);
}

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

async function popTo(path) {
	// the browser moves the URL first, then fires popstate
	history.replaceState(history.state, '', path);
	window.dispatchEvent(new PopStateEvent('popstate'));
	await tick();
	await tick();
}

const table = [
	{ path: '/', view: HomeView },
	{ path: '/next', view: lazy(gone) },
	{ path: '/other', view: lazy(gone) },
	{ path: '/old', view: HomeView, guard: () => '/next' },
];

beforeEach(() => {
	sessionStorage.clear();
	history.replaceState({}, '', '/');
	errors = [];
	consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
	documentBuild('OLD');
	serve({ id: 'NEW', builtAt: '2026-11-30T00:00:00Z' });
});

afterEach(() => {
	for (const { router, context } of routers.splice(0)) {
		router.stop();
		setErrorConfig(context, null, null);
	}
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	documentBuild(null);
	document.body.replaceChildren();
});

describe('a newer build finishes the navigation as a document load', () => {
	it('push resolves as before, then the check pushes the target URL and reloads', async () => {
		let answer;
		let marker;
		fetchMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
		const { router, el } = await boot(table);
		// what storage holds when the reload starts
		consoleError.mockImplementation(() => (marker = sessionStorage.puzzleBuild));
		const entries = history.length;

		const result = await router.push('/next');

		// resolved before the build file answered, exactly as a failure always has
		expect(result).toMatchObject({ ok: false, reason: 'error', error: errors[0].error });
		expect(errors).toHaveLength(1);
		expect(errors[0].info.phase).toBe('navigation');
		expect(location.pathname).toBe('/');
		expect(reloads()).toBe(0);
		expect(fetchMock).toHaveBeenCalledWith('/puzzle-build.json', { cache: 'no-store' });

		answer({ json: async () => ({ id: 'NEW' }) });
		await tick();

		expect(reloads()).toBe(1);
		// the tab records the build it left before the reload
		expect(marker).toBe('OLD');
		expect(location.pathname).toBe('/next');
		expect(history.length).toBe(entries + 1);
		expect(router.current.path).toBe('/');
		expect(el.querySelector('.home')).not.toBeNull();
	});

	it('rewrites the entry for a replace, adding none', async () => {
		const { router } = await boot(table);
		const entries = history.length;

		await router.replace('/next');
		await tick();

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/next');
		expect(history.length).toBe(entries);
	});

	it('reloads the entry a pop landed on', async () => {
		const { router } = await boot(table);
		const entries = history.length;

		await popTo('/other');

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/other');
		expect(history.length).toBe(entries);
		expect(router.current.path).toBe('/');
	});

	it('gives a guard redirect its verb: one entry for a push, the denied URL never', async () => {
		const { router } = await boot(table);
		const entries = history.length;

		expect((await router.push('/old')).ok).toBe(false);
		await tick();

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/next');
		expect(history.length).toBe(entries + 1);
	});

	it('a pop’s guard redirect rewrites the popped entry', async () => {
		const { router } = await boot(table);
		const entries = history.length;

		await popTo('/old');

		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/next');
		expect(history.length).toBe(entries);
		expect(router.current.path).toBe('/');
	});

	it('asks for the file under the router base', async () => {
		history.replaceState({}, '', '/app');
		await (await boot(table, { base: '/app' })).router.push('/next');
		await tick();

		expect(fetchMock).toHaveBeenCalledWith('/app/puzzle-build.json', { cache: 'no-store' });
		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/app/next');
	});

	it('asks under the base, not the locale prefix, with prefix routing', async () => {
		history.replaceState({}, '', '/es');
		const { router } = await boot(table, { locale: 'es', defaultLocale: 'en', locales: ['en', 'es'] });

		await router.push('/next');
		await tick();

		expect(fetchMock).toHaveBeenCalledWith('/puzzle-build.json', { cache: 'no-store' });
		expect(location.pathname).toBe('/es/next');
	});

	it('asks beside the document and writes the fragment in hash mode', async () => {
		await (await boot(table, { mode: hashRouter() })).router.push('/next');
		await tick();

		expect(fetchMock).toHaveBeenCalledWith('puzzle-build.json', { cache: 'no-store' });
		// assigning a hash URL would load no document, so this is a reload too
		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/');
		expect(location.hash).toBe('#/next');
	});

	// a heuristic-cached shell, or a first load that raced a deploy
	it.each(['/next', '/old'])('navigation #0 to %s reloads too, rewriting its entry', async (path) => {
		history.replaceState({}, '', path);
		const entries = history.length;
		const { router } = await boot(table);
		await tick();

		expect(errors).toHaveLength(1);
		expect(router.current).toBeNull();
		expect(reloads()).toBe(1);
		expect(location.pathname).toBe('/next');
		expect(history.length).toBe(entries);
	});

	it('a later deploy or a rollback reloads a tab that reloaded before', async () => {
		sessionStorage.puzzleBuild = 'OLD';
		documentBuild('NEW');
		serve({ id: 'OLD' });
		await (await boot(table)).router.push('/next');
		await tick();

		expect(reloads()).toBe(1);
		expect(sessionStorage.puzzleBuild).toBe('NEW');
	});
});

describe('anything else stays put, as a failed load always has', () => {
	const stays = async (setup) => {
		const { router } = await boot(table);
		setup?.();

		expect((await router.push('/next')).reason).toBe('error');
		await popTo('/other');

		expect(reloads()).toBe(0);
		// the pop's URL is put back, and the push never moved it
		expect(location.pathname).toBe('/');
		expect(router.current.path).toBe('/');
		expect(errors).toHaveLength(2);
	};

	it('the same build: a missing chunk in this deploy, or a mistake in the app', async () => {
		serve({ id: 'OLD' });
		await stays();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('a failed request, offline included', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
		await stays();
	});

	it('a body that is not JSON, like a host’s HTML 404 or its shell', async () => {
		serve(new SyntaxError('Unexpected token <'));
		await stays();
	});

	it('JSON that is not the build file', async () => {
		serve({ error: 'not found' });
		await stays();
	});

	it('a document with no id, and then no request at all', async () => {
		documentBuild(null);
		await stays();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('a navigation that took over while the check was out', async () => {
		let answer;
		fetchMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
		const { router } = await boot([...table, { path: '/fast', view: lazy(async () => LazyView) }]);

		await router.push('/next');
		expect((await router.push('/fast')).ok).toBe(true);
		answer({ json: async () => ({ id: 'NEW' }) });
		await tick();

		expect(reloads()).toBe(0);
		expect(location.pathname).toBe('/fast');
		expect(sessionStorage.puzzleBuild).toBeUndefined();
	});

	it('a failure superseded before it landed makes no difference either', async () => {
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
		await tick();

		expect(reloads()).toBe(0);
		expect(location.pathname).toBe('/fast');
	});

	it('the build this tab reloaded away from: a stale shell, and then no request', async () => {
		sessionStorage.puzzleBuild = 'OLD';
		await stays();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('storage that throws, and then no request', async () => {
		vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
			throw new DOMException('denied', 'SecurityError');
		});
		await stays();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('memory mode, which has no document URL', async () => {
		const { router } = await boot(table, { mode: memoryRouter() });

		expect((await router.push('/next')).reason).toBe('error');
		await tick();

		expect(fetchMock).not.toHaveBeenCalled();
		expect(router.current.path).toBe('/');
	});

	it('a failed prefetch is silent and makes no check, and the click after it loads', async () => {
		let attempt = 0;
		const { router, el } = await boot([
			{ path: '/', view: HomeView },
			{ path: '/next', view: lazy(() => (++attempt === 1 ? gone() : Promise.resolve(LazyView))) },
		]);

		expect(await router.prefetch('/next')).toBe(false);
		expect(errors).toHaveLength(0);
		expect(fetchMock).not.toHaveBeenCalled();

		expect((await router.push('/next')).ok).toBe(true);
		expect(attempt).toBe(2);
		expect(el.querySelector('.lazy')).not.toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
