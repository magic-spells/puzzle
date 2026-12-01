import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// D63: a click renders in its own task, and never between two of its handlers.
//
// A browser runs microtasks between two listeners of one real event; jsdom
// never does. So a render that ran on a plain microtask would land after the
// button's handler and before its parent's, and change the listeners the click
// has not reached yet. The four templates below each break that way: the
// scheduler has to wait until the event has passed its last listener. The
// runtime is served straight from client-runtime/, and every click here is real
// input.
const RT = join(dirname(fileURLToPath(import.meta.url)), '../client-runtime');

const PAGE = `<!doctype html>
<div id="bubble"></div><div id="card"></div><div id="menu"></div><div id="row"></div><div id="list"></div>
<script type="importmap">{ "imports": { "@magic-spells/puzzle/formatters/manifest": "/rt/formatters/builtins-all.js" } }</script>
<script type="module">
import { PuzzleView } from '/rt/views/PuzzleView.js';
import { ViewNode } from '/rt/views/ViewNode.js';
const h = (tag, attrs, children = []) => new ViewNode(tag, attrs, children);
const text = (value) => h('text', { value: String(value) });

window.log = [];
(function frames() { requestAnimationFrame(() => { log.push('frame'); frames(); }); })();

// <div @click={ outer }><button @click={ inner }>go</button></div><p>n{ n } m{ m }</p>
class Bubble extends PuzzleView {
	created() { this.setState({ n: 0, m: 0 }); }
	render() {
		const d = this.getData();
		log.push('render n' + d.n + ' m' + d.m);
		return h('div', {}, [
			h('div', { '@click': () => { log.push('outer saw ' + document.querySelector('#bubble p').textContent); this.setState({ m: d.m + 1 }); } }, [
				h('button', { '@click': () => { log.push('inner'); this.setState({ n: d.n + 1 }); } }, [text('go')]),
			]),
			h('p', {}, [text('n' + d.n + ' m' + d.m)]),
		]);
	}
}

// {#if open}<div class="card" @click={ collapse }>open</div>
// {:else}<div class="card"><button @click={ expand }>more</button></div>{/if}<p>{ open }</p>
class Card extends PuzzleView {
	created() { this.setState({ open: false }); }
	render() {
		const d = this.getData();
		return h('div', {}, [
			d.open
				? h('div', { class: 'card', '@click': () => this.setState({ open: false }) }, [text('open')])
				: h('div', { class: 'card' }, [h('button', { '@click': () => this.setState({ open: true }) }, [text('more')])]),
			h('p', {}, [text(d.open ? 'open' : 'closed')]),
		]);
	}
}

// <div @click={ open ? close : null }><button @click={ show }>menu</button></div><p>{ open }</p>
class Menu extends PuzzleView {
	created() { this.setState({ open: false }); }
	render() {
		const d = this.getData();
		return h('div', {}, [
			h('div', { '@click': d.open ? () => this.setState({ open: false }) : null }, [
				h('button', { '@click': () => this.setState({ open: true }) }, [text('menu')]),
			]),
			h('p', {}, [text(d.open ? 'open' : 'closed')]),
		]);
	}
}

// <div @click={ armed ? rowClick : null }><button @click={ disarm }>disarm</button></div><p>{ clicks }</p>
class Row extends PuzzleView {
	created() { this.setState({ armed: true, clicks: 0 }); }
	render() {
		const d = this.getData();
		return h('div', {}, [
			h('div', { '@click': d.armed ? () => this.setState({ clicks: d.clicks + 1 }) : null }, [
				h('button', { '@click': () => this.setState({ armed: false }) }, [text('disarm')]),
			]),
			h('p', {}, [text('row clicks ' + d.clicks)]),
		]);
	}
}

// {#for item in items}<li @click={ select(item) }>{ item } <button @click={ remove(item) }>x</button></li>{/for}
// <p>{ items } selected { selected }</p>     (no key: the rows are matched by position)
class List extends PuzzleView {
	created() { this.setState({ items: ['a', 'b', 'c'], selected: '-' }); }
	render() {
		const d = this.getData();
		return h('div', {}, [
			h('ul', {}, d.items.map((item) =>
				h('li', { '@click': () => this.setState({ selected: item }) }, [
					text(item),
					h('button', { '@click': () => this.setState({ items: d.items.filter((other) => other !== item) }) }, [text('x')]),
				])
			)),
			h('p', {}, [text(d.items.join('') + ' selected ' + d.selected)]),
		]);
	}
}

for (const [id, View] of Object.entries({ bubble: Bubble, card: Card, menu: Menu, row: Row, list: List }))
	await new View({}).mount(document.getElementById(id));
window.ready = true;
</script>`;

test.beforeEach(async ({ page }) => {
	await page.route('http://scheduler.test/**', async (route) => {
		const { pathname } = new URL(route.request().url());
		if (pathname === '/') return route.fulfill({ body: PAGE, contentType: 'text/html' });
		route.fulfill({ body: await readFile(join(RT, pathname.slice(4))), contentType: 'text/javascript' });
	});
	await page.goto('http://scheduler.test/');
	await page.waitForFunction(() => window.ready === true);
	// two frames with nothing scheduled, so the click below is the first work after a quiet frame
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
});

test('a click renders in its own task, once, after every handler of the click', async ({ page }) => {
	await page.evaluate(() => (log.length = 0));
	await page.click('#bubble button');
	await expect(page.locator('#bubble p')).toHaveText('n1 m1');
	// wait for a frame after the render, so the log shows where the frame fell
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));

	const log = await page.evaluate(() => log);
	const from = log.indexOf('inner');
	// no render between the two handlers, and no frame before the render
	expect(log.slice(from, from + 4)).toEqual(['inner', 'outer saw n0 m0', 'render n1 m1', 'frame']);
	expect(log.filter((entry) => entry.startsWith('render'))).toHaveLength(1);
});

test('a card that opens on its button stays open: the open card\'s click listener does not get this click', async ({ page }) => {
	await page.click('#card button');
	await expect(page.locator('#card p')).toHaveText('open');
	await page.waitForTimeout(100);
	await expect(page.locator('#card p')).toHaveText('open');
});

test('a listener bound only while open does not get the click that opened it', async ({ page }) => {
	await page.click('#menu button');
	await expect(page.locator('#menu p')).toHaveText('open');
	await page.waitForTimeout(100);
	await expect(page.locator('#menu p')).toHaveText('open');
});

test('a listener the click\'s own handler unbinds still gets that click', async ({ page }) => {
	await page.click('#row button');
	await expect(page.locator('#row p')).toHaveText('row clicks 1');
});

test('a delete button in an unkeyed row hands the click to its own row, not the row that moved up', async ({ page }) => {
	await page.click('#list li:nth-child(2) button');
	await expect(page.locator('#list p')).toHaveText('ac selected b');
});
