/// <reference path="../puzzle-env.d.ts" />

/**
 * Type-only consumer fixture (`npm run test:types`).
 *
 * Imports from the PUBLIC package root ('@magic-spells/puzzle') and the
 * '@magic-spells/puzzle/morph', '/ssg', '/static', '/fixtures', '/testing' and '/vitest' subpaths
 * exactly as an app authored with `<script lang="ts">` would. The package is
 * NOT installed in this repo, so the fixture tsconfig maps the specifiers at
 * ../types via `paths` — this still type-checks the real exported declaration
 * surface + its exports wiring.
 *
 * Nothing here runs. `tsc --noEmit --strict` failing is the whole test: it
 * guards that the declared surface stays usable (and catches a declaration that
 * silently drifts from the runtime).
 */

import {
	PuzzleApp,
	PuzzleView,
	PuzzleModel,
	Puzzle,
	PuzzleValidationError,
	ViewNode,
	SNIPPET_TAG,
	displayValue,
	lazy,
} from '@magic-spells/puzzle';
import type {
	DataInput,
	PuzzleAppConfig,
	Route,
	RouteSnapshot,
	GuardFn,
	ScrollPosition,
	Formatter,
	ValidationResult,
	MorphHandler,
	BeforeRequestHook,
	AdapterRequestContext,
	AdapterMock,
	AdapterMockRequest,
	AdapterMockResult,
	ModelAdapter,
	FocusBehavior,
	PuzzleErrorInfo,
	PuzzleErrorViewProps,
	LazyView,
	PuzzleViewConstructor,
	PuzzleI18n,
	PuzzleLocale,
	LinkOptions,
	LibraryFunctions,
	DatePreset,
	StaticPathsContext,
	StaticPathsEntry,
	StaticPathsFn,
	NavigationResult,
	NamedRouteTarget,
	RouteTarget,
	RouteView,
	RouteAgent,
	PrevViewState,
	FindManyResult,
} from '@magic-spells/puzzle';
import { adapter, PuzzleAdapterError } from '@magic-spells/puzzle/adapter';
import type {
	AdapterCapability,
	AdapterConfig,
	AdapterDefaultContext,
	AdapterDefaults,
	AdapterFetch,
	AdapterLoadManyResult,
	AdapterRecord,
	SyncStatus,
	WritePromise,
} from '@magic-spells/puzzle/adapter';
import { installFixtures, DEFAULT_FIXTURE_SEED } from '@magic-spells/puzzle/fixtures';
import type { FixturesConfig } from '@magic-spells/puzzle/fixtures';
import { hashRouter, memoryRouter } from '@magic-spells/puzzle/router-modes';
import type { RouterMode } from '@magic-spells/puzzle/router-modes';
import { createForm } from '@magic-spells/puzzle/forms';
import type { PuzzleForm, FormOptions } from '@magic-spells/puzzle/forms';
import { enableMorph } from '@magic-spells/puzzle/morph';
import type { MorphEngine } from '@magic-spells/puzzle/morph';
import {
	prerender,
	injectShell,
	injectStaticShell,
	enumerateRoutes,
} from '@magic-spells/puzzle/ssg';
import type {
	PrerenderResult,
	PrerenderedPage,
	PrerenderToDirResult,
	ResolvedRouteHead,
	RouteEntry,
} from '@magic-spells/puzzle/ssg';
import { mountStatic } from '@magic-spells/puzzle/static';
import type { MountStaticOptions, StaticRoute } from '@magic-spells/puzzle/static';
import { createTestApp, measureRenders, mountView, type } from '@magic-spells/puzzle/testing';
import type { RenderProfile } from '@magic-spells/puzzle/testing';
import { puzzle } from '@magic-spells/puzzle/vitest';
import type { PuzzleVitePlugin } from '@magic-spells/puzzle/vitest';
import ImportedView from './views/Imported.pzl';

const renderedNull: string = displayValue(null);
const renderedNamedValue: string = displayValue(0, 'count');
// A list prints its items joined by `sep` (the attribute-value path).
const renderedList: string = displayValue(['a', false, 'b'], 0, ' ');
const viewFence: Promise<void> = new PuzzleView().renderTick();
// @ts-expect-error renderTick has no options; app.idle owns the timeout surface
new PuzzleView().renderTick({ timeout: 1 });
const generatedSnippetNode = new ViewNode(SNIPPET_TAG, {
	fits: 'row',
	params: ['item'],
	fn: (s: { a: { item: unknown } }) => [s.a.item],
});
const snippetTag: string = SNIPPET_TAG;
const isGeneratedSnippet: boolean = generatedSnippetNode.isSnippet;
void renderedNull;
void renderedNamedValue;
void renderedList;
void snippetTag;
void isGeneratedSnippet;

// ---------------------------------------------------------------------------
// PuzzleModel + schema builders (§7, §20–§22)
// ---------------------------------------------------------------------------

class Todo extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		title: Puzzle.string().required('Title is required').min(1, 'Too short').max(280),
		priority: Puzzle.number().default(0),
		status: Puzzle.string().oneOf(['open', 'done'], 'bad status').default('open'),
		done: Puzzle.boolean().default(false),
		createdAt: Puzzle.date().default(() => new Date()),
		tags: Puzzle.array().validate((v) => Array.isArray(v)),
		author: Puzzle.belongsTo('user'),
		comments: Puzzle.hasMany('comment', { key: 'todoId' }),
	};

	static adapter = { endpoint: '/todos' };

	// Instance getter works because records ARE model instances (§7).
	get label(): string {
		return `${this.title} (${this.priority})`;
	}
}

// D158: endpoint is optional when every invoked verb is author-defined. This
// fully custom adapter intentionally uses global fetch, which is also legal
// (and deliberately bypasses beforeRequest plus fixture interception).
class FullyCustomPost extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		title: Puzzle.string().required(),
	};

	static adapter: AdapterConfig<FullyCustomPost> = {
		async loadMany() {
			const response = await fetch('/custom/posts');
			return (await response.json()).items as AdapterRecord[];
		},
		async loadOne(_fetch, id) {
			const response = await fetch(`/custom/posts/${id}`);
			return (await response.json()).item as AdapterRecord;
		},
		async create(_fetch, record) {
			const response = await fetch('/custom/posts', {
				method: 'POST',
				body: JSON.stringify(record.toJSON()),
			});
			return (await response.json()) as AdapterRecord;
		},
		async update(_fetch, record) {
			return record.toJSON();
		},
		async delete(_fetch, record) {
			await fetch(`/custom/posts/${record.id}`, { method: 'DELETE' });
		},
	};
}

// The fixtures mock block is a first-class adapter key on the /adapter subpath
// type too, not just the base ModelAdapter interface.
const mockedAdapterConfig: AdapterConfig<Todo> = {
	endpoint: '/todos',
	mock: { data: [{ id: '1', title: 'seeded' }], failRate: 0 },
};
void mockedAdapterConfig;

const publishingAdapter = {
	endpoint: '/todos',
	publish: (fetch: AdapterFetch, id: string) =>
		fetch(`/todos/${id}/publish`, { method: 'PATCH' }),
} satisfies AdapterConfig<Todo> & {
	publish(fetch: AdapterFetch, id: string): Promise<Response>;
};

// static + instance validate() both return a ValidationResult.
const staticResult: ValidationResult = Todo.validate({ title: 'x' });
const okFlag: boolean = staticResult.valid;
const firstErr = staticResult.errors[0];
const errShape: { field: string; rule: string; message: string } | undefined = firstErr;
// options.fields narrows the check to the named fields (mutable or readonly arrays).
const partialResult: ValidationResult = Todo.validate({ title: 'x' }, { fields: ['title'] });
const readonlyFields = ['title'] as const;
Todo.validate({}, { fields: readonlyFields });
Todo.validate({}, {});
// @ts-expect-error fields is a list of field names, not a single name
Todo.validate({}, { fields: 'title' });

// ---------------------------------------------------------------------------
// PuzzleView subclass: data / events / animations / memo (§4, §12, §32)
// ---------------------------------------------------------------------------

class TodoListView extends PuzzleView {
	// Colocated per-view transition override (v1.30, D65) — a plain class field.
	transitionMode: 'sequential' | 'overlap' = 'overlap';

	animations = {
		in: {
			from: { opacity: 0, transform: 'translateY(12px)' },
			to: { opacity: 1, transform: 'translateY(0)' },
			duration: 260,
			easing: 'ease-out',
			delay: 0,
		},
		out: {
			from: { opacity: 1 },
			to: { opacity: 0 },
			duration: 180,
		},
	};

	events = {
		addTodo: (event?: Event) => {
			event?.preventDefault();
			const title = this.getData<{ draft: string }>().draft;
			// store is reachable via ctx; createRecord returns a record (any).
			this.ctx.store.createRecord('todo', { title });
			this.setState('draft', '');
		},
		selectAll: () => this.setState({ filter: 'all', selectedId: null }),
		// getState() reads the state layer alone, typed by the caller like getData().
		clearIfAll: () => {
			if (this.getState<{ filter: string }>().filter === 'all') this.setState('draft', '');
		},
		// `@click={ rename(todo.id, draft) }`: a handler takes the call's arguments.
		rename: (id: string, title: string) => this.ctx.store.findOne('todo', id)?.update({ title }),
	};

	async data({ params, props }: DataInput): Promise<object> {
		const id = params.id ?? props?.id;
		const todo = await this.ctx.store.findOne('todo', id);
		const todos = this.ctx.store.findMany('todo', { filter: (t) => !t.done });

		// memo(): reference-stable derived array under shallowEqual (§32, D64).
		const openTitles = this.memo<string[]>('openTitles', [todos.length], () =>
			todos.map((t: any) => t.title)
		);

		// route snapshot readable in the pre-commit gate (v1.15, D47).
		const snap: RouteSnapshot | null = this.route;
		const routeName = snap?.route.name;

		// parsed URL state on the snapshot (v1.49, D83).
		const pathname: string | undefined = snap?.pathname;
		const hash: string | undefined = snap?.hash;
		const q: string | readonly string[] | undefined = snap?.query.tag;
		if (typeof q !== 'string' && q !== undefined) {
			// repeated keys narrow to the readonly array branch.
			const first: string | undefined = q[0];
			void first;
		}
		void pathname;
		void hash;

		return { todo, todos, openTitles, routeName, draft: '', filter: 'all', selectedId: null };
	}

	mounted(): void {
		const { idle } = this.ctx;
		const quiet: Promise<boolean> = idle({ timeout: 500 });
		void quiet;
		// @ts-expect-error the idle timeout is milliseconds
		idle({ timeout: '500' });
		const Model = this.ctx.store.modelFor('todo');
		const primaryKey: string = Model.primaryKey();
		const modelClass: typeof PuzzleModel = Model;
		const defaultKey: string = PuzzleModel.primaryKey();
		// @ts-expect-error modelFor takes a registry type name
		this.ctx.store.modelFor(7);
		// @ts-expect-error primaryKey returns the field name
		const numericKey: number = Model.primaryKey();
		void [primaryKey, modelClass, defaultKey, numericKey];
		// router is on ctx; push/go/replace are path-shaped in all modes.
		this.ctx.router.push('/todos');
		this.ctx.router.replace('/todos?tab=2'); // v1.49, D83
		this.ctx.router.go(-1);
		// prefetch loads a lazy route's code and resolves a boolean (D195).
		void this.ctx.router.prefetch('/settings').then((loaded: boolean) => loaded);
		// @ts-expect-error prefetch takes a path or a named target
		void this.ctx.router.prefetch(42);
		// named targets (D196): push, replace, url and prefetch take { name, params?, query?, hash? }.
		const albumTarget: NamedRouteTarget = { name: 'album', params: { id: 7 }, query: { tab: 'tracks', tag: ['a', 'b'] }, hash: 'credits' };
		const anyTarget: RouteTarget = albumTarget;
		this.ctx.router.push(albumTarget);
		this.ctx.router.replace({ name: 'settings' });
		void this.ctx.router.prefetch({ name: 'settings' });
		const albumHref: string = this.ctx.router.url(anyTarget, { locale: 'es' });
		void albumHref;
		// @ts-expect-error a named target needs its name.
		this.ctx.router.push({ params: { id: 7 } });
		// @ts-expect-error params are strings or numbers.
		this.ctx.router.push({ name: 'album', params: { id: { nested: true } } });
		// @ts-expect-error the key is params, not param.
		this.ctx.router.push({ name: 'album', param: { id: 7 } });
		// push/replace resolve a NavigationResult (D182), narrowed on `ok`.
		void this.ctx.router.push('/about').then((result: NavigationResult) => {
			if (result.ok) {
				const landed: RouteSnapshot = result.route;
				const from: string | undefined = result.redirectedFrom;
				const catchAll: true | undefined = result.catchAll;
				void catchAll;
				void landed;
				void from;
			} else {
				const reason: 'blocked' | 'superseded' | 'not-found' | 'error' = result.reason;
				const error: unknown = result.error;
				void reason;
				void error;
			}
		});

		// element is Element | Comment | null (the anchor Comment during async data()).
		const node: Element | Comment | null = this.element;
		if (node && node.nodeType === Node.ELEMENT_NODE) {
			// narrowing to Element works from the union.
			(node as Element).getAttribute('id');
		}
		// isDestroyed liveness getter (constellation/doc/DOC-VIEW-LIFECYCLE.md §3).
		const gone: boolean = this.isDestroyed;
		void gone;
	}
}

// ---------------------------------------------------------------------------
// Routes + scroll behavior + formatters
// ---------------------------------------------------------------------------

const requireAuth: GuardFn = ({ to, from, ctx }) => {
	const sessions = ctx.store.findMany('session');
	if (from?.pathname === '/login' || sessions.length > 0) return true;
	return '/login?redirect=' + encodeURIComponent(to.path);
};

// a guard may redirect to a named target (D196).
const requireAccount: GuardFn = ({ to }) => ({ name: 'login', query: { redirect: to.path } });
void requireAccount;

const requireAdmin: GuardFn = async ({ ctx }) => {
	await Promise.resolve();
	return ctx.store.findMany('admin').length > 0;
};

const routes: Route[] = [
	{
		path: '/',
		name: 'home',
		view: TodoListView,
		// Reserved head fields (v1.50, D84): static strings, plus custom keys.
		meta: {
			title: 'Todos',
			description: 'All the todos',
			canonical: 'https://example.com/',
			socialImage: 'https://example.com/og.png',
			section: 'app',
		},
		// per-route transition override (v1.30, D65) — Route allows extra keys.
		transitionMode: 'overlap',
	},
	{
		path: '/todos/:id',
		name: 'todo',
		view: TodoListView,
		// `null` explicitly suppresses an inherited head value (D84).
		meta: { title: null, description: null },
		guard: requireAuth,
		children: [{ path: 'edit', name: 'todo-edit', view: TodoListView, guard: requireAdmin }],
	},
	{
		path: '/products',
		view: TodoListView,
		// D177: title and description may be translation references.
		meta: { title: { t: 'products.title' }, description: { t: 'products.description' } },
	},
	{
		path: '/files',
		view: TodoListView,
		// canonical and socialImage are URLs: strings only.
		// @ts-expect-error a translation reference is not a canonical URL
		meta: { canonical: { t: 'files.url' } },
	},
];

// D183: the top-level `agent` field hides (false) or names and describes a route.
routes.push(
	{ path: '/admin', view: TodoListView, agent: false, children: [
		{ path: 'help', view: TodoListView, agent: { name: 'admin-help', about: 'Admin help' } },
	] },
	{ path: '/inbox', view: TodoListView, agent: { name: 'inbox' } },
	// Extra keys pass through to router.views consumers.
	{ path: '/reports', view: TodoListView, agent: { name: 'reports', about: 'Reports', states: ['weekly'] } }
);
// @ts-expect-error agent is false or an object with a string name
routes.push({ path: '/bad-agent', view: TodoListView, agent: true });
// @ts-expect-error an agent object needs a name
routes.push({ path: '/no-name', view: TodoListView, agent: { about: 'x' } });

function readViews(router: import('@magic-spells/puzzle').Router): void {
	const views: readonly RouteView[] = router.views;
	for (const v of views) {
		const path: string = v.path;
		const params: readonly string[] = v.params;
		const name: string | undefined = v.name;
		const title: string | { t: string } | undefined = v.title;
		const agent: RouteAgent | undefined = v.agent;
		const listed = agent !== false && agent !== undefined ? agent.name + (agent.about ?? '') : null;
		const leaf: Route = v.chain[v.chain.length - 1];
		void [path, params, name, title, listed, leaf, v.meta?.title];
	}
	// @ts-expect-error views is read-only
	router.views = [];
	// @ts-expect-error entries are frozen
	views[0].path = '/x';
}
void readViews;

// D163: lazy route views/layouts are explicit branded markers. A loader may
// resolve to a class directly or to the module-namespace shape import() returns.
const lazyClass: LazyView = lazy(async () => TodoListView);
const lazyNamespace: LazyView = lazy(async () => ({ default: TodoListView }));
const lazyConstructor: PuzzleViewConstructor = TodoListView;
void lazyConstructor;
routes.push({ path: '/lazy', view: lazyClass, layout: lazyNamespace });

// A bare loader never occupies a view position — lazy() is the explicit API.
// @ts-expect-error a loader function is not a PuzzleView constructor or LazyView.
routes.push({ path: '/bare-loader', view: async () => TodoListView });

// D179: staticPaths lists a :param route's build-time pages — an array, a
// (sync or async) function of the build facade, or a model name.
const listPosts: StaticPathsFn = async ({ store, config, locale }: StaticPathsContext) => {
	const entries: StaticPathsEntry[] = store.findMany('todo').map((todo) => ({ slug: String(todo.id) }));
	void [config.routes, locale?.toUpperCase()];
	return entries;
};
routes.push(
	{ path: '/blog/:slug', view: TodoListView, staticPaths: listPosts },
	{ path: '/tags/:tag', view: TodoListView, staticPaths: [{ tag: 'news' }, { tag: 7 }] },
	{ path: '/notes/:id', view: TodoListView, staticPaths: () => [{ id: 'n1' }] },
	{ path: '/todo/:id', view: TodoListView, staticPaths: 'todo' }
);
// @ts-expect-error a staticPaths value is a string or a number, not an object
routes.push({ path: '/bad/:id', view: TodoListView, staticPaths: [{ id: { nested: true } }] });

// The marker brand cannot be forged by a structural look-alike.
// @ts-expect-error only lazy() produces LazyView.
const forgedLazy: LazyView = {};
void forgedLazy;

// A module namespace must carry the route class as its default export.
// @ts-expect-error named-only modules do not satisfy the lazy loader contract.
lazy(async () => ({ NamedView: TodoListView }));

const upcase: Formatter = (s: unknown) => String(s).toUpperCase();

const scrollBehavior = (
	to: RouteSnapshot,
	from: RouteSnapshot | null,
	saved: ScrollPosition | null
): ScrollPosition | null => {
	if (saved) return saved;
	if (from && to.path === from.path) return null;
	return { x: 0, y: 0 };
};

// Router focus behavior (v1.56, D93): return an element to focus after the
// committed navigation, or a falsy value to leave focus alone for that one.
const focusBehavior: FocusBehavior = (to, from) => {
	if (from && to.pathname === from.pathname) return null;
	return document.querySelector('h1');
};

// ---------------------------------------------------------------------------
// PuzzleApp config: all three lifecycle hooks + routerMode/scrollBehavior/transitionMode
// ---------------------------------------------------------------------------

// Adapter request hook (v1.55, D91): both documented shapes type-check — mutate
// the init in place, or return a replacement.
const attachAuth: BeforeRequestHook = (init, context) => {
	const where: AdapterRequestContext = context;
	void `${where.type} ${where.method} ${where.url}`;
	init.headers = { ...(init.headers as Record<string, string>), Authorization: 'Bearer t' };
};

const replaceInit: BeforeRequestHook = (init) => ({ ...init, credentials: 'include' });
void replaceInit;

const appDefaults: AdapterDefaults = {
	async loadMany(fetch, _options, { type, endpoint }: AdapterDefaultContext) {
		const response = await fetch(`${endpoint}?type=${type}`);
		return (await response.json()).data as AdapterRecord[];
	},
	loadOne: (fetch, id, { endpoint }) => fetch(`${endpoint}/${id}`),
};
const configuredAdapter: AdapterCapability = adapter.defaults(appDefaults);

// @ts-expect-error app defaults are deliberately limited to the five framework verbs.
adapter.defaults({ publish: (_fetch: AdapterFetch) => Promise.resolve() });

class AppErrorView extends PuzzleView {
	data({ props }: DataInput<PuzzleErrorViewProps>) {
		props.retry();
		return { message: String(props.error), phase: props.info.phase };
	}
}

const config: PuzzleAppConfig = {
	target: '#app',
	routes,
	models: { todo: Todo },
	adapter,
	functions: { upcase },
	apiURL: '',
	beforeRequest: attachAuth,
	// Path routing is the default and needs no `routerMode`; the opt-in modes
	// are imported factories (D159), and the handle they produce is opaque.
	routerBase: '/app',
	transitionMode: 'sequential',
	// link prefetch of lazy route code is on by default (D195).
	prefetch: false,
	scrollBehavior,
	focusBehavior,
	errorView: AppErrorView,
	async beforeMount(app) {
		// `this` is the PuzzleApp; store is live and awaited before nav #0 (§34).
		const self: PuzzleApp = this;
		await self.store.loadMany('todo');
		app.store.createRecord('todo', { title: 'seeded' });
	},
	mounted(app) {
		app.router?.push('/');
	},
	beforeUnmount(app) {
		void app.store.findMany('todo');
		// D184: both observe forms return a stop function; flush() is core public.
		const stopAll: () => void = app.store.observe('todo', () => {});
		const stopOne: () => void = app.store.observe('todo', 7, async () => {});
		stopAll();
		stopOne();
		app.store.flush();
		// @ts-expect-error observe needs a callback
		app.store.observe('todo', 7);
	},
	onError(error, info) {
		const typedInfo: PuzzleErrorInfo = info;
		// Every phase literal the runtime funnels must be assignable to the public
		// union — the list the reportError call sites actually emit. A phase added to
		// the runtime without a matching member here fails this file.
		const emittedPhases: PuzzleErrorInfo['phase'][] = [
			'mount',
			'refresh',
			'render',
			'bind',
			'submit',
			'enter',
			'leave',
			'unmount',
			'navigation',
			'transition',
			'app-mount',
			'app-unmount',
			'error-view',
		];
		void [error, typedInfo.phase, typedInfo.view, typedInfo.route, emittedPhases];
	},
};

const adapterCapability: AdapterCapability = adapter;
const configuredApp = new PuzzleApp({ target: '#app', routes, adapter: configuredAdapter });
type RawAdapterAccepted = { endpoint: string } extends NonNullable<
	PuzzleAppConfig['adapter']
>
	? true
	: false;
const rawAdapterAccepted: RawAdapterAccepted = false;
void [adapterCapability, configuredApp, rawAdapterAccepted];

const app = new PuzzleApp(config);

const restAdapter = app.store.adapter<typeof Todo.adapter>('todo');
const restLoad = restAdapter.loadMany({ page: 2, limit: 20 });
const customAdapter = app.store.adapter<typeof publishingAdapter>('todo');
const publishResult: Promise<Response> = customAdapter.publish('server-1');
const noEndpointAdapter = app.store.adapter<typeof FullyCustomPost.adapter>('post');
void noEndpointAdapter.loadMany?.();
void app.store.loadMany('todo', { page: 2, limit: 20 });
void [restLoad, publishResult];

// D193: server queries, invalidation and write status
const page: FindManyResult = app.store.findMany('todo', { query: { page: 2, tags: ['a', 'b'], q: null } });
const nextPage: unknown = page.meta?.nextPage;
// @ts-expect-error a query value is a string, number, boolean or an array of those
app.store.findMany('todo', { query: { since: new Date() } });
app.store.invalidate('todo');
app.store.invalidate('todo', 7);
app.store.invalidate('todo', { query: { page: 2 } });
// @ts-expect-error invalidate takes an id or { query }
app.store.invalidate('todo', true);
const firstTodo = app.store.findOne('todo', 1) as Todo;
const status: SyncStatus = app.store.syncStatus(firstTodo);
const pendingVerb: 'save' | 'delete' | null = status.pending;
const saving: WritePromise<Todo> = firstTodo.save();
const savingPending: boolean = saving.pending;
const deleting: WritePromise<PuzzleModel> = app.store.deleteRecord(firstTodo);
const loadManyResult: AdapterLoadManyResult = { records: [{ id: 1 }], meta: { nextCursor: 'x' } };
void [nextPage, pendingVerb, savingPending, deleting, loadManyResult];

// ---------------------------------------------------------------------------
// router-modes subpath: the two opt-in mode factories (D159)
// ---------------------------------------------------------------------------

// Both factories produce the same opaque handle, and it is what `routerMode`
// accepts — a mode string no longer type-checks.
const hashMode: RouterMode = hashRouter();
const memoryMode: RouterMode = memoryRouter({ initialPath: '/about' });
void memoryRouter(); // options are optional; initialPath defaults to '/'

// A mode is only ever a factory's return value. A hand-written descriptor has
// the right shape but cannot build the instance the Router needs, so the brand
// rejects it at compile time rather than at `new Router(...)`.
// @ts-expect-error a structural look-alike is not a RouterMode.
const forgedMode: RouterMode = { name: 'hash', create: () => ({}) };
void forgedMode;

const hashApp = new PuzzleApp({ target: '#app', routes, routerMode: hashMode });
const memoryApp = new PuzzleApp({
	target: '#app',
	routes,
	routerMode: memoryMode,
	routerBase: '/app', // still accepted alongside a mode (inert in memory)
});
void [hashApp, memoryApp];

// mount() resolves to the app; store/router usable after.
app.mount().then((mounted) => {
	const todos = mounted.store.findMany('todo', { filter: (t) => !t.done });
	const seeded = mounted.store.createRecord('todo', { title: 'a' });
	mounted.store.upsert('todo', { id: 'server-1', title: 'server' });
	void mounted.store.loadOne('todo', 'server-1');
	void mounted.store.request('todo', '/server-1/archive', { method: 'POST' });
	void seeded.save();
	void seeded.delete();
	mounted.router?.push('/todos');
	mounted.router?.go(1);
	return todos.length;
});

// ---------------------------------------------------------------------------
// fixtures subpath: installFixtures() attaches seed()/resetFixtureSeed() (D98)
// ---------------------------------------------------------------------------

const fixturesConfig: FixturesConfig = {
	seed: 1234,
	mock: { todo: { data: [{ id: '1', title: 'a' }], latency: [200, 600], failRate: 0.25 } },
	async setup(setupApp) {
		const self: PuzzleApp = this;
		self.store.seed('todo', 3);
		setupApp.store.seed('todo', [{ title: 'pinned' }]);
	},
};

const uninstallFixtures: () => void = installFixtures(fixturesConfig);

const fixtures: any[] = app.store.seed('todo', 5);
const withOverrides: any[] = app.store.seed('todo', 3, { done: false });
const explicitShapes: any[] = app.store.seed('todo', [{ title: 'a' }, { title: 'b' }]);
app.store.resetFixtureSeed();
app.store.resetFixtureSeed(1234);
uninstallFixtures();
void [fixtures, withOverrides, explicitShapes, DEFAULT_FIXTURE_SEED];

const mockBlock: AdapterMock = { data: [{ id: '1' }], latency: 400, failRate: 0.25 };
void mockBlock;

class MockedTodo extends PuzzleModel {
	static schema = { id: Puzzle.string().primary(), title: Puzzle.string().required() };
	static adapter: ModelAdapter = {
		endpoint: '/todos',
		mock: {
			data: [{ id: '1', title: 'seeded' }],
			latency: [200, 600],
			failRate: 0,
			fail: false,
			handler({ method, path, body, collection }: AdapterMockRequest): AdapterMockResult | null {
				if (method !== 'POST' || !path.endsWith('/archive')) return null;
				void body;
				return { status: 200, body: { archived: collection.size } };
			},
		},
	};
}
void MockedTodo;

// ---------------------------------------------------------------------------
// morph subpath: enableMorph returns a MorphEngine; handler shape is structural
// ---------------------------------------------------------------------------

const engine: MorphEngine = enableMorph(app, { attribute: 'data-puzzle-morph', friction: 0.8 });
const engineState: string = engine.state;
void engineState;

const handler: MorphHandler = {
	enter(el, meta) {
		void el;
		void meta.initial;
	},
	leave(el) {
		void el;
		return engine.hide();
	},
};
app.setMorphHandler(handler);
app.setMorphHandler(null);

// ---------------------------------------------------------------------------
// ssg subpath: prerendered pages carry the resolved head (v1.50, D84);
// injectShell accepts it.
// ---------------------------------------------------------------------------

prerender(config).then((result: PrerenderResult) => {
	const page = result.pages[0];
	// `head` is per-field string|null (ResolvedRouteHead), or null for prerender:false.
	const head: ResolvedRouteHead | null = page.head;
	if (head) {
		const description: string | null = head.description;
		const canonical: string | null = head.canonical;
		void description;
		void canonical;
	}
	// head is optional on injectShell.
	return injectShell('<html><head></head><body><div id="app"></div></body></html>', {
		targetId: 'app',
		content: page.html ?? '',
		head,
		// The build's locale island (D175), inserted before `</body>`.
		island: '',
	});
});

// ---------------------------------------------------------------------------
// ssg subpath: static-mode (D81) surface — the per-page capture fields on
// PrerenderedPage, the exported route enumeration, and the static shell surgery.
// ---------------------------------------------------------------------------

// enumerateRoutes flattens the tree to one entry per leaf (the drift-guard export).
const entries: RouteEntry[] = enumerateRoutes(routes);
const leaf = entries[0];
const leafPath: string = leaf.fullPath;
const leafChain: any[] = leaf.chain;
const leafLayout: any | null = leaf.layout;
void [leafPath, leafChain, leafLayout];

declare const staticSummary: PrerenderToDirResult;
const summaryHasAdapter: boolean | undefined = staticSummary.hasAdapter;
void summaryHasAdapter;

prerender(config, { mode: 'static' }).then((result: PrerenderResult) => {
	const page: PrerenderedPage = result.pages[0];
	// The three static-mode-only capture fields (all optional — absent in hybrid).
	const islandData: Record<string, any[]> | undefined = page.data;
	const modules: { views: string[]; layout: string | null } | undefined = page.modules;
	const pageRoute: object | undefined = page.route;
	const firstViewModule: string | undefined = modules?.views[0];
	void [firstViewModule, pageRoute];

	// Static shell surgery takes the data island + slug, plus the normalized
	// `base` prefix for a sub-path deploy.
	const shell = '<html><head><title>x</title></head><body><div id="app"></div></body></html>';
	return injectStaticShell(shell, {
		targetId: 'app',
		content: page.html,
		head: page.head,
		slug: 'index',
		data: islandData ?? {},
		base: '/app',
		island: '',
	});
});

// ---------------------------------------------------------------------------
// static subpath: the browser kernel for `output: 'static'` (D81). The generated
// per-page entry module calls mountStatic with the summary's serialized route.
// ---------------------------------------------------------------------------

const staticRoute: StaticRoute = {
	path: '/todos/edit',
	params: {},
	chain: [
		{ path: '/todos', name: 'todos' },
		{ path: 'edit', name: 'todo-edit', meta: { title: 'Edit' } },
	],
};

const staticOptions: MountStaticOptions = {
	target: '#app',
	views: [TodoListView, TodoListView],
	layout: null,
	route: staticRoute,
	models: { todo: Todo },
	functions: { upcase },
	apiURL: '',
	adapter,
	// The three options the kernel destructures beyond the summary basics. (A static
	// page carries no `routerMode` at all — D81/D159.)
	storage: window.localStorage,
	routerBase: '/app',
};

mountStatic(staticOptions).then(() => {
	// Also assignable inline (the shape is a plain options bag, not a nominal type).
	return mountStatic({
		target: '#app',
		views: [TodoListView],
		route: { path: '/', params: {}, chain: [{ path: '/' }] },
		storage: window.sessionStorage,
		routerBase: '',
	});
});

// ---------------------------------------------------------------------------
// Testing helpers (D94/D121) — both measureRenders call shapes, plus type()
// ---------------------------------------------------------------------------

async function typeIntoBoundInput(): Promise<void> {
	const view = await mountView(TodoListView, { adapter });
	// Handle form: selector or element, chainable like click().
	await view.type('input.draft', 'hello');
	await (await createTestApp({ routes: [{ path: '/', view: TodoListView }], adapter })).type(
		'input.draft',
		'hello'
	);
	// Free form (D147): the element itself, resolved by the caller.
	const input = view.find('input.draft');
	if (input) await type(input, 'hello');
}
void typeIntoBoundInput;

async function profileRenders(): Promise<void> {
	const view = await mountView(TodoListView);
	// Callback-only form: the handle is optional (the sink is global).
	const bare: Readonly<RenderProfile> = await measureRenders(async () => {
		await view.click('.toggle');
	});
	// Handle + callback form, unchanged.
	const named: Readonly<RenderProfile> = await measureRenders(view, () => {
		view.find('.toggle');
	});
	const app = await createTestApp({ routes: [{ path: '/', view: TodoListView }] });
	const appProfile: Readonly<RenderProfile> = await measureRenders(app, async () => {
		await app.visit('/');
	});
	const renders: number = bare.renders + named.wastedRenders + appProfile.domMutations;
	void renders;
}
void profileRenders;

// ---------------------------------------------------------------------------
// Typed props: PuzzleView<Props> types this.props, data()'s props, afterUpdate's
// prev.props and the testing helpers' props; the default stays `any`.
// ---------------------------------------------------------------------------

interface CardProps {
	title: string;
	open: (event: Event) => void;
}

class Card extends PuzzleView<CardProps> {
	events = {
		open: (event: Event) => this.props.open(event),
		// handlers read what ancestors share through this.shared
		pick: () => this.shared.picker?.set('a'),
	};

	data({ props, shared }: DataInput<CardProps>) {
		// shared is always an object, so a missing sharer destructures to the default
		const { theme = {} } = shared;
		return { heading: props.title, tone: theme.tone };
	}

	// share() takes the same object and returns values and callbacks for nested views
	share({ props }: DataInput<CardProps>) {
		return { title: props.title, open: (event: Event) => props.open(event) };
	}

	afterUpdate(prev: PrevViewState<CardProps>): void {
		// @ts-expect-error prev.props is CardProps, not any
		void prev.props.titel;
	}

	mounted(): void {
		const title: string = this.props.title;
		// @ts-expect-error this.props is CardProps, not any
		void this.props.titel;
		void title;
	}
}

class MismatchedCard extends PuzzleView<CardProps> {
	// @ts-expect-error data()'s props parameter is the view's Props
	data({ props }: DataInput<{ count: number }>) {
		return props;
	}

	// @ts-expect-error afterUpdate's prev.props is the view's Props
	afterUpdate(_prev: PrevViewState<{ count: number }>): void {}
}
void MismatchedCard;

// An untyped view keeps `any` props, and a typed one fills every view position.
class PlainView extends PuzzleView {
	mounted(): void {
		const anything: number = this.props.whatever;
		void anything;
	}
}
const typedConstructor: PuzzleViewConstructor = Card;
const plainPzl: typeof PuzzleView = PlainView;
void [typedConstructor, plainPzl];
routes.push({ path: '/card', view: Card, layout: PlainView });

// puzzle-env.d.ts types a `.pzl` import as an untyped view: its props are `any`.
declare const imported: InstanceType<typeof ImportedView>;
const importedProp: number = imported.props.anything;
void importedProp;
routes.push({ path: '/imported', view: ImportedView });

async function typedPropsTests(open: (event: Event) => void): Promise<void> {
	const card = await mountView(Card, { props: { title: 'Hi', open } });
	await card.setProps({ title: 'Bye', open });
	// @ts-expect-error setProps takes the view's Props
	await card.setProps({ title: 1, open });
	// @ts-expect-error mountView's props are the view's Props
	await mountView(Card, { props: { title: 'Hi' } });
	const plain = await mountView(PlainView, { props: { anything: true } });
	await plain.setProps({ whatever: 1 });
}
void typedPropsTests;

// ---------------------------------------------------------------------------
// Translations (D175)
// ---------------------------------------------------------------------------

// Translation variables are any object value — a data field, a store record, a
// value typed by an interface (which carries no index signature).
interface Profile {
	name: string;
	count: number;
}
declare const profile: Profile;

class LocaleSwitcher extends PuzzleView {
	data() {
		const i18n: PuzzleI18n | undefined = this.ctx.i18n;
		const label: string = i18n ? i18n.t('cart.items', { count: 3 }) : '';
		const welcome: string = i18n ? i18n.t('welcome', profile) : '';
		void welcome;
		const tags: readonly string[] = i18n?.locales.map((entry) => entry.locale) ?? [];
		const switcher: readonly PuzzleLocale[] = i18n?.locales ?? [];
		const first = switcher[0];
		const parts: [string, string, string, boolean] | undefined = first
			? [first.locale, first.label, first.href, first.active]
			: undefined;
		void parts;
		return { label, tags, current: i18n?.locale, fallback: i18n?.defaultLocale };
	}
	choose(tag: string): Promise<void> | undefined {
		return this.ctx.i18n?.setLocale(tag);
	}
}

async function translatedTests(): Promise<void> {
	const strings = { 'cart.items': { one: '{count} item', other: '{count} items' }, greeting: 'Hi' };
	const view = await mountView(LocaleSwitcher, { i18n: { locale: 'en', strings } });
	const app = await createTestApp({
		routes: [{ path: '/', view: LocaleSwitcher }],
		i18n: { locale: 'es', strings: { greeting: 'Hola' } },
	});
	const active: string | undefined = app.app.i18n?.locale;
	void view;
	void active;
}
void translatedTests;

// ---------------------------------------------------------------------------
// Library signatures (D176 §4): each function with the arity it takes, and
// with one argument too many or a required argument missing.
// ---------------------------------------------------------------------------

function libraryCalls(lib: LibraryFunctions, price: number, when: Date, tags: string[]): void {
	const texts: string[] = [
		lib.link('/about'),
		// Locale prefix routing (D177): force a locale, or skip the prefix.
		lib.link('/about', { locale: 'es' }),
		lib.link('/files/cv.pdf', { locale: false }),
		// a named route target (D196), alone or with options.
		lib.link({ name: 'album', params: { id: 7 } }),
		lib.link({ name: 'album', params: { id: 7 } }, { locale: 'es' }),
		lib.t('cart.title'),
		lib.t('cart.items', { count: tags.length }),
		lib.t(404, null),
		// A boolean key converts and looks up, like a number (D175).
		lib.t(true),
		lib.currency(price),
		lib.currency(price, '€', 0),
		lib.percentage(12.5, 1),
		lib.number_with_delimiter(1234.5),
		lib.number_with_delimiter(1234.5, ' '),
		lib.compact_number(3400000),
		lib.pluralize(tags.length, 'tag'),
		lib.pluralize(2, 'person', 'people'),
		lib.date(when),
		lib.date(when, 'long', 'en-US'),
		lib.time(when),
		lib.time(when, 'iso'),
		lib.datetime(when),
		lib.datetime(when, 'short', ['de-DE', 'en']),
		lib.timeago(when),
		lib.truncate('long text', 4),
		lib.truncate('long text', 4, '...'),
		lib.capitalize('iPhone'),
		lib.strip_html('<b>x</b>'),
		lib.strip_newlines('a\nb'),
		lib.escape('<b>'),
		lib.raw('<b>x</b>'),
		lib.newline_to_br('a\nb'),
		lib.json({ b: 1, a: 2 }),
	];
	const numbers: number[] = [lib.round(1.005, 2), lib.round(2.5)];
	const shifted: Date | '' = lib.in_timezone(when, 'Asia/Tokyo');
	const preset: DatePreset = 'medium';
	lib.date(when, preset);

	// @ts-expect-error currency takes (value, symbol?, places?) — four is one too many.
	lib.currency(price, '$', 2, 'extra');
	// @ts-expect-error currency needs the value.
	lib.currency();
	// @ts-expect-error pluralize needs the singular word.
	lib.pluralize(3);
	// @ts-expect-error capitalize takes one argument.
	lib.capitalize('a', 'b');
	// @ts-expect-error truncate takes (value, length?, ellipsis?).
	lib.truncate('a', 1, '…', true);
	// @ts-expect-error an unknown preset.
	lib.date(when, 'fancy');
	// @ts-expect-error time takes (value, preset?, locale?).
	lib.time(when, 'short', 'en', 'extra');
	// @ts-expect-error t takes the key first; the variables are the second argument.
	lib.t({ count: 2 });
	// @ts-expect-error t takes (key, vars?).
	lib.t('key', {}, 'extra');
	// @ts-expect-error round takes (value, places?).
	lib.round(1.5, 0, 'extra');
	// @ts-expect-error round returns a number, not text.
	const roundedText: string = lib.round(1.5);
	// @ts-expect-error json takes one argument.
	lib.json({}, 2);
	// @ts-expect-error link's second argument is { locale }, not a path.
	lib.link('/a', '/b');
	// @ts-expect-error locale is a tag or false, never true.
	lib.link('/a', { locale: true });
	const linkOptions: LinkOptions = { locale: false };
	void linkOptions;
	// @ts-expect-error raw takes one argument.
	lib.raw('<b>', true);
	// @ts-expect-error timeago takes one argument.
	lib.timeago(when, 'short');
	// @ts-expect-error not a library function: sort left with the list formatters.
	lib.sort(tags);
	// @ts-expect-error not a library function: `.toUpperCase()` says it (D176 §4).
	lib.upcase('a');
	// @ts-expect-error not a library function: `.join(', ')` says it (D176 §4).
	lib.join(tags);
	// @ts-expect-error not a library function: `Math.floor()` says it (D176 §4).
	lib.floor(1.8);
	void texts;
	void numbers;
	void shifted;
	void roundedText;
}
void libraryCalls;

// ---------------------------------------------------------------------------
// Error shapes (§20, §22)
// ---------------------------------------------------------------------------

function handle(e: unknown): void {
	if (e instanceof PuzzleValidationError) {
		const fields: string[] = e.errors.map((x) => x.field);
		void fields;
	} else if (e instanceof PuzzleAdapterError) {
		const status: number = e.status;
		const statusText: string | undefined = e.statusText;
		void status;
		void statusText;
	}
}
handle(new PuzzleValidationError([{ field: 'title', rule: 'required', message: 'x' }]));
handle(new PuzzleAdapterError(404, 'Not Found', { detail: 'missing' }));

void okFlag;
void errShape;
void partialResult;
void upcase;

// Config env remains usable without generated types; exact keys are augmentable.
declare global {
	interface ImportMetaEnv {
		readonly API_URL: string;
		readonly BETA: boolean;
		readonly LIMIT: number;
	}
}
const publicAPI: string = import.meta.env.API_URL;
const publicBeta: boolean = import.meta.env.BETA;
const publicLimit: number = import.meta.env.LIMIT;
const undeclaredEnv: string | number | boolean | undefined = import.meta.env.UNDECLARED;
// @ts-expect-error config values are readonly
import.meta.env.API_URL = 'changed';
// @ts-expect-error the env object is readonly
import.meta.env = {};
// @ts-expect-error augmented keys keep their exact types
const wrongEnv: number = import.meta.env.API_URL;

// ---- `@magic-spells/puzzle/forms` (D192) -----------------------------------
class FormPost extends PuzzleModel {
	static schema = { id: Puzzle.string().primary(), title: Puzzle.string().required() };
}
class EditFormPost extends PuzzleView {
	form!: PuzzleForm<{ title: string }>;
	created() {
		const options: FormOptions<{ title: string }> = { fields: ['title'], key: 'post' };
		this.form = createForm<{ title: string }>(this, FormPost, options);
		const title: string = this.form.values.title;
		const message: string | null = this.form.errors.title;
		const flags: boolean[] = [this.form.touched.title, this.form.changed.title, this.form.dirty, this.form.valid, this.form.submitting];
		this.form.set('title', 'next');
		this.form.touch('title');
		// @ts-expect-error a field the form does not declare
		this.form.set('nope', 1);
		const done: Promise<boolean> = this.form.submit(null, (values) => values.title.length);
		const done2: Promise<boolean> = this.form.submit((values) => values.title);
		this.form.reset();
		this.form.reset({ title: 'seed' });
		void [title, message, flags, done, done2];
	}
}
void EditFormPost;
// vitest subpath (D194): the plugin factory takes an optional executable path
const vitestPlugin: PuzzleVitePlugin = puzzle();
const vitestPluginFromSource: PuzzleVitePlugin = puzzle({ bin: '/usr/local/bin/puzzle' });
const vitestPluginName: string = vitestPlugin.name;
// @ts-expect-error bin is a path string
puzzle({ bin: 1 });
