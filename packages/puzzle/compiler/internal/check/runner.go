package check

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"

	"github.com/magic-spells/puzzle/compiler/internal/fsutil"
)

const missingTypeScriptMessage = "puzzle check needs TypeScript: npm install -D typescript"

const minTypeScriptMajor = 7

const oldTypeScriptMessage = "puzzle check needs TypeScript 7 or later, found %s: npm install -D typescript@latest"

const missingNodeMessage = "puzzle check needs Node.js on PATH: it runs the app's TypeScript compiler"

var tscDiagnosticRE = regexp.MustCompile(`^(.+)\(([0-9]+),([0-9]+)\): error TS[0-9]+: (.*)$`)

// Run regenerates the virtual workspace and invokes the app-local TypeScript
// compiler, returning the number of .pzl files checked. A TypeScript diagnostic
// failure is returned as already-formatted text so the CLI's ordinary error path
// prints it once and exits non-zero.
func Run(appRoot string) (int, error) {
	return run(context.Background(), appRoot, workspace)
}

// RunDev is Run for `puzzle dev`, which checks again after each save: a done ctx
// stops the compiler.
func RunDev(ctx context.Context, appRoot string) (int, error) {
	return run(ctx, appRoot, devWorkspace)
}

// TypeErrors is the error of a run that finished and found mistakes in the app,
// as opposed to one that could not run.
type TypeErrors struct {
	// Text is the diagnostics, one or more lines each, already positioned.
	Text string
}

func (e *TypeErrors) Error() string { return e.Text }

// Count is how many diagnostics Text holds. A diagnostic's further lines are indented.
func (e *TypeErrors) Count() int {
	n := 0
	for _, line := range strings.Split(e.Text, "\n") {
		if line != "" && line[0] != ' ' && line[0] != '\t' {
			n++
		}
	}
	return n
}

func run(ctx context.Context, appRoot, workspace string) (int, error) {
	root, err := filepath.Abs(appRoot)
	if err != nil {
		return 0, err
	}
	// "You are not in a Puzzle project" is checked before "TypeScript is not
	// installed": a wrong working directory would otherwise be reported as a
	// missing dependency.
	if _, err := sourceDir(root); err != nil {
		return 0, err
	}
	tool, err := resolveTSC(root)
	if err != nil {
		return 0, err
	}
	if err := requireTypeScript7(tool); err != nil {
		return 0, err
	}
	result, err := generate(root, workspace)
	if err != nil {
		return 0, err
	}

	args := []string{"--noEmit", "--pretty", "false", "-p", filepath.Join(".puzzle", workspace)}
	cmd := tool.command(ctx, args...)
	cmd.Dir = root
	output, runErr := cmd.CombinedOutput()
	if ctx.Err() != nil {
		return result.Files, ctx.Err()
	}
	if runErr == nil {
		return result.Files, emitDiagnosticsError(result)
	}
	var exitErr *exec.ExitError
	if !errors.As(runErr, &exitErr) {
		return result.Files, fmt.Errorf("run TypeScript: %w", runErr)
	}

	formatted := strings.TrimSuffix(remapTSCOutput(root, string(output), result.tableIndex(root)), "\n")
	// A .pzl that failed to compile is reported alongside the type errors: it is
	// a real failure of this run, and it is the reason the file is absent from
	// everything tsc just checked.
	if len(result.Diagnostics) > 0 {
		formatted = strings.TrimSuffix(strings.Join(result.Diagnostics, "\n")+"\n"+formatted, "\n")
	}
	if strings.TrimSpace(formatted) == "" {
		return result.Files, fmt.Errorf("TypeScript exited with status %d", exitErr.ExitCode())
	}
	return result.Files, &TypeErrors{Text: formatted}
}

// requireTypeScript7 enforces the floor: puzzle check writes a config only
// TypeScript 7 and later accept (no baseUrl, no node10 resolution), so an
// older compiler is stopped before it reports that config as broken.
func requireTypeScript7(tool tscTool) error {
	if tool.version != "" {
		return checkTypeScriptVersion("Version " + tool.version)
	}
	output, err := tool.command(context.Background(), "--version").CombinedOutput()
	if err != nil {
		return fmt.Errorf("read TypeScript version: %w", err)
	}
	return checkTypeScriptVersion(string(output))
}

// checkTypeScriptVersion reads `tsc --version` output, `Version 7.0.2` (a
// prerelease suffix such as `7.1.0-beta` included), and rejects a major below 7.
func checkTypeScriptVersion(output string) error {
	output = strings.TrimSpace(output)
	var major, minor int
	if _, err := fmt.Sscanf(output, "Version %d.%d", &major, &minor); err != nil {
		return fmt.Errorf("read TypeScript version: unexpected output %q", output)
	}
	if major < minTypeScriptMajor {
		return fmt.Errorf(oldTypeScriptMessage, strings.TrimPrefix(output, "Version "))
	}
	return nil
}

// tscTool is the app's TypeScript compiler. TypeScript 7 is a native program in
// a per-platform package, and its tsc is a JavaScript file that only finds and
// starts it, so check runs the program itself and saves a Node start. An install
// laid out in a way nativeTSC does not know runs as `node <entry>`.
//
// The `.bin` shims are deliberately not used: the Windows one is a `tsc.cmd`
// batch file that has to go through `cmd.exe /s`, which strips the quotes Go put
// around a path containing a space and runs `C:\Users\Cory` instead of the
// compiler (D165).
type tscTool struct {
	native  string // the platform package's executable, or "" to use node
	node    string
	entry   string // typescript/bin/tsc
	version string // from typescript/package.json, or "" when unreadable
}

func (t tscTool) command(ctx context.Context, args ...string) *exec.Cmd {
	if t.native != "" {
		return exec.CommandContext(ctx, t.native, args...)
	}
	return exec.CommandContext(ctx, t.node, append([]string{t.entry}, args...)...)
}

func emitDiagnosticsError(result *Result) error {
	if len(result.Diagnostics) == 0 {
		return nil
	}
	return &TypeErrors{Text: strings.Join(result.Diagnostics, "\n")}
}

// resolveTSC finds the app's own TypeScript compiler, walking up lexically
// from the app directory, so a workspace root's hoisted install is found. It
// targets the package's own `bin/tsc` entry — what every `.bin` shim points
// at, under npm, pnpm, and yarn layouts alike — rather than the shim, so the
// command never depends on a platform shell. Node is needed only when the
// native executable is not found beside it.
func resolveTSC(appRoot string) (tscTool, error) {
	entry := fsutil.FindUp(appRoot, filepath.Join("node_modules", "typescript", "bin", "tsc"))
	if entry == "" {
		return tscTool{}, errors.New(missingTypeScriptMessage)
	}
	packageDir := filepath.Dir(filepath.Dir(entry))
	tool := tscTool{entry: entry, version: packageVersion(packageDir)}
	if tool.native = nativeTSC(packageDir, tool.version, runtime.GOOS, runtime.GOARCH); tool.native != "" {
		return tool, nil
	}
	node, err := exec.LookPath("node")
	if err != nil {
		return tscTool{}, errors.New(missingNodeMessage)
	}
	tool.node = node
	return tool, nil
}

// nativeTSC returns the TypeScript executable for this machine from the platform
// package installed with packageDir, the typescript package, or "". It looks
// where a package manager puts a dependency of typescript: beside it (npm, yarn,
// and pnpm once the link is resolved) or nested inside it. A copy of another
// version is not the app's compiler.
func nativeTSC(packageDir, version, goos, goarch string) string {
	if version == "" {
		return ""
	}
	platform, exe := goos, "tsc"
	if goos == "windows" {
		platform, exe = "win32", "tsc.exe"
	}
	archs := []string{goarch}
	if goarch == "amd64" {
		archs = []string{"x64"}
		if goos == "windows" {
			// Puzzle's x64 build also serves Windows on ARM, where npm installs the
			// arm64 TypeScript.
			archs = append(archs, "arm64")
		}
	}
	dirs := []string{packageDir}
	if real, err := filepath.EvalSymlinks(packageDir); err == nil && real != packageDir {
		dirs = []string{real, packageDir}
	}
	for _, dir := range dirs {
		for _, modules := range []string{filepath.Join(dir, "node_modules"), filepath.Dir(dir)} {
			for _, arch := range archs {
				platformDir := filepath.Join(modules, "@typescript", "typescript-"+platform+"-"+arch)
				path := filepath.Join(platformDir, "lib", exe)
				if packageVersion(platformDir) == version && fsutil.FileExists(path) {
					return path
				}
			}
		}
	}
	return ""
}

// packageVersion reads the version in dir's package.json, or "".
func packageVersion(dir string) string {
	data, err := os.ReadFile(filepath.Join(dir, "package.json"))
	if err != nil {
		return ""
	}
	var manifest struct {
		Version string `json:"version"`
	}
	if json.Unmarshal(data, &manifest) != nil {
		return ""
	}
	return manifest.Version
}

func remapTSCOutput(appRoot, output string, tables map[string]*SegmentTable) string {
	if output == "" {
		return ""
	}
	trailingNewline := strings.HasSuffix(output, "\n")
	lines := strings.Split(strings.TrimSuffix(output, "\n"), "\n")
	for i, line := range lines {
		line = strings.TrimSuffix(line, "\r")
		match := tscDiagnosticRE.FindStringSubmatch(line)
		if match == nil {
			lines[i] = line
			continue
		}
		lineNo, lineErr := strconv.Atoi(match[2])
		colNo, colErr := strconv.Atoi(match[3])
		if lineErr != nil || colErr != nil {
			lines[i] = line
			continue
		}
		path := match[1]
		if !filepath.IsAbs(path) {
			path = filepath.Join(appRoot, filepath.FromSlash(path))
		}
		table := tables[filepath.Clean(path)]
		if table == nil {
			lines[i] = line
			continue
		}
		pos, ok := table.Remap(lineNo, colNo)
		if !ok {
			lines[i] = line
			continue
		}
		lines[i] = fmt.Sprintf("%s:%d:%d: %s", table.Source, pos.Line, pos.Column, match[4])
	}
	formatted := strings.Join(lines, "\n")
	if trailingNewline {
		formatted += "\n"
	}
	return formatted
}

// HasTypeScript reports whether the app under appRoot has its own TypeScript
// compiler installed, without running it. `puzzle check --fix` asks first so
// an app with nothing to type-check with still gets its upgrade (D199).
func HasTypeScript(appRoot string) bool {
	root, err := filepath.Abs(appRoot)
	if err != nil {
		return false
	}
	_, err = resolveTSC(root)
	return err == nil
}
