// Finds the prebuilt CLI binary for this machine. Used by the `puzzle` shim
// (puzzle.js) and by the Vitest plugin, which runs the binary itself: a Node
// start for each .pzl file costs several times what compiling it does.
import { createRequire } from 'node:module';
import process from 'node:process';

const require = createRequire(import.meta.url);

// process.platform-process.arch → platform package name. There is deliberately no
// win32-arm64 PACKAGE — Windows runs the x64 binary under emulation — but there
// must still be a win32-arm64 ROW: a native ARM64 build of Node reports
// process.arch === 'arm64', so without this fold the key misses the table and the
// CLI dies on a platform the docs call supported. The x64 package's "cpu" field
// is widened to match, so npm actually installs it there.
/** @type {Record<string, string>} */
export const PLATFORM_PACKAGES = {
	'darwin-arm64': '@magic-spells/puzzle-darwin-arm64',
	'darwin-x64': '@magic-spells/puzzle-darwin-x64',
	'linux-x64': '@magic-spells/puzzle-linux-x64',
	'linux-arm64': '@magic-spells/puzzle-linux-arm64',
	'win32-x64': '@magic-spells/puzzle-win32-x64',
	'win32-arm64': '@magic-spells/puzzle-win32-x64',
};

/**
 * The binary for the running platform. `binPath` is undefined when no package
 * covers the platform, or the one that does is not installed.
 *
 * @returns {{ key: string, binPath: string | undefined }}
 */
export function resolveBinary() {
	const key = `${process.platform}-${process.arch}`;
	const pkg = PLATFORM_PACKAGES[key];
	if (!pkg) return { key, binPath: undefined };
	// The Windows binary carries the .exe suffix the platform requires to run it;
	// every other target ships an extensionless `bin/puzzle`.
	const binName = process.platform === 'win32' ? 'puzzle.exe' : 'puzzle';
	try {
		// Resolve THROUGH the platform package so wrong-arch node_modules (copied
		// between machines) don't accidentally resolve a mismatched binary.
		return { key, binPath: require.resolve(`${pkg}/bin/${binName}`) };
	} catch {
		return { key, binPath: undefined };
	}
}
