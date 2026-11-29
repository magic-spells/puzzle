import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Chromium fires `change` from inside the remove() of a focused number field
// holding typed, uncommitted text; jsdom never does. A bound write (D147) that
// rendered inside that event re-entered the view's own patch, and the failed
// render destroyed the view. The runtime is served straight from client-runtime/.
const RT = join(dirname(fileURLToPath(import.meta.url)), '../client-runtime');

// {#if editing}<input type="number" value={ draft } @keydown:escape={ cancel() } />
// {:else}<button>edit</button>{/if}<p>{ draft }</p>
const PAGE = `<!doctype html><div id="host"></div>
<script type="importmap">{ "imports": { "@magic-spells/puzzle/formatters/manifest": "/rt/formatters/builtins-all.js" } }</script>
<script type="module">
import { PuzzleView } from '/rt/views/PuzzleView.js';
import { ViewNode } from '/rt/views/ViewNode.js';
const h = (tag, attrs, children = []) => new ViewNode(tag, attrs, children);
class Editor extends PuzzleView {
	created() { this.setState({ editing: true, draft: 1 }); }
	render() {
		const d = this.getData();
		return h('div', {}, [
			d.editing
				? h('input', { type: 'number', value: d.draft, '@keydown:escape': () => this.setState({ editing: false }), '@change:bind': this.__bind(null, 'draft', 'vn') })
				: h('button', {}, [h('text', { value: 'edit' })]),
			h('p', {}, [h('text', { value: String(d.draft) })]),
		]);
	}
}
window.editor = await new Editor({}).mount(document.getElementById('host'));
</script>`;

test('Escape on an edited number field hides it and keeps the view', async ({ page }) => {
	await page.route('http://bind.test/**', async (route) => {
		const { pathname } = new URL(route.request().url());
		if (pathname === '/') return route.fulfill({ body: PAGE, contentType: 'text/html' });
		route.fulfill({ body: await readFile(join(RT, pathname.slice(4))), contentType: 'text/javascript' });
	});
	await page.goto('http://bind.test/');
	await page.locator('input').selectText();
	await page.keyboard.type('7');
	await page.keyboard.press('Escape');

	await expect(page.locator('button')).toHaveText('edit');
	// Whatever the engine committed on removal (Chromium 7, WebKit nothing) is rendered.
	const { destroyed, draft } = await page.evaluate(() => ({ destroyed: editor.isDestroyed, draft: editor.getState().draft }));
	expect(destroyed).toBe(false);
	await expect(page.locator('p')).toHaveText(String(draft));
});
