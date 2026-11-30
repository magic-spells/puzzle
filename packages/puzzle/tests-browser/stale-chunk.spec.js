import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// A tab opened before a deploy (D163). The deploy rebuilds the app, so its lazy
// chunk names change and the old ones are gone; a click in the old tab asks for
// a chunk that no longer exists. The router finishes that navigation as a
// document load of the target, which fetches the new build. jsdom loads no
// documents, so this is the only place the whole round trip runs.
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

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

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
		join(appDir, 'app/views/Home.pzl'),
		`<puzzle-view>
  <h1>home</h1>
  <a id="path" href="/lazy">path link</a>
  <a id="hash" href="#/lazy">hash link</a>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';

export default class Home extends PuzzleView {}
</script>
`
	);
	// ?hash boots the same build in hash mode; a reload keeps the query.
	writeFileSync(
		join(appDir, 'app/app.js'),
		`import { PuzzleApp, lazy } from '@magic-spells/puzzle';
import { hashRouter } from '@magic-spells/puzzle/router-modes';
import Home from './views/Home.pzl';

const app = new PuzzleApp({
  target: '#app',
  routerMode: location.search === '?hash' ? hashRouter() : undefined,
  routes: [
    { path: '/', view: Home },
    { path: '/lazy', view: lazy(() => import('./views/Lazy.pzl')) },
  ],
});
app.mount();
export default app;
`
	);

	bin = join(binDir, 'puzzle');
	execFileSync('go', ['build', '-o', bin, './compiler/cmd/puzzle'], { cwd: PKG, stdio: 'inherit' });

	server = createServer((req, res) => {
		const path = new URL(req.url, ORIGIN).pathname;
		const file = join(appDir, 'dist', path);
		let found = false;
		try {
			found = statSync(file).isFile();
		} catch {}
		if (!found && host === '404' && extname(path)) {
			res.writeHead(404).end();
			return;
		}
		const served = found ? file : join(appDir, 'dist/index.html');
		res.writeHead(200, { 'content-type': TYPES[extname(served)] ?? 'application/octet-stream' });
		res.end(readFileSync(served));
	});
	await new Promise((resolve) => server.listen(PORT, resolve));
});

test.afterAll(async () => {
	if (server) await new Promise((resolve) => server.close(resolve));
	if (appDir) rmSync(appDir, { recursive: true, force: true });
	if (binDir) rmSync(binDir, { recursive: true, force: true });
});

/** Open the app on build v1, deploy v2 under it, and mark the old document. */
async function openThenDeploy(page, url) {
	deploy('v1');
	await page.goto(ORIGIN + url);
	await expect(page.locator('h1')).toHaveText('home');
	deploy('v2');
	await page.evaluate(() => (window.__beforeDeploy = true));
}

for (const kind of ['404', 'rewrite']) {
	test(`a click after a deploy loads the new build (host answers ${kind})`, async ({ page }) => {
		test.setTimeout(120_000);
		host = kind;
		await openThenDeploy(page, '/');

		await page.click('#path');

		await expect(page.locator('h1')).toHaveText('lazy v2');
		expect(new URL(page.url()).pathname).toBe('/lazy');
		expect(await page.evaluate(() => window.__beforeDeploy)).toBeUndefined();
		// a push: Back returns to the page the click left
		await page.goBack();
		await expect(page.locator('h1')).toHaveText('home');
	});
}

test('hash mode reloads too: assigning the fragment alone would load nothing', async ({ page }) => {
	test.setTimeout(120_000);
	host = '404';
	await openThenDeploy(page, '/?hash');

	await page.click('#hash');

	await expect(page.locator('h1')).toHaveText('lazy v2');
	expect(new URL(page.url()).hash).toBe('#/lazy');
	expect(await page.evaluate(() => window.__beforeDeploy)).toBeUndefined();
});

test('a chunk the newest build lacks too reloads once, then fails at the target', async ({ page }) => {
	test.setTimeout(120_000);
	host = '404';
	await openThenDeploy(page, '/');
	// a broken deploy: the new build's own lazy chunk is missing as well
	for (const file of chunks()) if (readFileSync(file, 'utf8').includes('lazy v2')) rmSync(file);
	let loads = 0;
	page.on('load', () => loads++);

	await page.click('#path');
	await page.waitForLoadState('load');
	await page.waitForTimeout(1_000);

	expect(loads).toBe(1);
	expect(new URL(page.url()).pathname).toBe('/lazy');
	await expect(page.locator('h1')).toHaveCount(0);
});
