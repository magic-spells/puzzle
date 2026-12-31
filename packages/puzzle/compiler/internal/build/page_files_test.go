package build

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// writePageFilesFixture is an app with six lazy pages that share code in
// different combinations, two small imports, and one large one. Its entry waits
// for a page at the top level.
func writePageFilesFixture(t *testing.T, build string) string {
	t.Helper()
	files := map[string]string{
		"puzzle.json": `{ "build": ` + build + ` }`,
		"app/routes.js": `import { startup } from './lib/startup.js';
startup('routes');
export const small = () => import('./lib/small-one.js');
export const other = () => import('./lib/small-two.js');
export const large = () => import('./lib/large.js');
export const pages = {
`,
		"app/lib/startup.js":    "export const startup = (who) => (globalThis.__seen ||= []).push(who);\n",
		"app/lib/small-one.js":  "import { startup } from './startup.js';\nstartup('small-one');\nexport default 'one';\n",
		"app/lib/small-two.js":  "export const two = 'two';\n",
		"app/lib/large.js":      "export default '" + strings.Repeat("x", smallImportBytes) + "';\n",
		"app/public/index.html": `<html><head><link rel="stylesheet" href="/styles.css"></head><body><script type="module" src="/app.js"></script></body></html>`,
		// Two modules load the same page, and the entry awaits it.
		"app/app.js": `import { pages, small, other, large } from './routes.js';
const first = await import('./views/P0.pzl');
globalThis.__app = { first, pages, small, other, large };
export default 1;
`,
	}
	for i := range 6 {
		files[fmt.Sprintf("app/lib/pair%d.js", i)] = fmt.Sprintf("export const pair%d = 'pair-%d';\n", i, i)
		files[fmt.Sprintf("app/views/P%d.pzl", i)] = fmt.Sprintf(`<script>
import { PuzzleView } from '@magic-spells/puzzle';
import { startup } from '../lib/startup.js';
import { pair%[1]d } from '../lib/pair%[1]d.js';
import { pair%[2]d } from '../lib/pair%[2]d.js';
export default class P%[1]d extends PuzzleView {
  data() { startup('P%[1]d'); return { text: pair%[1]d + pair%[2]d }; }
}
</script>

<puzzle-view><p>{ text }</p></puzzle-view>
`, i, (i+1)%6)
		files["app/routes.js"] += fmt.Sprintf("  P%[1]d: () => import('./views/P%[1]d.pzl'),\n", i)
	}
	files["app/routes.js"] += "};\n"
	return writeSSGFixture(t, files)
}

func pageFileNames(t *testing.T, root string) []string {
	t.Helper()
	var names []string
	for _, chunk := range globChunks(t, filepath.Join(root, "dist", chunksDirName)) {
		name := strings.TrimSuffix(filepath.Base(chunk), ".js")
		names = append(names, name[:strings.LastIndexByte(name, '-')])
	}
	sort.Strings(names)
	return names
}

func TestPageFilesMergesSplitOutput(t *testing.T) {
	requireSSGRuntime(t)
	for _, tt := range []struct {
		count int
		want  string
	}{
		{1, "chunk import-1 pages-1 small"},
		{2, "chunk chunk import-1 pages-1 pages-2 small"},
	} {
		t.Run(fmt.Sprint(tt.count), func(t *testing.T) {
			root := writePageFilesFixture(t, fmt.Sprintf(`{ "splitting": true, "pageFiles": %d }`, tt.count))
			if err := Build(root, Options{}); err != nil {
				t.Fatalf("Build failed: %v", err)
			}
			if got := strings.Join(pageFileNames(t, root), " "); got != tt.want {
				t.Errorf("files = %s, want %s", got, tt.want)
			}
			dist := filepath.Join(root, "dist")
			shell := readFile(t, filepath.Join(dist, "index.html"))
			if n := strings.Count(shell, "modulepreload"); n != 1 {
				t.Errorf("shell has %d preloads, want the one startup file:\n%s", n, shell)
			}
			if strings.Contains(shell, "pages-") {
				t.Error("the shell must not preload a page file")
			}

			// Every import() still gives its own module, and startup code runs once.
			app := emittedAsset(t, dist, filepath.Join(dist, "index.html"), "app.js")
			script := filepath.Join(root, "check.mjs")
			if err := os.WriteFile(script, []byte(`
import { pathToFileURL } from 'node:url';
await import(pathToFileURL(process.argv[2]));
const { first, pages, small, other, large } = globalThis.__app;
const out = [];
for (const [name, load] of Object.entries(pages)) {
  const page = await load();
  out.push(name, Object.keys(page).join('+'), new page.default() instanceof page.default);
  if (name === 'P0' && page !== first) out.push('P0 loaded twice');
}
out.push((await small()).default, (await other()).two, (await large()).default.length);
out.push(globalThis.__seen.join('+'));
console.log(out.join(' '));
`), 0o644); err != nil {
				t.Fatal(err)
			}
			got, err := exec.Command("node", script, app).CombinedOutput()
			if err != nil {
				t.Fatalf("running the built app: %v\n%s", err, got)
			}
			want := "P0 default true P1 default true P2 default true P3 default true P4 default true P5 default true one two 50000 routes+small-one"
			if strings.TrimSpace(string(got)) != want {
				t.Errorf("built app:\n got %s\nwant %s", got, want)
			}
		})
	}
}

func TestPageFilesOnlyChangesProduction(t *testing.T) {
	requireSSGRuntime(t)
	root := writePageFilesFixture(t, `{ "splitting": true, "pageFiles": 1 }`)
	if err := Build(root, Options{Development: true}); err != nil {
		t.Fatalf("Build failed: %v", err)
	}
	if got := strings.Join(pageFileNames(t, root), " "); !strings.Contains(got, "P5") {
		t.Errorf("a development build must keep one file per page, got %s", got)
	}
}

func TestPageFilesSourceMapsNameTheSource(t *testing.T) {
	requireSSGRuntime(t)
	root := writePageFilesFixture(t, `{ "splitting": true, "pageFiles": 1, "sourceMap": true }`)
	if err := Build(root, Options{}); err != nil {
		t.Fatalf("Build failed: %v", err)
	}
	for _, chunk := range globChunks(t, filepath.Join(root, "dist", chunksDirName)) {
		if !strings.HasPrefix(filepath.Base(chunk), "pages-1") {
			continue
		}
		if m := readFile(t, chunk+".map"); !strings.Contains(m, "pair3.js") || !strings.Contains(m, "P3.pzl") {
			t.Errorf("map does not name the app's source: %.400s", m)
		}
		if strings.Contains(readFile(t, chunk), "sourceMappingURL=data:") {
			t.Error("page file carries an inline map")
		}
	}
}

func TestExportName(t *testing.T) {
	taken := map[string]bool{}
	for _, tt := range [][2]string{
		{"chunks/Theme-ABCDEFGH.js", "Theme"},
		{"chunks/Theme-IJKLMNOP.js", "Theme_2"},
		{"chunks/dialog-panel.esm-ABCDEFGH.js", "dialog_panel_esm"},
		{"chunks/404-ABCDEFGH.js", "_404"},
	} {
		if got := exportName(tt[0], taken); got != tt[1] {
			t.Errorf("exportName(%q) = %q, want %q", tt[0], got, tt[1])
		}
	}
}

func TestPageFilesHybrid(t *testing.T) {
	requireSSGRuntime(t)
	root := writeSSGFixture(t, lazyRouteFixture(`{ "build": { "splitting": true, "pageFiles": 1 }, "output": "hybrid" }`))
	if err := Build(root, Options{}); err != nil {
		t.Fatalf("hybrid Build failed: %v", err)
	}
	if got := strings.Join(pageFileNames(t, root), " "); !strings.Contains(got, "pages-1") {
		t.Errorf("hybrid build has no page file, got %s", got)
	}
	dist := filepath.Join(root, "dist")
	shell := readFile(t, filepath.Join(dist, "index.html"))
	for _, ref := range regexp.MustCompile(`(?:src|href)="/?([^"]+\.js)"`).FindAllStringSubmatch(shell, -1) {
		if _, err := os.Stat(filepath.Join(dist, ref[1])); err != nil {
			t.Errorf("shell names a missing file %s", ref[1])
		}
	}
}
