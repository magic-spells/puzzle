#!/usr/bin/env node
// Bin shim for the `puzzle` CLI. The Go binary ships in a per-platform optional
// dependency (@magic-spells/puzzle-<platform>-<arch>); this resolves the one that
// matches the host (platform.js), then forwards argv + stdio + exit code to it.
import { spawnSync } from 'node:child_process';
import { PLATFORM_PACKAGES, resolveBinary } from './platform.js';

const { key, binPath } = resolveBinary();

if (!binPath) {
	// Printed as host → package, not as a bare host list: win32-arm64 and win32-x64
	// resolve the SAME package, and a plain list of keys would read as a promise of
	// two Windows binaries that do not exist.
	const supported = Object.entries(PLATFORM_PACKAGES)
		.map(([hostKey, name]) => `  - ${hostKey} → ${name}`)
		.join('\n');
	process.stderr.write(
		`puzzle: no prebuilt CLI binary available for this platform (${key}).\n\n` +
			`Prebuilt binaries ship for:\n${supported}\n\n` +
			`If you're on a supported platform, this usually means node_modules was\n` +
			`copied from a different OS/arch, or the install skipped optional deps\n` +
			`(--no-optional / --omit=optional). Reinstall on THIS machine:\n` +
			`  npm install\n\n` +
			`For unsupported platforms, build the CLI from source with Go:\n` +
			`  git clone https://github.com/magic-spells/puzzle\n` +
			`  cd puzzle/packages/puzzle/compiler && go build -o puzzle ./cmd/puzzle\n` +
			`  (on Windows use -o puzzle.exe)\n`
	);
	process.exit(1);
}

const result = spawnSync(binPath, process.argv.slice(2), { stdio: 'inherit' });
if (result.error) {
	process.stderr.write(`puzzle: failed to launch ${binPath}\n${result.error.message}\n`);
	process.exit(1);
}
process.exit(result.status === null ? 1 : result.status);
