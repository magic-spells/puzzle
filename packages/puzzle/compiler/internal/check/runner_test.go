package check

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

func TestFabricatedTSCOutputRemapsExactly(t *testing.T) {
	source := []byte(`<puzzle-view>
  <p>{ person.name.upper }</p>
</puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {
  person = { name: 123 };
}
</script>
`)
	root := t.TempDir()
	generatedPath := ".puzzle/check/src/views/Home.pzl.ts"
	files, err := emitFiles(source, "app/views/Home.pzl", strings.TrimSuffix(generatedPath, ".ts"), filepath.Join(root, "app", "assets"))
	if err != nil {
		t.Fatal(err)
	}
	virtual := virtualFileWithExtension(t, files, ".ts")
	offset := strings.LastIndex(string(virtual.Contents), "upper")
	if offset < 0 {
		t.Fatal("generated output missing upper")
	}
	line, column := utf16LineColumn(virtual.Contents, offset)
	tables := map[string]*SegmentTable{
		filepath.Join(root, filepath.FromSlash(generatedPath)): virtual.Table,
	}
	input := filepath.ToSlash(generatedPath) + "(" + strconv.Itoa(line) + "," + strconv.Itoa(column) + "): error TS2339: Property 'upper' does not exist on type 'number'.\n" +
		"app/models/user.ts(4,2): error TS2322: Type 'number' is not assignable to type 'string'.\n"
	got := remapTSCOutput(root, input, tables)
	want := "app/views/Home.pzl:2:20: Property 'upper' does not exist on type 'number'.\n" +
		"app/models/user.ts(4,2): error TS2322: Type 'number' is not assignable to type 'string'.\n"
	if got != want {
		t.Fatalf("remapped output mismatch\nwant:\n%s\ngot:\n%s", want, got)
	}
}

func TestFabricatedJSMirrorOutputRemapsExactly(t *testing.T) {
	source := []byte(`<puzzle-view><p>{ title }</p></puzzle-view>
<script>
export default class Home extends Object {
  suspicious() {
    const value = 1;
    return value.toUpperCase();
  }
}
</script>
`)
	root := t.TempDir()
	files, err := emitFiles(source, "app/views/Home.pzl", ".puzzle/check/src/views/Home.pzl", filepath.Join(root, "app", "assets"))
	if err != nil {
		t.Fatal(err)
	}
	mirror := virtualFileWithExtension(t, files, ".js")
	offset := strings.Index(string(mirror.Contents), "toUpperCase")
	if offset < 0 {
		t.Fatal("JS mirror missing toUpperCase")
	}
	line, column := utf16LineColumn(mirror.Contents, offset)
	tables := map[string]*SegmentTable{
		filepath.Join(root, filepath.FromSlash(mirror.GeneratedPath)): mirror.Table,
	}
	input := mirror.GeneratedPath + "(" + strconv.Itoa(line) + "," + strconv.Itoa(column) + "): error TS2339: fabricated JS diagnostic\n"
	got := remapTSCOutput(root, input, tables)
	want := "app/views/Home.pzl:6:18: fabricated JS diagnostic\n"
	if got != want {
		t.Fatalf("remapped JS output mismatch\nwant:\n%s\ngot:\n%s", want, got)
	}
}

func TestMissingTSCMessage(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "app"), 0o755); err != nil {
		t.Fatal(err)
	}
	_, err := Run(root)
	if err == nil {
		t.Fatal("expected missing TypeScript error")
	}
	if got := err.Error(); got != missingTypeScriptMessage {
		t.Fatalf("error = %q, want %q", got, missingTypeScriptMessage)
	}
}

func TestOutsideProjectMessage(t *testing.T) {
	_, err := Run(t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "no app/ directory") {
		t.Fatalf("error = %v, want the not-a-Puzzle-project message", err)
	}
}

func TestRunWithLiveTSC(t *testing.T) {
	root := liveTSCApp(t)
	viewDir := filepath.Join(root, "app", "views")
	if err := os.MkdirAll(viewDir, 0o755); err != nil {
		t.Fatal(err)
	}
	source := `<puzzle-view><p>{ round(value).upper }</p></puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView { value = 123; }
</script>
`
	if err := os.WriteFile(filepath.Join(viewDir, "Home.pzl"), []byte(source), 0o644); err != nil {
		t.Fatal(err)
	}

	_, err := Run(root)
	if err == nil {
		t.Fatal("expected template type error")
	}
	want := "app/views/Home.pzl:1:32: Property 'upper' does not exist on type 'number'."
	if got := err.Error(); got != want {
		t.Fatalf("live tsc output mismatch\nwant: %s\ngot:  %s", want, got)
	}
}

// A template reads what data() returns, not the view instance. Each of these
// correct views was reported against the class's own declared fields, or
// against the index signature that stood in for the rest — or, for
// Object.values and entries, as unknown values inferred from untyped data.
func TestLiveTSCTemplateReadsDataNotTheInstance(t *testing.T) {
	const objectWalks = `{#for user in Object.values(users)}<i>{ user.name }</i>{/for}{#for pair in Object.entries(users)}<i>{ pair[1].name }</i>{/for}{ Object.values(users).map(u => u.name).join(', ') }`
	for _, tc := range []struct{ name, template, members string }{
		{"private field mirrored in data()", "{ count }", "private count = 0;\n  data() { return { count: this.count }; }"},
		{"nullable field normalised in data()", "{ user.name }", "user: { name: string } | null = null;\n  data() { return { user: this.user ?? { name: 'guest' } }; }"},
		{"data key named like a view member", "{ events.length }", "data() { return { events: [{ title: 'Launch' }] }; }"},
		{"data()-only key read with a dot", "{ total }", "data() { return { total: 3 }; }"},
		{"Object.values and entries over a data()-only key", objectWalks, "data() { return { users: { a: { name: 'A' } } }; }"},
		{"Object.values and entries over a declared field", objectWalks, "users: Record<string, { name: string }> = {};\n  data() { return { users: this.users }; }"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := liveTSCApp(t)
			if err := os.WriteFile(filepath.Join(root, "tsconfig.json"), []byte(`{"compilerOptions":{"strict":true,"noPropertyAccessFromIndexSignature":true}}`), 0o644); err != nil {
				t.Fatal(err)
			}
			writeLiveView(t, root, `<puzzle-view><p>`+tc.template+`</p></puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {
  `+tc.members+`
}
</script>
`)
			if _, err := Run(root); err != nil {
				t.Fatalf("a template reading data() must check clean: %v", err)
			}
		})
	}
}

func TestPlainJSScriptUncheckedByDefault(t *testing.T) {
	root := liveTSCApp(t)
	writeLiveView(t, root, plainJSComponent("value + 1"))

	if _, err := Run(root); err != nil {
		t.Fatalf("type-suspicious legal JavaScript must remain unchecked by default: %v", err)
	}
}

// With no app tsconfig the check is not strict. TypeScript 7 defaults
// strict on, and a JavaScript field first assigned in a lifecycle method is
// inferred as possibly undefined — examples/stress failed with
// `'__d.stats' is possibly 'undefined'`.
func TestNoAppTsconfigIsNotStrict(t *testing.T) {
	root := liveTSCApp(t)
	writeLiveView(t, root, `<puzzle-view><p>{ stats.count }</p></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {
  mounted() { this.stats = { count: 0 }; }
}
</script>
`)
	if _, err := Run(root); err != nil {
		t.Fatalf("a plain-JavaScript app with no tsconfig must not be checked strictly: %v", err)
	}
}

func TestPlainJSTemplateErrorsAreReported(t *testing.T) {
	root := liveTSCApp(t)
	writeLiveView(t, root, plainJSComponent("round(value).upper"))

	_, err := Run(root)
	if err == nil {
		t.Fatal("expected checked template expression to fail")
	}
	want := "app/views/Home.pzl:1:32: Property 'upper' does not exist on type 'number'."
	if got := err.Error(); got != want {
		t.Fatalf("plain-JS template diagnostic mismatch\nwant: %s\ngot:  %s", want, got)
	}
}

func liveTSCApp(t *testing.T) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the node_modules symlink fixture is Unix-only")
	}
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node not available on PATH")
	}
	packageRoot, err := filepath.Abs(filepath.Join("..", "..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	// The app's own TypeScript install is what puzzle check resolves, so the
	// fixture links this package's copy in as the scratch app's.
	typescriptDir := filepath.Join(packageRoot, "node_modules", "typescript")
	if _, err := os.Stat(filepath.Join(typescriptDir, "bin", "tsc")); err != nil {
		t.Skip("typescript not installed in the package's node_modules")
	}
	root := t.TempDir()
	moduleDir := filepath.Join(root, "node_modules", "@magic-spells")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(packageRoot, filepath.Join(moduleDir, "puzzle")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(typescriptDir, filepath.Join(root, "node_modules", "typescript")); err != nil {
		t.Fatal(err)
	}
	return root
}

// The Windows `.bin/tsc.cmd` shim had to be run through `cmd.exe /d /s /c`,
// which strips the quotes Go puts around a path containing a space — so
// `puzzle check` could not run at all from a directory like "My Projects".
// Resolving the TypeScript package's own JS entry and running it under node
// takes the shell out of the picture on every OS.
func TestTSCRunsUnderNodeFromAPathWithSpaces(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node not available on PATH")
	}
	root := filepath.Join(t.TempDir(), "my app")
	binDir := filepath.Join(root, "node_modules", "typescript", "bin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// A non-executable stand-in for tsc: nothing about the invocation may depend
	// on the exec bit or on a `.bin` shim, only on node reading the file.
	entry := filepath.Join(binDir, "tsc")
	if err := os.WriteFile(entry, []byte("console.log('Version 7.0.2');\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tool, err := resolveTSC(root)
	if err != nil {
		t.Fatalf("resolveTSC: %v", err)
	}
	if tool.entry != entry {
		t.Fatalf("entry = %q, want the typescript package entry %q", tool.entry, entry)
	}
	if err := requireTypeScript7(tool); err != nil {
		t.Fatalf("requireTypeScript7: %v", err)
	}
}

// npm and Yarn workspaces hoist an app's typescript to the workspace root's
// node_modules, where Node finds it by walking up from the app.
func TestResolveTSCFindsAWorkspaceHoistedInstall(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node not available on PATH")
	}
	workspace := t.TempDir()
	entry := filepath.Join(workspace, "node_modules", "typescript", "bin", "tsc")
	if err := os.MkdirAll(filepath.Dir(entry), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(entry, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	tool, err := resolveTSC(filepath.Join(workspace, "apps", "web"))
	if err != nil || tool.entry != entry {
		t.Fatalf("resolveTSC = %q, %v; want the workspace root's %q", tool.entry, err, entry)
	}
}

// TypeScript 7 is a native program, so an app whose install has it is checked
// with no Node on PATH at all.
func TestNativeTSCIsFoundWhereEachPackageManagerPutsIt(t *testing.T) {
	write := func(path, data string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(data), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	install := func(modules, platform, exe, version string) string {
		dir := filepath.Join(modules, "@typescript", "typescript-"+platform)
		write(filepath.Join(dir, "package.json"), `{"version":"`+version+`"}`)
		path := filepath.Join(dir, "lib", exe)
		write(path, "")
		return path
	}

	hoisted := t.TempDir()
	want := install(hoisted, "darwin-arm64", "tsc", "7.1.0")
	if got := nativeTSC(filepath.Join(hoisted, "typescript"), "7.1.0", "darwin", "arm64"); got != want {
		t.Errorf("hoisted: got %q, want %q", got, want)
	}
	if got := nativeTSC(filepath.Join(hoisted, "typescript"), "7.2.0", "darwin", "arm64"); got != "" {
		t.Errorf("another version was used: %q", got)
	}
	if got := nativeTSC(filepath.Join(hoisted, "typescript"), "7.1.0", "linux", "amd64"); got != "" {
		t.Errorf("another platform was used: %q", got)
	}

	// nativeTSC resolves links, and the temp dir can be one (macOS) or a short
	// 8.3 name (Windows).
	temp, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	nested := filepath.Join(temp, "typescript")
	want = install(filepath.Join(nested, "node_modules"), "linux-x64", "tsc", "7.1.0")
	if got := nativeTSC(nested, "7.1.0", "linux", "amd64"); got != want {
		t.Errorf("nested: got %q, want %q", got, want)
	}

	arm := t.TempDir()
	want = install(arm, "win32-arm64", "tsc.exe", "7.1.0")
	if got := nativeTSC(filepath.Join(arm, "typescript"), "7.1.0", "windows", "amd64"); got != want {
		t.Errorf("Windows on ARM: got %q, want %q", got, want)
	}

	if runtime.GOOS == "windows" {
		return // the pnpm layout needs a symlink
	}
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	store := filepath.Join(root, ".pnpm", "typescript@7.1.0", "node_modules")
	want = install(store, "linux-arm64", "tsc", "7.1.0")
	write(filepath.Join(store, "typescript", "package.json"), "{}")
	link := filepath.Join(root, "typescript")
	if err := os.Symlink(filepath.Join(store, "typescript"), link); err != nil {
		t.Fatal(err)
	}
	if got := nativeTSC(link, "7.1.0", "linux", "arm64"); got != want {
		t.Errorf("pnpm: got %q, want %q", got, want)
	}
}

func TestRunChecksWithoutNode(t *testing.T) {
	root := liveTSCApp(t)
	tool, err := resolveTSC(root)
	if err != nil {
		t.Fatal(err)
	}
	if tool.native == "" {
		t.Fatalf("no native compiler found beside %s", tool.entry)
	}
	t.Setenv("PATH", "")
	writeLiveView(t, root, plainJSComponent("value"))
	if _, err := Run(root); err != nil {
		t.Fatal(err)
	}
	writeLiveView(t, root, plainJSComponent("round('a', 1, 2)"))
	if _, err := Run(root); err == nil || !strings.Contains(err.Error(), "app/views/Home.pzl:1:") {
		t.Fatalf("want a positioned type error, got %v", err)
	}
}

// An older compiler stops the run before anything is generated: the config
// puzzle check writes is a TypeScript 7 config.
func TestRunRefusesTypeScriptBefore7(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node not available on PATH")
	}
	root := t.TempDir()
	binDir := filepath.Join(root, "node_modules", "typescript", "bin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(binDir, "tsc"), []byte("console.log('Version 5.9.2');\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	writeLiveView(t, root, plainJSComponent("value"))
	_, err := Run(root)
	want := "puzzle check needs TypeScript 7 or later, found 5.9.2: npm install -D typescript@latest"
	if err == nil || err.Error() != want {
		t.Fatalf("Run = %v, want %q", err, want)
	}
	if _, err := os.Stat(filepath.Join(root, ".puzzle")); !os.IsNotExist(err) {
		t.Fatalf("a refused run must not generate the workspace: %v", err)
	}
}

func writeLiveView(t *testing.T, root, source string) {
	t.Helper()
	viewDir := filepath.Join(root, "app", "views")
	if err := os.MkdirAll(viewDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(viewDir, "Home.pzl"), []byte(source), 0o644); err != nil {
		t.Fatal(err)
	}
}

func plainJSComponent(templateExpression string) string {
	return `<puzzle-view><p>{ ` + templateExpression + ` }</p></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {
  value = 123;

  suspiciousButLegalJS() {
    const value = 1;
    return value.toUpperCase();
  }
}
</script>
`
}

// tsc prints an absolute path whenever the file is not under the cwd it was
// invoked with; the remapper must recognize it the same as the relative form.
func TestRemapTSCOutputAbsolutePath(t *testing.T) {
	root := t.TempDir()
	source := []byte("<puzzle-view><p>{ a }</p></puzzle-view>\n<script lang=\"ts\">\n" +
		"import { PuzzleView } from '@magic-spells/puzzle';\n" +
		"export default class Home extends PuzzleView {}\n" +
		"const x = broken;\n</script>\n")
	generatedBase := ".puzzle/check/src/views/Home.pzl"
	files, err := emitFiles(source, "app/views/Home.pzl", generatedBase, "")
	if err != nil {
		t.Fatal(err)
	}
	v := files[0]
	v.Table.generatedBytes = v.Contents
	v.Table.sourceBytes = source
	abs := filepath.Join(root, filepath.FromSlash(generatedBase+".ts"))
	tables := map[string]*SegmentTable{filepath.Clean(abs): v.Table}

	line, column := utf16LineColumn(v.Contents, strings.Index(string(v.Contents), "broken"))
	in := abs + "(" + strconv.Itoa(line) + "," + strconv.Itoa(column) + "): error TS2304: Cannot find name 'broken'.\n"
	got := remapTSCOutput(root, in, tables)
	want := "app/views/Home.pzl:5:11: Cannot find name 'broken'.\n"
	if got != want {
		t.Fatalf("absolute-path diagnostic not remapped\nwant: %q\ngot:  %q", want, got)
	}
}

// A Windows path carries a drive-letter colon inside the file field; the
// diagnostic pattern must still split it correctly (WS1 runs this suite there).
func TestWindowsDriveLetterDiagnosticParses(t *testing.T) {
	line := `C:\proj\.puzzle\check\src\views\Home.pzl.ts(3,11): error TS2304: Cannot find name 'broken'.`
	m := tscDiagnosticRE.FindStringSubmatch(line)
	if m == nil {
		t.Fatal("Windows drive-letter diagnostic did not parse")
	}
	if m[1] != `C:\proj\.puzzle\check\src\views\Home.pzl.ts` || m[2] != "3" || m[3] != "11" {
		t.Fatalf("path/line/col = %q %q %q", m[1], m[2], m[3])
	}
	if m[4] != "Cannot find name 'broken'." {
		t.Fatalf("message = %q", m[4])
	}
}

// The generated tsconfig extends the app's, so any option the app sets reaches
// the check. Each case here made a clean app report failures before the
// generated config started pinning the option down.
func TestAppTsconfigVariantsDoNotBreakTheCheck(t *testing.T) {
	cases := []struct {
		name string
		cfg  string
	}{
		// ".puzzle" in the app's exclude list is rewritten relative to the
		// generated config and would exclude the whole virtual workspace.
		{"exclude-puzzle", `{"compilerOptions":{"strict":true},"exclude":[".puzzle","node_modules"]}`},
		{"composite", `{"compilerOptions":{"composite":true,"strict":true}}`},
		// An app rootDir puts every emitted file outside it (TS6059).
		{"rootDir", `{"compilerOptions":{"rootDir":"app","strict":true}}`},
		{"files", `{"files":["app/other.ts"],"compilerOptions":{"strict":true}}`},
		// Synthetic loop bindings are not authored code.
		{"noUnused", `{"compilerOptions":{"noUnusedLocals":true,"noUnusedParameters":true,"strict":true}}`},
		{"include-only-app", `{"include":["app"],"compilerOptions":{"strict":true}}`},
		{"outDir-dist", `{"compilerOptions":{"outDir":"dist","noEmit":false,"strict":true}}`},
		// A sparse config leaves target/moduleResolution at their ancient
		// defaults, which reports errors inside the framework's own .d.ts files.
		{"sparse", `{"compilerOptions":{"strict":true}}`},
		// TypeScript 7 rejects all three legacy settings. The generated config
		// must replace inherited paths as well as clearing baseUrl and node10.
		{"legacy-resolution", `{"compilerOptions":{"baseUrl":".","module":"CommonJS","moduleResolution":"node","paths":{"@/*":["app/*"],"legacy/*":["app/*"]},"strict":true}}`},
		// The app's own alias, in a config with a comment and trailing commas:
		// the generated config writes paths, so it used to drop this one and
		// report "Cannot find module '~/models/value'".
		{"app-paths", "{\n  // aliases\n  \"compilerOptions\": {\"paths\": {\"~/*\": [\"./app/*\"],}, \"strict\": true,},\n}"},
		{"module-nodenext", `{"compilerOptions":{"module":"nodenext","strict":true}}`},
	}
	clean := `<puzzle-view><p>{ value }</p></puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView { value = 1; }
</script>
`
	unusedLoopBinding := `<puzzle-view>{#for item in items}<p>ok</p>{/for}</puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView { items = [1, 2]; }
</script>
`
	aliasImport := `<puzzle-view><p>{ value }</p></puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
import { value } from '@/models/value';
export default class Home extends PuzzleView { value = value; }
</script>
`
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			root := liveTSCApp(t)
			view := clean
			if tc.name == "noUnused" {
				view = unusedLoopBinding
			} else if tc.name == "legacy-resolution" || tc.name == "app-paths" {
				view = aliasImport
				if tc.name == "app-paths" {
					view = strings.Replace(view, "'@/models/value'", "'~/models/value'", 1)
				}
				models := filepath.Join(root, "app", "models")
				if err := os.MkdirAll(models, 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(filepath.Join(models, "value.ts"), []byte("export const value = 1;\n"), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			writeLiveView(t, root, view)
			if tc.name == "files" {
				if err := os.WriteFile(filepath.Join(root, "app", "other.ts"), []byte("export const other = 1;\n"), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.WriteFile(filepath.Join(root, "tsconfig.json"), []byte(tc.cfg), 0o644); err != nil {
				t.Fatal(err)
			}
			if _, err := Run(root); err != nil {
				t.Errorf("a clean app failed under the %s tsconfig:\n%v", tc.name, err)
			}
		})
	}
}

// generateCheckApp writes a one-view app with a known template expression and
// runs Generate over it, returning the app root and the run's result.
func generateCheckApp(t *testing.T) (string, *Result) {
	t.Helper()
	root := t.TempDir()
	viewDir := filepath.Join(root, "app", "views")
	if err := os.MkdirAll(viewDir, 0o755); err != nil {
		t.Fatal(err)
	}
	source := `<puzzle-view>
  <p>{ person.name.upper }</p>
</puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {
  person = { name: 123 };
}
</script>
`
	if err := os.WriteFile(filepath.Join(viewDir, "Home.pzl"), []byte(source), 0o644); err != nil {
		t.Fatal(err)
	}
	result, err := Generate(root)
	if err != nil {
		t.Fatal(err)
	}
	return root, result
}

// tsTableFor returns the .ts virtual file's table for app/views/Home.pzl out of
// the run's index, plus the generated line/column of the `upper` read.
func tsTableFor(t *testing.T, root string, result *Result) (*SegmentTable, int, int) {
	t.Helper()
	generated := filepath.Join(root, ".puzzle", "check", "src", "views", "Home.pzl.ts")
	table := result.tableIndex(root)[filepath.Clean(generated)]
	if table == nil {
		t.Fatalf("tableIndex has no entry for %s", generated)
	}
	offset := strings.LastIndex(string(table.generatedBytes), "upper")
	if offset < 0 {
		t.Fatal("generated output missing upper")
	}
	line, column := utf16LineColumn(table.generatedBytes, offset)
	return table, line, column
}

// The bytes a diagnostic is remapped against are this run's, held in memory. A
// save — or a delete — while tsc runs used to shift or destroy every position.
func TestTableIndexSurvivesSourceEditAfterGenerate(t *testing.T) {
	for _, tc := range []struct {
		name    string
		disturb func(t *testing.T, root string)
	}{
		{"source overwritten while tsc runs", func(t *testing.T, root string) {
			if err := os.WriteFile(filepath.Join(root, "app", "views", "Home.pzl"), []byte("<puzzle-view><p>x</p></puzzle-view>\n"), 0o644); err != nil {
				t.Fatal(err)
			}
		}},
		{"source and workspace deleted while tsc runs", func(t *testing.T, root string) {
			if err := os.Remove(filepath.Join(root, "app", "views", "Home.pzl")); err != nil {
				t.Fatal(err)
			}
			if err := os.RemoveAll(filepath.Join(root, ".puzzle")); err != nil {
				t.Fatal(err)
			}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root, result := generateCheckApp(t)
			_, line, column := tsTableFor(t, root, result)
			tc.disturb(t, root)
			table, _, _ := tsTableFor(t, root, result)
			pos, ok := table.Remap(line, column)
			if !ok {
				t.Fatal("Remap failed after the authored file changed on disk")
			}
			// `upper` in the original source sits on line 2, byte column 20.
			if pos.Line != 2 || pos.Column != 20 {
				t.Fatalf("remapped position = %d:%d, want 2:20 (the authored source, not what is on disk)", pos.Line, pos.Column)
			}
		})
	}
}

// The index has to be keyed exactly the way remapTSCOutput resolves a tsc path,
// which is the contract LoadSegmentTables used to own.
func TestTableIndexKeysMatchRemapLookup(t *testing.T) {
	root, result := generateCheckApp(t)
	_, line, column := tsTableFor(t, root, result)
	input := ".puzzle/check/src/views/Home.pzl.ts(" + strconv.Itoa(line) + "," + strconv.Itoa(column) + "): error TS2339: fabricated\n"
	got := remapTSCOutput(root, input, result.tableIndex(root))
	want := "app/views/Home.pzl:2:20: fabricated\n"
	if got != want {
		t.Fatalf("remapped output mismatch\nwant:\n%s\ngot:\n%s", want, got)
	}
}

// TestDottedComponentTagChecksProps is the D167 evidence for the check bridge:
// a member-expression component tag (<Frame.Wrapper>) is inert — the emitter
// never names a component tag, so the dotted form needs no special handling —
// while the props on it are re-emitted and type-checked like any other
// expression. The negative half runs first so a silently-skipped emission
// cannot pass this test.
func TestDottedComponentTagChecksProps(t *testing.T) {
	bad := `<puzzle-view><Frame.Wrapper label={ round(value).upper }><Frame.Content/></Frame.Wrapper></puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView { value = 123; }
</script>
`
	root := liveTSCApp(t)
	writeLiveView(t, root, bad)
	_, err := Run(root)
	if err == nil {
		t.Fatal("expected the prop expression on a dotted component tag to be checked")
	}
	want := "app/views/Home.pzl:1:50: Property 'upper' does not exist on type 'number'."
	if got := err.Error(); got != want {
		t.Fatalf("dotted-tag diagnostic mismatch\nwant: %s\ngot:  %s", want, got)
	}

	good := `<puzzle-view><Frame.Wrapper label={ value.upper }><Frame.Content/></Frame.Wrapper></puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView { value = { upper: 'OK' }; }
</script>
`
	clean := liveTSCApp(t)
	writeLiveView(t, clean, good)
	if _, err := Run(clean); err != nil {
		t.Fatalf("a dotted component tag must not be a type error by itself: %v", err)
	}
}

// handlerArityComponent is one component whose handlers declare no parameters
// while the template passes them arguments — the documented
// `@click={ play(event) }` form, a conditional handler, and a component
// callback prop. lang is "" for plain JavaScript or ` lang="ts"`.
func handlerArityComponent(lang, clickArgs string) string {
	return `<puzzle-view>
  <button @click={ play(` + clickArgs + `) }>Play</button>
  <button @click={ open ? close(event) : null }>Close</button>
  <Row @press={ play(event) } />
</puzzle-view>
<script` + lang + `>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {
  value = 123;
  open = true;
  events = {
    play: () => {},
    close: () => {},
  };
}
</script>
`
}

// A plain-JavaScript component's handler parameters are whatever TypeScript
// infers from untyped JS (D165), so passing the DOM event to a handler that
// ignores it — legal JavaScript and the documented form — is not an error.
// A TypeScript component declares its handlers, so the same calls are.
func TestJSHandlerArityIsNotChecked(t *testing.T) {
	root := liveTSCApp(t)
	writeLiveView(t, root, handlerArityComponent("", "event"))
	if _, err := Run(root); err != nil {
		t.Fatalf("a JavaScript handler called with the DOM event must not be an arity error: %v", err)
	}

	typed := liveTSCApp(t)
	writeLiveView(t, typed, handlerArityComponent(` lang="ts"`, "event"))
	_, err := Run(typed)
	if err == nil {
		t.Fatal("expected a TypeScript handler's arity to stay checked")
	}
	want := "app/views/Home.pzl:2:25: Expected 0 arguments, but got 1.\n" +
		"app/views/Home.pzl:3:33: Expected 0 arguments, but got 1.\n" +
		"app/views/Home.pzl:4:22: Expected 0 arguments, but got 1."
	if got := err.Error(); got != want {
		t.Fatalf("TypeScript handler diagnostics mismatch\nwant: %s\ngot:  %s", want, got)
	}
}

// Relaxing a JavaScript handler's parameters leaves its argument expressions
// checked as template expressions like any other, and the handler name is now
// checked against the component's events field — TypeScript reads a JS object
// literal as open, so a misspelled handler was not reported before.
func TestJSHandlerArgumentsAndNameAreChecked(t *testing.T) {
	root := liveTSCApp(t)
	writeLiveView(t, root, handlerArityComponent("", "round(value).upper"))
	_, err := Run(root)
	if err == nil {
		t.Fatal("expected a JavaScript handler's argument expression to be checked")
	}
	want := "app/views/Home.pzl:2:38: Property 'upper' does not exist on type 'number'."
	if got := err.Error(); got != want {
		t.Fatalf("handler argument diagnostic mismatch\nwant: %s\ngot:  %s", want, got)
	}

	typo := liveTSCApp(t)
	writeLiveView(t, typo, strings.Replace(handlerArityComponent("", "event"), "@click={ play(", "@click={ plya(", 1))
	_, err = Run(typo)
	if err == nil {
		t.Fatal("expected a misspelled JavaScript handler to be reported")
	}
	if got := err.Error(); !strings.HasPrefix(got, "app/views/Home.pzl:2:20: Property 'plya' does not exist on type") {
		t.Fatalf("handler name diagnostic mismatch: %s", got)
	}

	// With no events field the base class's optional events must not let a
	// handler name through when strict is off: the click would throw.
	undeclared := liveTSCApp(t)
	writeLiveView(t, undeclared, strings.Replace(handlerArityComponent("", "event"), "events = {", "actions = {", 1))
	_, err = Run(undeclared)
	if err == nil {
		t.Fatal("expected a handler on a JavaScript component with no events field to be reported")
	}
	if got := err.Error(); !strings.HasPrefix(got, "app/views/Home.pzl:2:20: Property 'play' does not exist on type 'never'.") {
		t.Fatalf("undeclared handler diagnostic mismatch: %s", got)
	}
}

func TestImportMetaEnvCheck(t *testing.T) {
	root := liveTSCApp(t)
	writeLiveView(t, root, `<puzzle-view><p>{ url }</p></puzzle-view>
<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {
 url: string = import.meta.env.API_URL;
 beta: boolean = import.meta.env.BETA;
 unknown: string | number | boolean | undefined = import.meta.env.UNDECLARED;
}
</script>`)
	if err := os.WriteFile(filepath.Join(root, "app", "env.d.ts"), []byte(`interface ImportMetaEnv { readonly API_URL: string; readonly BETA: boolean; }`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "app", "app.ts"), []byte(`const api: string = import.meta.env.API_URL;`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := Run(root); err != nil {
		t.Fatalf("puzzle check must load env globals and app augmentation: %v", err)
	}
}
