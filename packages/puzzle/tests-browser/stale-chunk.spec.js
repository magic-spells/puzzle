import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// A tab opened before a deploy (D163, D203). The deploy rebuilds the app, so its
// lazy chunk names change and the old ones are gone; a click in the old tab asks
// for a chunk that no longer exists. The router then reads puzzle-build.json, and
// only when it names another build than the page's meta does it finish that
// navigation as a document load of the target, which fetches the new build.
// jsdom loads no documents, so this is the only place the whole round trip runs.
//
// The spec builds a throwaway split app in the OS temp dir with the repo's
// compiler and serves its dist/ itself, the two ways hosts answer for a missing
// file: a 404, or index.html for every unknown path (the import then fails on
// its MIME type). PUZZLE_RUNTIME points the build at this checkout's runtime.

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4176;
const ORIGIN = `http://localhost:${PORT}`;

let appDir;
let binDir;
let bin;
let server;
// '404' answers 404 for a missing file; 'rewrite' answers index.html instead.
let host = '404';
// false drops every request for puzzle-build.json, as a network failure would.
let buildFile = true;
// A copy of an earlier dist/ that a misconfigured edge keeps serving in place of
// the shell and entry; chunks and the build file still come from the origin.
let stale = null;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function lazyView(version) {
	return `<puzzle-view>
  <h1>lazy ${version}</h1>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';

export default class Lazy extends PuzzleView {}
</script>
`;
}

// A deploy: a rebuild with a changed lazy view, so its chunk gets a new name.
// The build swaps dist/ whole, so the previous chunk is gone afterwards.
function deploy(version) {
	writeFileSync(join(appDir, 'app/views/Lazy.pzl'), lazyView(version));
	execFileSync(bin, ['build', appDir, '--mode', 'production'], {
		env: { ...process.env, PUZZLE_RUNTIME: PKG },
		stdio: ['ignore', 'ignore', 'inherit'],
	});
}

function chunks() {
	return readdirSync(join(appDir, 'dist/chunks')).map((name) => join(appDir, 'dist/chunks', name));
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
	appDir = mkdtempSync(join(tmpdir(), 'puzzle-stale-chunk-'));
	binDir = mkdtempSync(join(tmpdir(), 'puzzle-stale-chunk-bin-'));
	mkdirSync(join(appDir, 'app/views'), { recursive: true });
	mkdirSync(join(appDir, 'app/public'), { recursive: true });
	writeFileSync(join(appDir, 'package.json'), '{ "type": "module" }\n');
	writeFileSync(join(appDir, 'puzzle.config.js'), 'export default { build: { splitting: true } };\n');
	writeFileSync(
		join(appDir, 'app/public/index.html'),
		`<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>stale</title></head>
<body>
  <div id="app"></div>
  <script type="module" src="/app.js"></script>
</body>
</html>
`
	);
	writeFileSync(
		join(appDir, 'app/views/Login.pzl'),
		`<puzzle-view>
  <h1>login</h1>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';

export default class Login extends PuzzleView {
  mounted() {
    window.authed = true;
    this.ctx.router.replace('/locked');
  }
}
</script>
`
	);
	writeFileSync(
		join(appDir, 'app/views/Home.pzl'),
		`<puzzle-view>
  <h1>home</h1>
  <a id="path" href="/lazy">path link</a>
  <a id="hash" href="#/lazy">hash link</a>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';

export default class Home extends PuzzleView {
  mounted() {
    if (sessionStorage.onward) this.ctx.router.replace('/lazy');
  }
}
</script>
`
	);
	// ?hash boots the same build in hash mode; a reload keeps the query.
	writeFileSync(
		join(appDir, 'app/app.js'),
		`import { PuzzleApp, lazy } from '@magic-spells/puzzle';
import { hashRouter } from '@magic-spells/puzzle/router-modes';
import Home from './views/Home.pzl';
import Login from './views/Login.pzl';

const app = new PuzzleApp({
  target: '#app',
  routerMode: location.search === '?hash' ? hashRouter() : undefined,
  routes: [
    { path: '/', view: Home },
    { path: '/lazy', view: lazy(() => import('./views/Lazy.pzl')) },
    { path: '/login', view: Login },
    { path: '/locked', view: lazy(() => import('./views/Lazy.pzl')), guard: () => (window.authed ? true : '/login') },
  ],
  onError() {
    if (!app.router.current) app.router.push('/');
  },
});
app.mount();
export default app;
`
	);

	bin = join(binDir, 'puzzle');
	execFileSync('go', ['build', '-o', bin, './compiler/cmd/puzzle'], { cwd: PKG, stdio: 'inherit' });

	server = createServer((req, res) => {
		const path = new URL(req.url, ORIGIN).pathname;
		if (path === '/puzzle-build.json' && !buildFile) {
			req.socket.destroy();
			return;
		}
		const root = stale && !path.startsWith('/chunks/') && path !== '/puzzle-build.json' ? stale : join(appDir, 'dist');
		const file = join(root, path);
		let found = false;
		try {
			found = statSync(file).isFile();
		} catch {}
		if (!found && host === '404' && extname(path)) {
			res.writeHead(404).end();
			return;
		}
		const served = found ? file : join(root, 'index.html');
		res.writeHead(200, { 'content-type': TYPES[extname(served)] ?? 'application/octet-stream' });
		res.end(readFileSync(served));
	});
	await new Promise((resolve) => server.listen(PORT, resolve));
});

test.afterAll(async () => {
	if (server) await new Promise((resolve) => server.close(resolve));
	if (appDir) rmSync(appDir, { recursive: true, force: true });
	if (binDir) rmSync(binDir, { recursive: true, force: true });
	if (stale) rmSync(stale, { recursive: true, force: true });
});

/** Open the app on build v1, deploy v2 under it, and mark the old document. */
async function openThenDeploy(page, url) {
	host = '404';
	buildFile = true;
	deploy('v1');
	await page.goto(ORIGIN + url);
	await expect(page.locator('h1')).toHaveText('home');
	deploy('v2');
	await page.evaluate(() => (window.__beforeDeploy = true));
}

/** The click failed in place: same document, same URL, the home page still up. */
async function stayedPut(page) {
	await page.waitForTimeout(1_000);
	expect(await page.evaluate(() => window.__beforeDeploy)).toBe(true);
	expect(new URL(page.url()).pathname).toBe('/');
	await expect(page.locator('h1')).toHaveText('home');
}

for (const kind of ['404', 'rewrite']) {
	test(`a click after a deploy loads the new build (host answers ${kind})`, async ({ page }) => {
		test.setTimeout(120_000);
		await openThenDeploy(page, '/');
		host = kind;

		await page.click('#path');

		await expect(page.locator('h1')).toHaveText('lazy v2');
		expect(new URL(page.url()).pathname).toBe('/lazy');
		expect(await page.evaluate(() => window.__beforeDeploy)).toBeUndefined();
		// a push: Back returns to the page the click left
		await page.goBack();
		await expect(page.locator('h1')).toHaveText('home');
	});

	test(`hash mode reloads too (host answers ${kind})`, async ({ page }) => {
		test.setTimeout(120_000);
		await openThenDeploy(page, '/?hash');
		host = kind;

		await page.click('#hash');

		// assigning the fragment alone would load nothing
		await expect(page.locator('h1')).toHaveText('lazy v2');
		expect(new URL(page.url()).hash).toBe('#/lazy');
		expect(await page.evaluate(() => window.__beforeDeploy)).toBeUndefined();
	});
}

test('a chunk missing from the running build itself stays on the page', async ({ page }) => {
	test.setTimeout(120_000);
	host = '404';
	buildFile = true;
	deploy('v1');
	await page.goto(ORIGIN + '/');
	await expect(page.locator('h1')).toHaveText('home');
	await page.evaluate(() => (window.__beforeDeploy = true));
	// a broken deploy: this build's own lazy chunk is missing, and no new build came
	for (const file of chunks()) if (readFileSync(file, 'utf8').includes('lazy v1')) rmSync(file);

	await page.click('#path');

	await stayedPut(page);
});

test('a failed request for the build file stays on the page', async ({ page }) => {
	test.setTimeout(120_000);
	await openThenDeploy(page, '/');
	buildFile = false;

	await page.click('#path');

	await stayedPut(page);
});

// Two apps that navigate into the lazy route by themselves: home goes on to it
// and onError sends an empty first page home, or a guard sends it to a login
// page that sends it back.
const selfNavigating = [
	{ name: 'home goes on', url: '/', path: '/', h1: 'home', init: () => (sessionStorage.onward = '1') },
	{ name: 'a guard bounces through login', url: '/locked', path: '/login', h1: 'login' },
];

async function countLoads(page, app) {
	if (app.init) await page.addInitScript(app.init);
	let loads = 0;
	page.on('load', () => loads++);
	await page.goto(ORIGIN + app.url);
	await page.waitForTimeout(2_000);
	return loads;
}

for (const app of selfNavigating) {
	test(`an up-to-date host loads the app once (${app.name})`, async ({ page }) => {
		test.setTimeout(120_000);
		host = '404';
		buildFile = true;
		deploy('v2');

		expect(await countLoads(page, app)).toBe(1);
		await expect(page.locator('h1')).toHaveText('lazy v2');
	});
}

// Last: they leave the host serving a stale shell.
for (const app of selfNavigating) {
	test(`a stale cached shell beside a fresh build file costs one reload, not a loop (${app.name})`, async ({ page }) => {
		test.setTimeout(120_000);
		host = '404';
		buildFile = true;
		if (!stale) {
			deploy('v1');
			stale = mkdtempSync(join(tmpdir(), 'puzzle-stale-chunk-shell-'));
			cpSync(join(appDir, 'dist'), stale, { recursive: true });
			deploy('v2');
		}

		// Every document runs v1 and the file names v2. The first one's onward load
		// fails and reloads, recording v1; the reload brings the same v1 shell, so
		// its failures stay put.
		expect(await countLoads(page, app)).toBe(2);
		expect(new URL(page.url()).pathname).toBe(app.path);
		await expect(page.locator('h1')).toHaveText(app.h1);
	});
}
