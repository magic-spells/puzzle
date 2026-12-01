// @vitest-environment jsdom
//
// End-to-end compiler/runtime proof for D166. The imported fixture graph is
// generated from the neighboring .pzl sources by the build:snippets pretest script.
import { afterEach, describe, expect, it, vi } from 'vitest';
import SnippetChainHost from './fixtures/snippets/SnippetChainHost.compiled.js';
import SnippetsHost from './fixtures/snippets/SnippetsHost.compiled.js';
import ShapesHost from './fixtures/snippets/ShapesHost.compiled.js';
import PaneHost from './fixtures/snippets/PaneHost.compiled.js';
import Relay, { picks } from './fixtures/snippets/Relay.compiled.js';
import { mountView, settled } from '../client-runtime/testing/index.js';

let mounted = null;

afterEach(() => {
	mounted?.destroy();
	mounted = null;
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

describe('snippets — real compiler output (D166)', () => {
	it('forwards through the compiled wrapper, binds args, and re-stamps from either owner', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const el = document.createElement('div');
		document.body.appendChild(el);
		mounted = new SnippetsHost();
		await mounted.mount(el);

		expect(el.querySelector('.snippet-wrapper')).not.toBeNull();
		expect(el.querySelector('.snippet-heading').textContent.trim()).toBe('Core / v1');
		expect([...el.querySelectorAll('.person')].map((node) => node.textContent.trim())).toEqual([
			'Core:Ada:v1',
			'Core:Grace:v1',
		]);
		expect(el.querySelector('.snippet-default').textContent.trim()).toBe('default:Core:v1');
		expect(el.querySelector('slot')).toBeNull();
		expect(el.querySelector('#snippet')).toBeNull();

		const rows = [...el.querySelectorAll('li')];
		el.querySelectorAll('.person')[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
		mounted.flushUpdates();

		expect([...el.querySelectorAll('.person')].map((node) => node.textContent.trim())).toEqual([
			'Core:Ada:v2',
			'Core:Grace?:v2',
		]);
		expect([...el.querySelectorAll('li')]).toEqual(rows);

		el.querySelector('.component-update').dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await new Promise((resolve) => requestAnimationFrame(resolve));

		expect([...el.querySelectorAll('.person')].map((node) => node.textContent.trim())).toEqual([
			'Core:Ada!:v2',
			'Core:Grace?:v2',
		]);
		expect([...el.querySelectorAll('li')]).toEqual(rows);
		expect(warn).not.toHaveBeenCalled();
	});

	it('forwards through a two-wrapper compiled chain into SnippetList', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const el = document.createElement('div');
		document.body.appendChild(el);
		mounted = new SnippetChainHost();
		await mounted.mount(el);

		expect(el.querySelector('.snippet-wrapper-chain .snippet-wrapper .snippet-list')).not.toBeNull();
		expect(el.querySelector('.snippet-heading').textContent.trim()).toBe('chain-heading:Core');
		expect([...el.querySelectorAll('.chain-person')].map((node) => node.textContent.trim())).toEqual([
			'chain-row:Core:Ada',
			'chain-row:Core:Grace',
		]);
		expect(el.querySelector('.chain-default').textContent.trim()).toBe('chain-default:Core');
		expect(el.querySelector('slot')).toBeNull();
		expect(el.querySelector('#snippet')).toBeNull();
		expect(warn).not.toHaveBeenCalled();
	});

	// One snippet for each shape of stamp: no parameters, fewer parameters than
	// the marker hands over, a marker inside a `.map` loop, and one declaration
	// stamped by two markers (the list's own, and the leaf it is forwarded to).
	it('gives every stamp of every shape its own nodes, handlers and arguments', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const el = document.createElement('div');
		document.body.appendChild(el);
		mounted = new ShapesHost();
		await mounted.mount(el);
		const texts = (selector) => [...el.querySelectorAll(selector)].map((node) => node.textContent.trim());
		const click = (selector) => {
			for (const node of el.querySelectorAll(selector)) {
				node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
			}
		};
		const page = () => ({
			title: texts('.shape-title .title'),
			rows: texts('.shape-rows .row'),
			keyed: texts('.shape-keyed .keyed'),
			own: texts('.shape-own .mark'),
			leaf: texts('.shape-leaf .mark'),
		});

		expect(page()).toEqual({
			title: ['v1'],
			rows: ['Ada/v1', 'Grace/v1'],
			keyed: ['Ada', 'Grace'],
			own: ['list:v1'],
			leaf: ['leaf:v1'],
		});
		// A static subtree is cached on a stamp's state, so each row has its own.
		expect(el.querySelectorAll('.shape-rows li > .deco')).toHaveLength(2);

		// A handler is cached on a stamp's state too, and reads that stamp's arguments.
		click('.title, .row, .mark');
		expect(mounted.calls).toEqual([['bump'], ['pick', 1], ['pick', 2], ['mark', 'list'], ['mark', 'leaf']]);

		mounted.calls.length = 0;
		mounted.setState({
			items: [{ id: 2, label: 'Grace' }, { id: 3, label: 'Linus' }, { id: 1, label: 'Ada' }],
			title: 'v2',
		});
		mounted.flushUpdates();

		expect(page()).toEqual({
			title: ['v2'],
			rows: ['Grace/v2', 'Linus/v2', 'Ada/v2'],
			keyed: ['Grace', 'Linus', 'Ada'],
			own: ['list:v2'],
			leaf: ['leaf:v2'],
		});
		expect(el.querySelectorAll('.shape-rows li > .deco')).toHaveLength(3);
		click('.title, .row, .mark');
		expect(mounted.calls).toEqual([
			['bump'],
			['pick', 2],
			['pick', 3],
			['pick', 1],
			['mark', 'list'],
			['mark', 'leaf'],
		]);
		expect(el.querySelector('#snippet')).toBeNull();
		expect(warn).not.toHaveBeenCalled();
	});
});

// PaneHost's snippet holds a child keyed by the marker's argument, so a new
// argument builds the stamp again and replaces the child. The child calls its
// `closed` callback when it is torn down, and again when the host's `go()`
// lets it. Beside the child is a cell that never changes, with a handler.
describe('snippets — each build of a stamp reads its own arguments', () => {
	async function replaced() {
		mounted = await mountView(PaneHost);
		mounted.instance.setState({ id: 'B' });
		await settled();
		expect(mounted.find('.closer').textContent).toBe('B');
		return mounted.instance;
	}

	it('the earlier build, while its child is torn down', async () => {
		const host = await replaced();
		expect(host.log).toEqual(['A']);
	});

	it('the earlier build, when its child calls back after it is gone', async () => {
		const host = await replaced();
		host.log.length = 0;
		host.go();
		await settled();
		expect(host.log).toEqual(['A', 'B']);
	});

	it('the next build, in a cell that never changes', async () => {
		const host = await replaced();
		host.log.length = 0;
		mounted.find('i').dispatchEvent(new MouseEvent('click', { bubbles: true }));
		expect(host.log).toEqual(['B']);
	});
});

// One Relay inside another, around a leaf with the marker. The outer Relay's
// snippet reaches the leaf through the inner one. Then the inner Relay
// declares the same snippet itself: the leaf and its marker stay, and the
// declaration is the same one, written once in Relay's template.
describe('snippets — a build belongs to the view that declared the snippet', () => {
	it('is not kept when another instance of that view declares it', async () => {
		picks.length = 0;
		mounted = await mountView(Relay);
		const leaf = mounted.find('.leaf');
		const click = () => mounted.find('button').dispatchEvent(new MouseEvent('click', { bubbles: true }));
		click();

		mounted.instance.setState({ pass: false });
		await settled();
		expect(mounted.find('.leaf')).toBe(leaf);
		click();
		expect(picks).toEqual([
			['outer', 'x'],
			['inner', 'x'],
		]);
	});
});
