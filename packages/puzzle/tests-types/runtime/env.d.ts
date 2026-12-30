/**
 * Ambient environment for type-checking client-runtime/ (`npm run
 * test:runtime-types`, tsconfig.runtime.json). Type-only and never shipped:
 * nothing here reaches a bundle or the published types/.
 */

// Build flags. The compiler substitutes each through esbuild `define`
// (compiler/internal/build bundleDefines); the runtime reads them behind a
// `typeof X === 'undefined'` guard so an unbundled import (vitest, SSG) still
// runs.
declare const __PUZZLE_DEV__: boolean;
declare const __PUZZLE_TAKEOVER__: boolean;
declare const __PUZZLE_CAPTURE__: boolean;
declare const __PUZZLE_HAS_I18N__: boolean;
declare const __PUZZLE_HAS_LOCALE_ROUTING__: boolean;
declare const __PUZZLE_HAS_PORTAL__: boolean;
declare const __PUZZLE_HAS_COMPONENT_SLOT__: boolean;
declare const __PUZZLE_HAS_CONDITIONAL_SLOT__: boolean;
declare const __PUZZLE_HAS_SNIPPETS__: boolean;
declare const __PUZZLE_HAS_RAW_HTML__: boolean;
declare const __PUZZLE_HAS_RAW_AT__: boolean;
declare const __PUZZLE_HAS_RAW_SANITIZE__: boolean;
declare const __PUZZLE_HAS_LAZY__: boolean;
declare const __PUZZLE_HAS_FLIP__: boolean;
declare const __PUZZLE_HAS_LISTENER_OPTIONS__: boolean;

// Proof mode for reused list rows (client-runtime/views/listBlock.js). A
// runtime switch, not a build flag: while it is a function, a development
// build proves every reused row and hands it one line for each row that fails.
declare var __PUZZLE_PROVE_ROWS__: ((report: string) => void) | undefined;

interface Window {
	/** The mounted app, published in dev builds for the DevTools bridge. */
	__PUZZLE_APP__?: any;
	/** Installed by the DevTools extension at document_start. */
	__PUZZLE_DEVTOOLS_HOOK__?: any;
	/** The DevTools console handle to the last inspected view or record (devtools.js). */
	$p?: unknown;
}

// The optional morph peer ships no declarations; types/morph.d.ts publishes the
// engine surface morph.js uses, so the constructor returns exactly that.
declare module '@magic-spells/morph-engine' {
	export const MorphEngine: new (
		options?: Record<string, any>
	) => import('../../types/morph.js').MorphEngine;
}

// The SSG entry (client-runtime/ssg) runs under Node and imports two builtins.
// @types/node is deliberately not loaded: its globals (a NodeJS.Timeout-typed
// setTimeout, `process`, `require`) would leak into the browser runtime's
// check. These shims cover exactly the calls the SSG makes.
declare module 'node:fs' {
	function readFileSync(path: string, encoding: 'utf8'): string;
	function existsSync(path: string): boolean;
	const promises: {
		mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>;
		writeFile(path: string, data: string): Promise<void>;
	};
	const fs: { readFileSync: typeof readFileSync; existsSync: typeof existsSync; promises: typeof promises };
	export default fs;
}

declare module 'node:path' {
	const path: {
		join(...parts: string[]): string;
		dirname(p: string): string;
		relative(from: string, to: string): string;
		isAbsolute(p: string): boolean;
		resolve(...parts: string[]): string;
	};
	export default path;
}

// The Vitest plugin (client-runtime/vitest) is Node tooling too: it spawns the
// compiler. Same rule as the SSG shims above — only the calls it makes.
declare module 'node:child_process' {
	function execFile(
		file: string,
		args: string[],
		options: { maxBuffer?: number; encoding: 'utf8' },
		callback: (error: Error | null, stdout: string, stderr: string) => void
	): unknown;
}

declare module 'node:buffer' {
	const Buffer: { from(data: string, encoding: 'base64'): { toString(): string } };
}

declare module 'node:url' {
	function fileURLToPath(url: URL | string): string;
}

declare module 'node:module' {
	function createRequire(url: string): { resolve(id: string): string };
}

declare module 'node:process' {
	const process: {
		env: Record<string, string | undefined>;
		execPath: string;
		platform: string;
		arch: string;
		cwd(): string;
	};
	export default process;
}
