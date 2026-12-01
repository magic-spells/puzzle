import { afterAll, afterEach } from 'vitest';

// Shared vitest setup. jsdom does not implement window.scrollTo, so every
// router navigation in a jsdom suite prints "Not implemented: window.scrollTo"
// to stderr. Stub it with a no-op (configurable, so suites like
// tests/router-scroll.test.js can install their own faithful stub on top).
if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
	Object.defineProperty(window, 'scrollTo', {
		value: () => {},
		writable: true,
		configurable: true,
	});
}

// Node 25+ defines its own global localStorage, undefined unless Node starts
// with --localstorage-file, and Vitest's jsdom environment keeps a global that
// already exists, so jsdom's working Storage stays hidden. Put jsdom's back.
if (typeof jsdom !== 'undefined') {
	Object.defineProperty(globalThis, 'localStorage', {
		value: jsdom.window.localStorage,
		configurable: true,
		writable: true,
	});
}

// Proof mode for reused list rows (client-runtime/views/listBlock.js) is on in
// every suite: each row a list returns from its cache is built a second time
// and compared with the cached one, and a row that differs fails the test.
// The hook is a global, so it also reaches a runtime copy this file never
// imported (vi.resetModules, a development bundle).
//
// A suite that counts how often a row's render function or a library function
// runs switches it off, because the second build would be counted too:
// `globalThis.__PUZZLE_PROVE_ROWS__ = undefined;` at the top of the file, or
// `vi.stubGlobal('__PUZZLE_PROVE_ROWS__', undefined)` in the one test.
const rowProofs = [];
globalThis.__PUZZLE_PROVE_ROWS__ = (report) => rowProofs.push(report);
const failOnRowProof = () => {
	if (rowProofs.length) throw new Error(rowProofs.splice(0).join('\n'));
};
afterEach(failOnRowProof);
// A render that lands after the last test's own check.
afterAll(failOnRowProof);
