// The prerendered body markup of every page the static, hybrid and
// locale-prefix builds write, pinned byte for byte (plan New-Render-Pipeline
// §9.3 item 4, §6.11: "Not changed: prerendered HTML bytes"). The builds are
// pretest's: build:static-docs, build:i18n (its last build is --hybrid) and
// build:locale-prefix. Content-hashed file names and the build id change with
// any runtime edit, so they are normalised first; everything else must match.
//
// A deliberate markup change updates the snapshot with `npx vitest run -u
// tests/ssg-body-markup.test.js` after the pretest builds.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const BUILDS = [
	'examples/static-docs/dist',
	'examples/i18n/dist',
	'tests/fixtures/locale-prefix-site/dist',
	'tests/fixtures/locale-prefix-hybrid/dist',
];

const body = (html) =>
	/<body[^>]*>([\s\S]*)<\/body>/
		.exec(html)[1]
		.replace(/-[A-Z2-7]{8}\.(js|css)\b/g, '-[hash].$1')
		.replace(/(name="puzzle-build" content=")[^"]*/g, '$1[build]');

describe('prerendered body markup', () => {
	it.each(BUILDS)('%s', (dist) => {
		// §9.3 item 4: the bytes of every prerendered page, with hashed names and the build id normalised.
		const pages = fs
			.readdirSync(path.join(ROOT, dist), { recursive: true })
			.filter((name) => name.endsWith('.html'))
			.sort();
		expect(pages.length).toBeGreaterThan(1);
		for (const page of pages) {
			expect(body(fs.readFileSync(path.join(ROOT, dist, page), 'utf8'))).toMatchSnapshot(page);
		}
	});
});
