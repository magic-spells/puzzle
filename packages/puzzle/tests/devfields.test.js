// @vitest-environment jsdom
//
// Typed text across a template swap or a dev reload (D209). The browser half is in
// tests-browser/hot-update.spec.js.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFields, readStoredFields, restoreFields } from '../client-runtime/devfields.js';
import { restoreViewsFromStorage } from '../client-runtime/devstate.js';
import { ViewManager } from '../client-runtime/views/viewManager.js';
import { ViewNode } from '../client-runtime/views/ViewNode.js';

const h = (tag, attrs = {}, children = []) => new ViewNode(tag, attrs, children);
const $ = (selector) => document.querySelector(selector);
const page = (html) => (document.body.innerHTML = html);
const stored = () => JSON.parse(JSON.stringify(readStoredFields()));

beforeEach(() => page(''));
afterEach(() => page(''));

describe('what goes to storage', () => {
	it.each([
		'<input autocomplete="cc-number">',
		'<input autocomplete="section-a billing cc-csc">',
		'<input autocomplete="one-time-code">',
		'<input autocomplete="current-password">',
		'<input type="password">',
		'<input name="cardNumber">',
		'<input id="card_number">',
		'<input placeholder="CVC">',
		'<input aria-label="Security code">',
		'<input name="user_otp">',
	])('leaves out %s', (html) => {
		page(html);
		$('input').value = '4242';
		expect(JSON.stringify(stored())).not.toContain('4242');
	});

	it.each(['<input name="email">', '<input id="shipping">', '<input name="discard">', '<input placeholder="Company">'])(
		'keeps %s',
		(html) => {
			page(html);
			$('input').value = 'typed';
			expect(stored()[0].value).toBe('typed');
		}
	);

	it('leaves out a password that the page is showing', () => {
		const manager = new ViewManager(document.body);
		manager.render(h('input', { type: 'password', id: 'p' }));
		$('input').value = 'hunter2';
		manager.render(h('input', { type: 'text', id: 'p' }));
		expect($('input').type).toBe('text');
		expect(JSON.stringify(stored())).not.toContain('hunter2');
	});
});

describe('restoring', () => {
	it('leaves a control that is still on the page alone, wherever it moved', () => {
		page('<input><input>');
		const [a, b] = document.querySelectorAll('input');
		a.value = 'a';
		b.value = 'b';
		const before = readFields();
		document.body.append(a);
		restoreFields(before);
		expect([a.value, b.value]).toEqual(['a', 'b']);
	});

	it('keeps a choice by its value', () => {
		page('<select><option>LA</option><option>SF</option></select>');
		$('select').value = 'SF';
		const before = stored();
		page('<select><option>SF</option><option>NY</option><option>LA</option></select>');
		$('select').value = 'LA';
		page('<select><option>NY</option><option>LA</option><option>SF</option></select>');
		restoreFields(before);
		expect($('select').value).toBe('SF');
		page('<select><option>NY</option><option>LA</option></select>');
		restoreFields(before);
		expect($('select').value).toBe('NY');
	});

	it('does not count a disabled prompt as a choice', () => {
		page('<select><option disabled>Pick</option><option>A</option></select>');
		$('select').value = 'A';
		expect(stored()[0].value).toBeUndefined();
	});

	it('leaves what the new code has set', () => {
		page('<input id="i">');
		$('#i').value = 'typed';
		const before = stored();
		page('<input id="i">');
		$('#i').value = 'from mounted()';
		restoreFields(before);
		expect($('#i').value).toBe('from mounted()');
	});

	it('leaves a control the template has just bound, even to what it already showed', () => {
		page('<main></main><input id="i">');
		$('#i').value = 'typed';
		const manager = new ViewManager($('main'));
		manager.render(h('input', { id: 'other' }));
		const before = readFields();
		$('body > #i').remove();
		manager.render(h('input', { id: 'i', value: '' }));
		restoreFields(before);
		expect($('#i').value).toBe('');
	});

	it('does nothing on another URL', () => {
		page('<input id="i">');
		$('#i').value = 'typed';
		const fields = stored();
		for (const [url, value] of [['http://elsewhere/', ''], [location.href, 'typed']]) {
			page('<input id="i">');
			restoreViewsFromStorage({ t: 0, store: {}, views: [], fields, url });
			expect($('#i').value).toBe(value);
		}
	});
});
