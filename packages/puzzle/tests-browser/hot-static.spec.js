import { test, expect } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Hot updates for `output: 'static'` (D209): the same swaps as the SPA loop, over
// prerendered pages that are rebuilt behind them.

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4177;
const ORIGIN = `http://localhost:${PORT}`;

let appDir;
let server;
let log = '';

const view = (name, template, { script = '', members = '', style = '' } = {}) =>
	`<puzzle-view>${template}</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
${script}
export default class ${name} extends PuzzleView {
  created() { this.setState({ n: 0 }); }
  events = { inc: () => this.setState({ n: this.getState().n + 1 }) };
  ${members}
}
</script>
<style>${style}</style>
`;
const save = (rel, text) => writeFileSync(join(appDir, rel), text);
const IMPORTS = { script: `import Card from '../components/Card.pzl';` };
const saveHome = (template, options) =>
	save('app/views/Home.pzl', view('Home', template, { ...IMPORTS, ...options }));
const BASE = '<h1>one</h1><input id="i"><button id="inc" @click={ inc }>{ n }</button><Card />';
const CARD = '<p id="card">card</p>';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
	appDir = mkdtempSync(join(tmpdir(), 'puzzle-hot-static-'));
	for (const dir of ['app/views', 'app/components', 'app/public', 'bin'])
		mkdirSync(join(appDir, dir), { recursive: true });
	save('package.json', '{ "type": "module" }\n');
	save('puzzle.json', '{ "output": "static" }\n');
	save(
		'app/public/index.html',
		`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>hot</title>
<link rel="stylesheet" href="/styles.css"></head>
<body><div id="app"></div><script type="module" src="/app.js"></script></body></html>`
	);
	save(
		'app/app.js',
		`import { PuzzleApp } from '@magic-spells/puzzle';
import Home from './views/Home.pzl';
import About from './views/About.pzl';
const app = new PuzzleApp({ target: '#app', routes: [{ path: '/', view: Home }, { path: '/about', view: About }] });
app.mount();
export default app;
`
	);
	save('app/components/Card.pzl', view('Card', CARD));
	save('app/views/About.pzl', view('About', '<h1>about</h1><Card />', IMPORTS));
	saveHome(BASE);
	const bin = join(appDir, 'bin/puzzle');
	execFileSync('go', ['build', '-o', bin, './compiler/cmd/puzzle'], { cwd: PKG, stdio: 'inherit' });
	server = spawn(bin, ['dev', appDir, '--port', String(PORT), '--strict-port'], {
		env: { ...process.env, PUZZLE_RUNTIME: PKG },
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	server.stdout.on('data', (d) => (log += d));
	server.stderr.on('data', (d) => (log += d));
	await expect
		.poll(() => fetch(ORIGIN + '/').then((r) => r.ok, () => false), { timeout: 60_000 })
		.toBe(true);
});

test.afterAll(async () => {
	if (server) {
		server.kill('SIGTERM');
		await new Promise((r) => server.once('exit', r));
	}
	if (appDir) rmSync(appDir, { recursive: true, force: true });
});

const html = (path = '/') => fetch(ORIGIN + path).then((r) => r.text());

// A fresh page on the base sources, with state and text in it. loads counts the
// documents the page has had since.
async function openPage(page) {
	save('app/components/Card.pzl', view('Card', CARD));
	saveHome(BASE);
	await expect.poll(html).toContain('<h1>one</h1>');
	await page.waitForTimeout(600);
	await page.goto(ORIGIN + '/');
	await page.click('#inc');
	await expect(page.locator('#inc')).toHaveText('1');
	await page.fill('#i', 'typed');
	const seen = { loads: 0 };
	page.on('load', () => seen.loads++);
	return seen;
}

test('a template edit reaches the open page and the page on disk', async ({ page }) => {
	const seen = await openPage(page);
	saveHome('<input id="new">' + BASE.replace('one', 'two { n }'));
	await expect(page.locator('h1')).toHaveText('two 1');
	await expect(page.locator('#i')).toHaveValue('typed');
	// The answer waits for the rebuild behind the update.
	expect(await html()).toContain('two 0');
	await page.waitForTimeout(300);
	expect(seen.loads).toBe(0);
	await page.click('#inc');
	await expect(page.locator('h1')).toHaveText('two 2');
	await page.reload();
	await expect(page.locator('h1')).toHaveText('two 0');
});

test('a component edit reaches every page that shows it', async ({ page }) => {
	const seen = await openPage(page);
	save('app/components/Card.pzl', view('Card', CARD.replace('>card', '>new card')));
	await expect(page.locator('#card')).toHaveText('new card');
	expect(await html('/about')).toContain('new card');
	expect(seen.loads).toBe(0);
	await expect(page.locator('#i')).toHaveValue('typed');
});

test('a style edit swaps the stylesheet', async ({ page }) => {
	const seen = await openPage(page);
	saveHome(BASE, { style: 'h1 { color: rgb(1, 2, 3); }' });
	await expect(page.locator('h1')).toHaveCSS('color', 'rgb(1, 2, 3)');
	saveHome(BASE.replace('one', 'both'), { style: 'h1 { color: rgb(4, 5, 6); }' });
	await expect(page.locator('h1')).toHaveCSS('color', 'rgb(4, 5, 6)');
	await expect(page.locator('h1')).toHaveText('both');
	expect(seen.loads).toBe(0);
	await expect(page.locator('#i')).toHaveValue('typed');
});

test('a script edit reloads, then edits are hot again', async ({ page }) => {
	const seen = await openPage(page);
	saveHome(BASE.replace('one', 'script'), { members: 'extra() {}' });
	await expect(page.locator('h1')).toHaveText('script');
	await expect.poll(() => seen.loads).toBe(1);
	saveHome(BASE.replace('one', 'after'), { members: 'extra() {}' });
	await expect(page.locator('h1')).toHaveText('after');
	await page.waitForTimeout(300);
	expect(seen.loads).toBe(1);
});

test('a template that throws shows the build error once, and its fix comes back', async ({ page }) => {
	const seen = await openPage(page);
	saveHome(BASE.replace('one', 'x{ n.toFixed(500) }'));
	await expect(page.locator('#__puzzle-build-error')).toBeVisible();
	await page.waitForTimeout(1000);
	expect(seen.loads).toBeLessThanOrEqual(1);
	await expect(page.locator('#__puzzle-build-error')).toBeVisible();
	await expect(page.locator('h1')).toHaveText('one'); // the last good page
	saveHome(BASE.replace('one', 'fixed'));
	await expect(page.locator('h1')).toHaveText('fixed');
	await expect(page.locator('#__puzzle-build-error')).toHaveCount(0);
	expect(seen.loads).toBeLessThanOrEqual(2);
});
