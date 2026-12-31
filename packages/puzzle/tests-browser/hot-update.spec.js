import { test, expect } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// `puzzle dev` hot updates (D209): a template or style edit reaches the open
// page without a reload, and everything else still reloads with state restored
// (D57). `window.__page` marks the document, so a reload is visible.

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4176;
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
  created() { this.setState({ n: 0, rows: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }] }); }
  events = {
    inc: () => this.setState({ n: this.getState().n + 1 }),
    ten: () => this.setState({ n: this.getState().n + 10 }),
    pick: (name) => this.setState({ picked: name }),
  };
  ${members}
}
</script>
<style>${style}</style>
`;
const IMPORTS = { script: `import Child from '../components/Child.pzl';` };
const save = (rel, text) => writeFileSync(join(appDir, rel), text);
const saveHome = (template, options) =>
	save('app/views/Home.pzl', view('Home', template, { ...IMPORTS, ...options }));
const BASE = '<h1>one</h1><input id="i"><button id="inc" @click={ inc }>{ n }</button><Child />';
const CHILD = '<div><button id="child" @click={ inc }>child { n }</button></div>';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
	appDir = mkdtempSync(join(tmpdir(), 'puzzle-hot-'));
	for (const dir of ['app/views', 'app/components', 'app/public', 'bin'])
		mkdirSync(join(appDir, dir), { recursive: true });
	save('package.json', '{ "type": "module" }\n');
	save('puzzle.json', '{}\n');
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
const app = new PuzzleApp({ target: '#app', routes: [{ path: '/', view: Home }] });
app.mount();
export default app;
`
	);
	save('app/components/Child.pzl', view('Child', CHILD));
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
		.poll(() => fetch(ORIGIN + '/app.js').then((r) => r.ok, () => false), { timeout: 60_000 })
		.toBe(true);
});

test.afterAll(async () => {
	if (server) {
		server.kill('SIGTERM');
		await new Promise((r) => server.once('exit', r));
	}
	if (appDir) rmSync(appDir, { recursive: true, force: true });
});

// A fresh page on the base sources, with state in it.
async function openPage(page) {
	save('app/components/Child.pzl', view('Child', CHILD));
	saveHome(BASE);
	await page.waitForTimeout(400);
	await page.goto(ORIGIN + '/');
	await expect(page.locator('h1')).toHaveText('one');
	await page.click('#inc');
	await page.click('#child');
	await page.click('#child');
	await page.fill('#i', 'typed');
	await page.focus('#i');
	await page.evaluate(() => (window.__page = 1));
}
const samePage = (page) => page.evaluate(() => window.__page === 1);

test('a template edit keeps the page, focus, inputs and state', async ({ page }) => {
	await openPage(page);
	saveHome(BASE.replace('one', 'two { n }'));
	await expect(page.locator('h1')).toHaveText('two 1');
	expect(await samePage(page)).toBe(true);
	await expect(page.locator('#i')).toBeFocused();
	await expect(page.locator('#i')).toHaveValue('typed');
	await expect(page.locator('#child')).toHaveText('child 2');
	// Handlers are cached by position: the button now runs the new one.
	saveHome(BASE.replace('one', 'three').replace('@click={ inc }', '@click={ ten }'));
	await expect(page.locator('h1')).toHaveText('three');
	await page.click('#inc');
	await expect(page.locator('#inc')).toHaveText('11');
	expect(await samePage(page)).toBe(true);
	// The update is in the bundle too.
	await page.reload();
	await expect(page.locator('h1')).toHaveText('three');
});

test('a structural edit restores the state of a child it remounts', async ({ page }) => {
	await openPage(page);
	saveHome('<button id="new" @click={ ten }>new</button><h1>moved</h1>' + BASE.slice(12));
	await expect(page.locator('h1')).toHaveText('moved');
	await expect(page.locator('#child')).toHaveText('child 2');
	await page.click('#new');
	await expect(page.locator('#inc')).toHaveText('11');
	expect(await samePage(page)).toBe(true);
});

const typed = (page) => page.locator('input').evaluateAll((all) => all.map((el) => el.value));

test('typed text and focus follow an input the edit makes again', async ({ page }) => {
	await openPage(page);
	await page.evaluate(() => document.querySelector('#i').setSelectionRange(1, 3));
	saveHome('<input id="new">' + BASE.replace('one', 'above'));
	await expect(page.locator('h1')).toHaveText('above');
	await expect.poll(() => typed(page)).toEqual(['', 'typed']);
	await expect(page.locator('#i')).toBeFocused();
	expect(await page.evaluate(() => document.querySelector('#i').selectionStart)).toBe(1);
	// The diff reuses the old element for the new field: its text goes to its own.
	await page.fill('#new', 'other');
	saveHome('<input id="third">' + '<input id="new">' + BASE.replace('one', 'again'));
	await expect(page.locator('h1')).toHaveText('again');
	await expect.poll(() => typed(page)).toEqual(['', 'other', 'typed']);
	expect(await samePage(page)).toBe(true);
});

test('text is not put in the wrong field when inputs cannot be told apart', async ({ page }) => {
	await openPage(page);
	const bare = '<h1>bare</h1><p><input></p><Child />';
	saveHome(bare);
	await expect(page.locator('h1')).toHaveText('bare');
	await page.fill('input', 'mine');
	saveHome(bare.replace('<p>', '<input><p>').replace('bare', 'two'));
	await expect(page.locator('h1')).toHaveText('two');
	await page.waitForTimeout(100);
	expect((await typed(page))[0]).toBe('');
	expect(await samePage(page)).toBe(true);
});

test('a reload keeps typed text, choices and checks, but not a password', async ({ page }) => {
	await openPage(page);
	const form =
		'<h1>form</h1><input id="i"><input type="checkbox" id="c" value="x"><input type="radio" name="r" value="1"><input type="radio" name="r" value="2">' +
		'<select id="s"><option>a</option><option>b</option></select><input type="password" id="p"><input id="bound" value={ n }>';
	saveHome(form);
	await expect(page.locator('h1')).toHaveText('form');
	await page.fill('#i', 'typed');
	await page.check('#c');
	await page.locator('[name=r]').nth(1).check();
	await page.selectOption('#s', 'b');
	await page.fill('#p', 'secret');
	await page.evaluate(() => (window.__page = 1));
	saveHome(form.replace('form', 'reloaded'), { members: 'more() {}' });
	await expect(page.locator('h1')).toHaveText('reloaded');
	expect(await samePage(page)).toBe(false);
	await expect(page.locator('#i')).toHaveValue('typed');
	await expect(page.locator('#c')).toBeChecked();
	await expect(page.locator('[name=r]').nth(1)).toBeChecked();
	await expect(page.locator('#s')).toHaveValue('b');
	await expect(page.locator('#p')).toHaveValue('');
	await expect(page.locator('#bound')).toHaveValue('1');
});

test('text stays with its row, and a choice with its option, when an edit reorders them', async ({ page }) => {
	await openPage(page);
	const rows = (list) =>
		`<h1>rows</h1>{#for row in ${list}}<p key={ row.id }><input></p>{/for}<select><option>LA</option><option>SF</option><option>NY</option></select>`;
	const script = { members: 'data() { return { back: [...this.getState().rows].reverse() }; }' };
	saveHome(rows('rows'), script);
	await expect(page.locator('h1')).toHaveText('rows');
	await page.locator('input').nth(0).fill('first');
	await page.locator('input').nth(1).fill('second');
	await page.selectOption('select', 'SF');
	await page.evaluate(() => (window.__page = 1));
	saveHome(rows('back').replace('rows<', 'moved<').replace('<option>LA</option><option>SF</option>', '<option>SF</option><option>LA</option>'), script);
	await expect(page.locator('h1')).toHaveText('moved');
	await page.waitForTimeout(100);
	expect(await typed(page)).toEqual(['second', 'first']);
	await expect(page.locator('select')).toHaveValue('SF');
	expect(await samePage(page)).toBe(true);
});

test('a loop, its rows and their handlers follow the new template', async ({ page }) => {
	await openPage(page);
	const list = (tag, arg) =>
		`<h1>{ picked }</h1><ul>{#for row in rows}<li key={ row.id }><${tag} class="row" @click={ pick(${arg}) }>{ row.name }</${tag}></li>{/for}</ul>`;
	saveHome(list('button', 'row.name'));
	await expect(page.locator('button.row')).toHaveText(['a', 'b']);
	await page.locator('.row').nth(1).click();
	await expect(page.locator('h1')).toHaveText('b');
	saveHome(list('a', 'row.id'));
	await expect(page.locator('a.row')).toHaveText(['a', 'b']);
	await page.locator('.row').nth(1).click();
	await expect(page.locator('h1')).toHaveText('2');
});

test('a component edit reaches every instance; a burst of saves ends on the last', async ({ page }) => {
	await openPage(page);
	for (let i = 0; i < 12; i++) {
		save('app/components/Child.pzl', view('Child', CHILD.replace('child {', `kid${i} {`)));
		await page.waitForTimeout(i * 7);
	}
	await expect(page.locator('#child')).toHaveText('kid11 2');
	await expect(page.locator('#i')).toHaveValue('typed');
	expect(await samePage(page)).toBe(true);
});

test('a style edit swaps the stylesheet and leaves one link', async ({ page }) => {
	await openPage(page);
	for (const color of ['rgb(1, 2, 3)', 'rgb(4, 5, 6)', 'rgb(7, 8, 9)']) {
		saveHome(BASE, { style: `h1 { color: ${color}; }` });
		await expect(page.locator('h1')).toHaveCSS('color', color);
	}
	await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(1);
	await expect(page.locator('#i')).toBeFocused();
	expect(await samePage(page)).toBe(true);
});

test('a script edit reloads with state restored, then edits are hot again', async ({ page }) => {
	await openPage(page);
	saveHome(BASE.replace('one', 'script'), { members: 'extra() {}' });
	await expect(page.locator('h1')).toHaveText('script');
	expect(await samePage(page)).toBe(false);
	await expect(page.locator('#child')).toHaveText('child 2');
	await page.evaluate(() => (window.__page = 1));
	saveHome(BASE.replace('one', 'after'), { members: 'extra() {}' });
	await expect(page.locator('h1')).toHaveText('after');
	expect(await samePage(page)).toBe(true);
});

test('a build error overlays the page and the fix clears it in place', async ({ page }) => {
	await openPage(page);
	saveHome(BASE.replace('one', '{ 1 + }'));
	const overlay = page.locator('#__puzzle-build-error');
	await expect(overlay).toBeVisible();
	saveHome(BASE);
	await expect(overlay).toHaveCount(0);
	saveHome(BASE.replace('one', 'fixed'));
	await expect(page.locator('h1')).toHaveText('fixed');
});

test('a template that throws, then its fix, both reach the page', async ({ page }) => {
	await openPage(page);
	const call = (expr) => BASE.replace('one', `x{ ${expr} }`);
	saveHome(call('n.toFixed(500)'));
	await expect(page.locator('h1')).toHaveCount(0);
	saveHome(call('n'));
	await expect(page.locator('h1')).toHaveText(/^x\d$/);
});

test('an update sent while a page loads is not lost', async ({ page }) => {
	await openPage(page);
	// Hold the bundle until the edit has been sent and built.
	let release;
	const held = new Promise((r) => (release = r));
	await page.route('**/app.js', async (route) => {
		const response = await route.fetch();
		await held;
		await route.fulfill({ response });
	});
	const loaded = page.reload();
	await page.waitForTimeout(300);
	saveHome(BASE.replace('one', 'late'));
	await page.waitForTimeout(500);
	release();
	await loaded;
	await expect(page.locator('h1')).toHaveText('late');
});
