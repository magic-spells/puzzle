package plugin

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/evanw/esbuild/pkg/api"
)

// writeApp lays out a tiny in-memory app under root and returns nothing; each
// file's content is written verbatim.
func writeApp(t *testing.T, files map[string]string) string {
	t.Helper()
	root := t.TempDir()
	for rel, content := range files {
		path := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

// buildApp runs esbuild over root/app/app.js with the .pzl plugin. The runtime
// specifier is marked external so the test needs no installed runtime.
func buildApp(t *testing.T, root string) (api.BuildResult, *Plugin) {
	t.Helper()
	pl := New(root)
	res := api.Build(api.BuildOptions{
		EntryPoints: []string{filepath.Join(root, "app", "app.js")},
		Bundle:      true,
		Write:       false,
		Format:      api.FormatESModule,
		Target:      api.ES2020,
		External:    []string{"@magic-spells/puzzle"},
		Plugins:     []api.Plugin{pl.ESBuild()},
		LogLevel:    api.LogLevelSilent,
	})
	return res, pl
}

const buttonPzl = `<puzzle-view>
  <button @click={ onClick }>{ label }</button>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Button extends PuzzleView {}
</script>

<style>
.btn { color: blue; }
</style>
`

const homePzl = `<puzzle-view class="home">
  <h1>{ title }</h1>
  <Button label="Hi" />
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
import Button from '../components/Button.pzl';
export default class Home extends PuzzleView {}
</script>

<style>
.home { color: red; }
</style>
`

const appJS = `import Home from './views/Home.pzl';
export default Home;
`

func TestPluginTransform(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/app.js":                appJS,
		"app/views/Home.pzl":        homePzl,
		"app/components/Button.pzl": buttonPzl,
	})

	res, pl := buildApp(t, root)
	if len(res.Errors) > 0 {
		t.Fatalf("unexpected build errors: %v", res.Errors)
	}
	if len(res.OutputFiles) == 0 {
		t.Fatal("no output files produced")
	}

	bundle := string(res.OutputFiles[0].Contents)

	// Both components' render functions are attached by prototype assignment.
	for _, want := range []string{"Home.prototype.render", "Button.prototype.render"} {
		if !strings.Contains(bundle, want) {
			t.Errorf("bundle missing %q", want)
		}
	}
	// The component was reached from Home's <script> import — esbuild owns the
	// module graph, so components compile for free.
	// esbuild re-prints string literals with double quotes.
	if !strings.Contains(bundle, `new ViewNode("button"`) {
		t.Errorf("bundle missing the component's compiled button element")
	}

	// CSS collected, deterministically ordered by file path: the component
	// (app/components/…) sorts before the view (app/views/…).
	css := pl.CSS()
	btnIdx := strings.Index(css, ".btn")
	homeIdx := strings.Index(css, ".home")
	if btnIdx < 0 || homeIdx < 0 {
		t.Fatalf("CSS missing collected blocks: %q", css)
	}
	if btnIdx > homeIdx {
		t.Errorf("CSS not ordered by file path (.btn should precede .home):\n%s", css)
	}
}

// TestPluginUnless drives a {#unless} view end-to-end through the plugin entry
// (parse → codegen → esbuild), confirming it desugars to the negated
// conditional and produces a clean bundle.
func TestPluginUnless(t *testing.T) {
	unlessHome := `<puzzle-view class="home">
  {#unless ready}
    <p>Loading…</p>
  {:else}
    <p>Ready</p>
  {/unless}
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	root := writeApp(t, map[string]string{
		"app/app.js":         "import Home from './views/Home.pzl';\nexport default Home;\n",
		"app/views/Home.pzl": unlessHome,
	})

	res, _ := buildApp(t, root)
	if len(res.Errors) > 0 {
		t.Fatalf("unexpected build errors: %v", res.Errors)
	}
	if len(res.OutputFiles) == 0 {
		t.Fatal("no output files produced")
	}
	bundle := string(res.OutputFiles[0].Contents)
	// {#unless ready} desugars to `!(ready)` resolved against the data model.
	// esbuild may minify/reformat, so match on the negated member access.
	if !strings.Contains(bundle, "!__d.ready") && !strings.Contains(bundle, "!(__d.ready)") {
		t.Errorf("bundle missing the negated {#unless} condition; got:\n%s", bundle)
	}
	if !strings.Contains(bundle, "Home.prototype.render") {
		t.Errorf("bundle missing Home.prototype.render")
	}
}

// TestPluginCase drives a {#case}/{:when} view end-to-end through the plugin
// entry (parse → codegen → esbuild), confirming it compiles to the temp-bound
// IIFE chain and produces a clean bundle.
func TestPluginCase(t *testing.T) {
	caseHome := `<puzzle-view class="home">
  {#case status}
    {:when 'a', 'b'}
      <p>Group one</p>
    {:when 'c'}
      <p>Just c</p>
    {:else}
      <p>Default</p>
  {/case}
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	root := writeApp(t, map[string]string{
		"app/app.js":         "import Home from './views/Home.pzl';\nexport default Home;\n",
		"app/views/Home.pzl": caseHome,
	})

	res, _ := buildApp(t, root)
	if len(res.Errors) > 0 {
		t.Fatalf("unexpected build errors: %v", res.Errors)
	}
	if len(res.OutputFiles) == 0 {
		t.Fatal("no output files produced")
	}
	bundle := string(res.OutputFiles[0].Contents)
	// The case expression binds once to `__c` in an IIFE invoked with the
	// resolved data member; esbuild may minify/reformat, so match on the arrow
	// parameter and a strict-=== comparison against a when literal.
	if !strings.Contains(bundle, "__c") {
		t.Errorf("bundle missing the case temp binding; got:\n%s", bundle)
	}
	if !strings.Contains(bundle, `=== "a"`) && !strings.Contains(bundle, "=== 'a'") {
		t.Errorf("bundle missing a strict-=== when comparison; got:\n%s", bundle)
	}
	if !strings.Contains(bundle, "Home.prototype.render") {
		t.Errorf("bundle missing Home.prototype.render")
	}
}

// TestPluginInlineSVG drives {#svg} end-to-end through the plugin: the resolved
// icon's inner markup is inlined into the bundle as the <svg> vnode's string
// children (v1.14, D46).
func TestPluginInlineSVG(t *testing.T) {
	svgHome := `<puzzle-view class="home">
  <span class="inline-block size-5">{#svg 'icons/heart.svg'}</span>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	root := writeApp(t, map[string]string{
		"app/app.js":                 "import Home from './views/Home.pzl';\nexport default Home;\n",
		"app/views/Home.pzl":         svgHome,
		"app/assets/icons/heart.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21 HEART_PATH"/></svg>`,
	})

	res, _ := buildApp(t, root)
	if len(res.Errors) > 0 {
		t.Fatalf("unexpected build errors: %v", res.Errors)
	}
	if len(res.OutputFiles) == 0 {
		t.Fatal("no output files produced")
	}
	bundle := string(res.OutputFiles[0].Contents)
	// esbuild re-prints the tag/attrs with double quotes; the inlined inner markup
	// survives as a string literal (search a marker inside the path data).
	if !strings.Contains(bundle, "HEART_PATH") {
		t.Errorf("bundle missing the inlined svg inner markup:\n%s", bundle)
	}
	if !strings.Contains(bundle, `ViewNode("svg"`) && !strings.Contains(bundle, "ViewNode('svg'") {
		t.Errorf("bundle missing the emitted <svg> vnode:\n%s", bundle)
	}
}

// TestPluginInlineSVGMissing: a {#svg} pointing at a missing file fails the build
// with the error located in the .pzl (the {#svg} header), not the svg file.
func TestPluginInlineSVGMissing(t *testing.T) {
	svgHome := `<puzzle-view><span>{#svg 'icons/gone.svg'}</span></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	root := writeApp(t, map[string]string{
		"app/app.js":         "import Home from './views/Home.pzl';\nexport default Home;\n",
		"app/views/Home.pzl": svgHome,
	})
	res, _ := buildApp(t, root)
	if len(res.Errors) == 0 {
		t.Fatal("expected a build error for the missing svg")
	}
	var located bool
	for _, e := range res.Errors {
		if strings.Contains(e.Text, "no such file") && e.Location != nil &&
			strings.HasSuffix(filepath.ToSlash(e.Location.File), "app/views/Home.pzl") {
			located = true
		}
	}
	if !located {
		t.Errorf("missing-svg error not located in the .pzl; errors: %v", res.Errors)
	}
}

// TestPluginInlineSVGMalformed: an svg whose root is not <svg> fails the build
// with the error located inside the svg file (not the .pzl).
func TestPluginInlineSVGMalformed(t *testing.T) {
	svgHome := `<puzzle-view><span>{#svg 'icons/bad.svg'}</span></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	root := writeApp(t, map[string]string{
		"app/app.js":               "import Home from './views/Home.pzl';\nexport default Home;\n",
		"app/views/Home.pzl":       svgHome,
		"app/assets/icons/bad.svg": `<div><span/></div>`,
	})
	res, _ := buildApp(t, root)
	if len(res.Errors) == 0 {
		t.Fatal("expected a build error for the malformed svg")
	}
	var located bool
	for _, e := range res.Errors {
		if e.Location != nil && strings.HasSuffix(filepath.ToSlash(e.Location.File), "app/assets/icons/bad.svg") {
			located = true
			if e.Location.LineText != "<div><span/></div>" || e.Location.Column != 0 {
				t.Errorf("SVG frame = %+v, want the SVG source", e.Location)
			}
			if !strings.Contains(e.Text, "root element is <div>") {
				t.Errorf("malformed-svg error should name the actual root; got: %q", e.Text)
			}
		}
	}
	if !located {
		t.Errorf("malformed-svg error not located in the svg file; errors: %v", res.Errors)
	}
}

// TestPluginSVGDedup: the same icon referenced from TWO different .pzl files (and
// twice within one of them) is stored ONCE in the bundle — a shared virtual
// module keyed by the resolved asset path — with every use site becoming a
// factory call. Proves the D46 dedup optimization end-to-end through esbuild.
func TestPluginSVGDedup(t *testing.T) {
	const marker = "UNIQUE_DEDUP_PATH_MARKER"
	homePzl := `<puzzle-view class="home">
  <span>{#svg 'icons/star.svg'}</span>
  <span>{#svg 'icons/star.svg'}</span>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
import Side from '../components/Side.pzl';
export default class Home extends PuzzleView {}
</script>
`
	sidePzl := `<puzzle-view><i>{#svg 'icons/star.svg'}</i></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Side extends PuzzleView {}
</script>
`
	root := writeApp(t, map[string]string{
		"app/app.js":                "import Home from './views/Home.pzl';\nexport default Home;\n",
		"app/views/Home.pzl":        homePzl,
		"app/components/Side.pzl":   sidePzl,
		"app/assets/icons/star.svg": `<svg viewBox="0 0 24 24"><path d="M12 ` + marker + `"/></svg>`,
	})

	res, _ := buildApp(t, root)
	if len(res.Errors) > 0 {
		t.Fatalf("unexpected build errors: %v", res.Errors)
	}
	bundle := string(res.OutputFiles[0].Contents)

	// The icon markup — three use sites across two files — is stored exactly once.
	if n := strings.Count(bundle, marker); n != 1 {
		t.Errorf("expected the icon markup stored ONCE (dedup), found %d copies:\n%s", n, bundle)
	}
	// The <svg> vnode factory is defined once and every use site calls it.
	if n := strings.Count(bundle, "ViewNode(\"svg\""); n > 1 {
		t.Errorf("expected a single <svg> vnode definition, found %d:\n%s", n, bundle)
	}
	if !strings.Contains(bundle, "ViewNode(\"svg\"") && !strings.Contains(bundle, "ViewNode('svg'") {
		t.Errorf("bundle missing the shared <svg> vnode factory:\n%s", bundle)
	}
}

func TestPluginTemplateError(t *testing.T) {
	badHome := `<puzzle-view class="home">
  <h1>{ title }</h1>
  {#if open}
    <p>still open</p>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	root := writeApp(t, map[string]string{
		"app/app.js":         "import Home from './views/Home.pzl';\nexport default Home;\n",
		"app/views/Home.pzl": badHome,
	})

	res, _ := buildApp(t, root)
	if len(res.Errors) == 0 {
		t.Fatal("expected a build error for the unclosed {#if}, got none")
	}
	if len(res.OutputFiles) != 0 {
		t.Errorf("expected no output for a failed build, got %d files", len(res.OutputFiles))
	}

	var located bool
	for _, e := range res.Errors {
		if e.Location != nil && strings.HasSuffix(filepath.ToSlash(e.Location.File), "app/views/Home.pzl") {
			if e.Location.Line <= 0 {
				t.Errorf("error message missing line number: %+v", e.Location)
			}
			located = true
		}
	}
	if !located {
		t.Errorf("no positioned error pointing at Home.pzl; errors: %v", res.Errors)
	}
}

// scanFormatters is ScanUsage narrowed to the function set these tests assert on.
func scanFormatters(root string) (map[string]bool, error) {
	usage, err := ScanUsage(root)
	return usage.Formatters, err
}

func TestScanFormatters(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Home.pzl": `<puzzle-view>
  <h1 class="state { capitalize(status) }">{ custom(title.toUpperCase()) }</h1>
  {#if show}
    <p>{ currency(amount, '$') }</p>
  {/if}
  {#for todo in todos}
    <span>{ truncate(todo.name, 5) }</span>
  {/for}
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
	})

	got, err := scanFormatters(filepath.Join(root, "app"))
	if err != nil {
		t.Fatalf("scanFormatters: %v", err)
	}

	for _, want := range []string{"capitalize", "currency", "truncate"} {
		if !got[want] {
			t.Errorf("scanFormatters missing built-in function %q in %#v", want, got)
		}
	}
	for _, notWant := range []string{"custom", "escape"} {
		if got[notWant] {
			t.Errorf("scanFormatters should not include %q in %#v", notWant, got)
		}
	}
}

// Names that are not built-ins — the ones JavaScript already covers (`upcase`,
// `join`: `.toUpperCase()`, `.join()`), the old data-language helpers (`size`,
// `plus`) and the Sites-only `split` — never enter the virtual manifest, where
// importing a name builtins.js does not export would fail the build. A call to
// one reaches the runtime's unknown-name guard, which names the replacement.
func TestFormatterManifestSkipsRemovedBuiltins(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Home.pzl": `<puzzle-view>
  <p>{ upcase(subtitle) }</p>
  <p>{ size(items) }{ plus(n, 1) }{ join(split(tags, ',')) }</p>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
	})

	got, err := scanFormatters(filepath.Join(root, "app"))
	if err != nil {
		t.Fatalf("scanFormatters: %v", err)
	}
	for _, removed := range []string{"upcase", "size", "plus", "split", "join"} {
		if got[removed] {
			t.Errorf("scanFormatters kept removed formatter %q in %#v", removed, got)
		}
	}

	pl := New(root)
	pl.SetRuntimeDir("/runtime")
	pl.SetUsage(Usage{Formatters: got})
	manifest, err := pl.formatterManifest()
	if err != nil {
		t.Fatalf("formatterManifest: %v", err)
	}
	for _, want := range []string{
		`import { escape } from "/runtime/formatters/builtins.js";`,
		`export default { escape };`,
	} {
		if !strings.Contains(manifest, want) {
			t.Errorf("manifest missing %q:\n%s", want, manifest)
		}
	}
}

func TestScanUsageFlip(t *testing.T) {
	for _, tt := range []struct {
		name string
		attr string
		want bool
	}{
		{name: "bare", attr: " flip", want: true},
		{name: "dynamic", attr: " flip={ flipOptions }", want: true},
		{name: "absent"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := writeApp(t, map[string]string{
				"app/views/Home.pzl": `<puzzle-view>
  <div` + tt.attr + `>row</div>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
			})

			usage, err := ScanUsage(root)
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if usage.HasFlip != tt.want {
				t.Errorf("HasFlip = %v, want %v", usage.HasFlip, tt.want)
			}
		})
	}
}

// `flip` on a COMPONENT must be detected too. A component vnode's props ARE its
// attrs (ViewNode `get props()` aliases `attrs`), so the runtime keyed patcher's
// `'flip' in newChild.attrs` fast path fires for `<PostCard … flip>` exactly as
// for a plain element — examples/blog relies on this. Missing it would emit
// __PUZZLE_HAS_FLIP__=false, DCE flip.js, and silently kill the animation: the
// false NEGATIVE the usage scan must never produce.
func TestScanUsageFlipOnComponent(t *testing.T) {
	for _, tt := range []struct {
		name string
		attr string
		want bool
	}{
		{name: "bare on component", attr: " flip", want: true},
		{name: "dynamic on component", attr: " flip={ flipOptions }", want: true},
		{name: "absent on component"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := writeApp(t, map[string]string{
				"app/views/Posts.pzl": `<puzzle-view>
  <PostCard post={ post } index={ i }` + tt.attr + `></PostCard>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
import PostCard from '../components/PostCard.pzl';
export default class Posts extends PuzzleView {}
</script>
`,
			})

			usage, err := ScanUsage(root)
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if usage.HasFlip != tt.want {
				t.Errorf("HasFlip = %v, want %v", usage.HasFlip, tt.want)
			}
		})
	}
}

func TestScanUsagePortalAndRaw(t *testing.T) {
	const script = `<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	for _, tt := range []struct {
		name       string
		template   string
		skeleton   string
		wantPortal bool
		wantRawAt  bool
	}{
		{name: "absent", template: `<puzzle-view><p>plain</p></puzzle-view>`},
		{name: "portal", template: `<puzzle-view><Portal><p>remote</p></Portal></puzzle-view>`, wantPortal: true},
		{name: "raw is deliberately over-inclusive", template: `<puzzle-view>{#raw}<p>plain</p>{/raw}</puzzle-view>`, wantRawAt: true},
		{name: "Portal sample inside raw is not a Portal node", template: `<puzzle-view>{#raw}<Portal><p @x="y">sample</p></Portal>{/raw}</puzzle-view>`, wantRawAt: true},
		{name: "portal in skeleton", template: `<puzzle-view><p>plain</p></puzzle-view>`, skeleton: `<puzzle-skeleton><Portal><p>loading</p></Portal></puzzle-skeleton>`, wantPortal: true},
		{name: "raw in skeleton", template: `<puzzle-view><p>plain</p></puzzle-view>`, skeleton: `<puzzle-skeleton>{#raw}<p>loading</p>{/raw}</puzzle-skeleton>`, wantRawAt: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := writeApp(t, map[string]string{
				"app/views/Home.pzl": tt.template + "\n" + tt.skeleton + "\n" + script,
			})
			usage, err := ScanUsage(root)
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if usage.HasPortal != tt.wantPortal {
				t.Errorf("HasPortal = %v, want %v", usage.HasPortal, tt.wantPortal)
			}
			if usage.HasRawAt != tt.wantRawAt {
				t.Errorf("HasRawAt = %v, want %v", usage.HasRawAt, tt.wantRawAt)
			}
		})
	}
}

// TestScanUsageRawHTML pins the D174 bit: a text interpolation ending in a
// markup formatter keeps the live-HTML runtime, and neither markup name ever
// enters the formatter manifest — templates never call them through the
// registry.
func TestScanUsageRawHTML(t *testing.T) {
	const script = `<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	for _, tt := range []struct {
		name     string
		template string
		skeleton string
		want     bool
	}{
		{name: "absent", template: `<puzzle-view><p>{ body.toUpperCase() }</p></puzzle-view>`},
		{name: "raw block is not the function", template: `<puzzle-view>{#raw}<p>{ raw(body) }</p>{/raw}</puzzle-view>`},
		{name: "raw", template: `<puzzle-view><p>{ raw(body) }</p></puzzle-view>`, want: true},
		{name: "in a loop row", template: `<puzzle-view><ul>{#for c in cs}<li>{ raw(c.html) }</li>{/for}</ul></puzzle-view>`, want: true},
		{name: "in skeleton", template: `<puzzle-view><p>x</p></puzzle-view>`, skeleton: `<puzzle-skeleton><p>{ raw(hint) }</p></puzzle-skeleton>`, want: true},
		{name: "raw call", template: `<puzzle-view><p>{ raw(truncate(body, 9)) }</p></puzzle-view>`, want: true},
		{name: "newline_to_br call", template: `<puzzle-view><p>{ newline_to_br(body) }</p></puzzle-view>`, want: true},
		{name: "a view handler named raw is not the function", template: `<puzzle-view><button @click={ raw(body) }>x</button></puzzle-view>`},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := writeApp(t, map[string]string{
				"app/views/Home.pzl": tt.template + "\n" + tt.skeleton + "\n" + script,
			})
			usage, err := ScanUsage(root)
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if usage.HasRawHTML != tt.want {
				t.Errorf("HasRawHTML = %v, want %v", usage.HasRawHTML, tt.want)
			}
			if usage.Features().RawHTML != tt.want {
				t.Errorf("Features().RawHTML = %v, want %v", usage.Features().RawHTML, tt.want)
			}
			// Only `raw` keeps the sanitizer; `newline_to_br` alone does not.
			wantSanitize := tt.want && strings.Contains(tt.template+tt.skeleton, "{ raw(")
			if usage.HasRawSanitize != wantSanitize {
				t.Errorf("HasRawSanitize = %v, want %v", usage.HasRawSanitize, wantSanitize)
			}
			for _, name := range []string{"raw", "newline_to_br"} {
				if usage.Formatters[name] {
					t.Errorf("markup function %q entered the manifest set: %v", name, usage.Formatters)
				}
			}
		})
	}
}

func TestScanUsageSnippets(t *testing.T) {
	const script = `<script>
import { PuzzleView } from '@magic-spells/puzzle';
import List from '../components/List.pzl';
export default class Home extends PuzzleView {}
</script>
`
	for _, tt := range []struct {
		name     string
		template string
		want     bool
	}{
		{name: "absent", template: `<puzzle-view><p>plain</p></puzzle-view>`},
		{
			name:     "caller Snippet marker",
			template: `<puzzle-view><List><Snippet item>{ item }</Snippet></List></puzzle-view>`,
			want:     true,
		},
		{
			name:     "args-bearing Children marker",
			template: `<puzzle-view><Children item={ item }/></puzzle-view>`,
			want:     true,
		},
		{
			name:     "args-bearing named Slot marker",
			template: `<puzzle-view><Slot name="row" item={ item }/></puzzle-view>`,
			want:     true,
		},
		{
			name:     "ordinary lowercase template element",
			template: `<puzzle-view><template><p>native</p></template></puzzle-view>`,
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := writeApp(t, map[string]string{
				"app/views/Home.pzl": tt.template + "\n" + script,
			})
			usage, err := ScanUsage(root)
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if usage.HasSnippets != tt.want {
				t.Errorf("HasSnippets = %v, want %v", usage.HasSnippets, tt.want)
			}
		})
	}
}

// D187: only an element listener's `passive`/`capture` keeps the native-options
// branch; other modifiers and a plain listener compile it out.
func TestScanUsageListenerOptions(t *testing.T) {
	const script = `<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	for _, tt := range []struct {
		name     string
		template string
		want     bool
	}{
		{name: "absent", template: `<puzzle-view><button @click:once:prevent={ go }>x</button></puzzle-view>`},
		{name: "passive", template: `<puzzle-view><div @wheel:passive={ go }></div></puzzle-view>`, want: true},
		{name: "capture with outside", template: `<puzzle-view><div @click:outside:capture={ go }></div></puzzle-view>`, want: true},
		{name: "nested in a loop", template: `<puzzle-view>{#for x in xs}<p @scroll:passive={ go }>{ x }</p>{/for}</puzzle-view>`, want: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := writeApp(t, map[string]string{"app/views/Home.pzl": tt.template + "\n" + script})
			usage, err := ScanUsage(root)
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if usage.HasListenerOptions != tt.want {
				t.Errorf("HasListenerOptions = %v, want %v", usage.HasListenerOptions, tt.want)
			}
		})
	}
}

// D163 lazy() route views are declared in app SCRIPTS, not templates, so the
// walk reads .js/.ts-family files too. The bias is the scan's usual one: a false
// positive leaves the resolver in a bundle that does not need it, a false
// negative compiles it OUT of an app whose lazy routes then cannot load. Both
// detection rules are covered here, plus the decoys that must NOT trip it.
func TestScanUsageLazy(t *testing.T) {
	const view = `<puzzle-view><h1>Home</h1></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`
	for _, tt := range []struct {
		name  string
		files map[string]string
		want  bool
	}{
		{
			name:  "no lazy anywhere",
			files: map[string]string{"app/routes.js": "export default [{ path: '/', view: Home }];\n"},
		},
		{
			name: "lazy() call in routes.js",
			files: map[string]string{"app/routes.js": `import { lazy } from '@magic-spells/puzzle';
export default [{ path: '/late', view: lazy(() => import('./views/Late.pzl')) }];
`},
			want: true,
		},
		{
			name: "lazy() call in a TypeScript routes module",
			files: map[string]string{"app/routes.ts": `import { lazy } from '@magic-spells/puzzle';
export default [{ path: '/late', view: lazy(() => import('./views/Late.pzl')) }] as const;
`},
			want: true,
		},
		{
			// The call-shape rule cannot see a renamed binding, so the import clause
			// is matched independently. This is the false negative the two rules
			// exist to prevent.
			name: "renamed import specifier with no lazy( call",
			files: map[string]string{"app/routes.js": `import { PuzzleApp, lazy as page } from '@magic-spells/puzzle';
export default [{ path: '/late', view: page(() => import('./views/Late.pzl')) }];
`},
			want: true,
		},
		{
			name: "multi-line import clause",
			files: map[string]string{"app/routes.js": `import {
  PuzzleApp,
  lazy as page,
} from '@magic-spells/puzzle';
export default [{ path: '/late', view: page(() => import('./views/Late.pzl')) }];
`},
			want: true,
		},
		{
			// Namespace access still reads as a lazy( call.
			name:  "namespace call",
			files: map[string]string{"app/routes.js": "import * as puzzle from '@magic-spells/puzzle';\nexport const r = puzzle.lazy(() => import('./views/Late.pzl'));\n"},
			want:  true,
		},
		{
			// The shape that defeats BOTH of the first two rules: a namespace
			// import (whose clause never names lazy) whose binding is taken off
			// the namespace object by destructuring-with-rename, so the call site
			// reads `page(` and the token `lazy` is never followed by `(`.
			// Whole-namespace importers are treated as lazy users for exactly this
			// case.
			name: "namespace import aliased through a destructure",
			files: map[string]string{"app/routes.js": `import * as puzzle from '@magic-spells/puzzle';
const { lazy: page } = puzzle;
export default [{ path: '/late', view: page(() => import('./views/Late.pzl')) }];
`},
			want: true,
		},
		{
			// A star RE-EXPORT hands the whole namespace to some other module,
			// which may rename lazy on the way in. Same blind spot, same answer.
			name:  "star re-export of the root package",
			files: map[string]string{"app/puzzle.js": "export * from '@magic-spells/puzzle';\n"},
			want:  true,
		},
		{
			// A .pzl is read whole before it is split, so a lazy() call in its
			// <script> section counts exactly like one in a plain module.
			name: "lazy() inside a .pzl script section",
			files: map[string]string{"app/views/Nested.pzl": `<puzzle-view><h1>Nested</h1></puzzle-view>
<script>
import { PuzzleView, lazy } from '@magic-spells/puzzle';
export const child = lazy(() => import('./Deep.pzl'));
export default class Nested extends PuzzleView {}
</script>
`},
			want: true,
		},
		{
			name:  "similar identifiers are not lazy calls",
			files: map[string]string{"app/routes.js": "import { lazyLoad } from './util.js';\nexport const a = lazyLoad(1), b = isLazy(2), c = app_lazy(3);\n"},
		},
		{
			// lazy() is never read from a package, declaring or not: the package
			// walk reads .pzl files only, and the runtime fails loudly rather
			// than silently when a marker still reaches the route table.
			name:  "node_modules is pruned",
			files: map[string]string{"node_modules/pkg/routes.js": "import { lazy } from '@magic-spells/puzzle';\nexport default [{ view: lazy(() => import('./P.pzl')) }];\n"},
		},
		{
			name:  "build output is pruned",
			files: map[string]string{"dist/app.js": "import { lazy } from '@magic-spells/puzzle';\nlazy(() => import('./P.pzl'));\n"},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			files := map[string]string{"app/views/Home.pzl": view}
			for rel, body := range tt.files {
				files[rel] = body
			}
			root := writeApp(t, files)

			usage, err := ScanUsage(root)
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if usage.HasLazy != tt.want {
				t.Errorf("HasLazy = %v, want %v", usage.HasLazy, tt.want)
			}
			// The script pass must not disturb the template bits.
			if usage.HasFlip || usage.HasPortal || usage.HasRawAt {
				t.Errorf("template bits moved: %+v", usage.Features())
			}
		})
	}
}

// A .pzl the template parser REJECTS still contributes its script-level usage:
// the parse failure is fail-soft by design, and losing the lazy bit there would
// be exactly the false negative that breaks an app's lazy routes.
func TestScanUsageLazySurvivesBrokenTemplate(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Broken.pzl": `<puzzle-view>{#if oops}<p>broken</p></puzzle-view>
<script>
import { lazy } from '@magic-spells/puzzle';
export const child = lazy(() => import('./Deep.pzl'));
</script>
`,
	})

	usage, err := ScanUsage(root)
	if err != nil {
		t.Fatalf("ScanUsage: %v", err)
	}
	if !usage.HasLazy {
		t.Error("HasLazy = false — a broken template swallowed its script's lazy() usage")
	}
}

// The scan parses .pzl TEMPLATES only; it reads .js/.ts modules as text for the
// D163 lazy bit and nothing else. Managed-head field names in plain modules used
// to flip a HasHeadTags bit here; that bit is gone — the managed tags are emitted
// exclusively by the build-time SSG injector, so there is no runtime module left
// to gate. Route meta must therefore leave every remaining bit alone.
func TestScanUsageIgnoresNonTemplateSource(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/routes.ts": "export default [{ path: '/', meta: { title: 'Home', description: 'A page', canonical: '/', socialImage: '/card.png' } }];\n",
		"app/views/Home.pzl": `<puzzle-view><h1>Home</h1></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
	})

	usage, err := ScanUsage(root)
	if err != nil {
		t.Fatalf("ScanUsage: %v", err)
	}
	if got := usage.Features(); got != (Features{}) {
		t.Errorf("Features = %+v without template feature usage", got)
	}
	// escape is the always-seeded safety default; nothing else may appear.
	for name := range usage.Formatters {
		if name != "escape" {
			t.Errorf("Formatters seeded %q from a source file with no function call", name)
		}
	}
}

// SetUsage → Features is the whole handoff to esbuild's Define map: every scan
// bit must arrive, or a feature silently ships (or silently vanishes) regardless
// of what the scan found.
func TestPluginFeaturesCarryEveryUsageBit(t *testing.T) {
	pl := New(t.TempDir())
	if got := (pl.Features()); got != (Features{}) {
		t.Errorf("fresh plugin Features() = %+v, want all false", got)
	}
	pl.SetUsage(Usage{
		Formatters:         map[string]bool{"capitalize": true},
		HasFlip:            true,
		HasPortal:          true,
		HasRawAt:           true,
		HasLazy:            true,
		HasSnippets:        true,
		HasListenerOptions: true,
	})
	want := Features{Flip: true, Portal: true, RawAt: true, Lazy: true, Snippets: true, ListenerOpts: true}
	if got := pl.Features(); got != want {
		t.Errorf("Features() = %+v, want %+v", got, want)
	}

	// A later SetUsage REPLACES every bit rather than accumulating it: a stale
	// true would keep a module in the bundle after the edit that removed its
	// last use, which is the same silent-divergence failure this test guards.
	pl.SetUsage(Usage{Formatters: map[string]bool{}})
	if got := pl.Features(); got != (Features{}) {
		t.Errorf("Features() = %+v after a flip-free rescan, want all false", got)
	}
}

func TestScanUsageToleratesBrokenFileAndPrunesNodeModules(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Home.pzl": `<puzzle-view><h1>Home</h1></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
		"app/components/Broken.pzl": `<puzzle-view>{#if oops}<p>broken</p></puzzle-view>`,
		// No package.json, so no Puzzle declaration: the package walk skips it
		// (TestScanUsageReadsDeclaringPackages covers one that declares).
		"node_modules/pkg/Thing.pzl": `<puzzle-view><div flip>vendored</div></puzzle-view>`,
	})

	usage, err := ScanUsage(root)
	if err != nil {
		t.Fatalf("ScanUsage must tolerate a broken .pzl, got error: %v", err)
	}
	if usage.HasFlip {
		t.Error("ScanUsage walked node_modules and found a vendored flip attribute")
	}
}

// `dist`, `build` and `vendor` are build-output and vendored trees only at the
// scan (project) root. A first-party folder of the same name deeper down —
// app/components/vendor/ — is source, and pruning it compiled `raw`, its
// sanitizer and its formatters out of a component the app renders (the
// component vanished in production). node_modules and dot-directories stay
// pruned from the project walk at any depth; app/node_modules is not one of the
// package walk's directories (the scan root's own and its ancestors' are).
func TestScanUsagePrunesBuildTreesOnlyAtTheRoot(t *testing.T) {
	const bio = `<puzzle-view><div class="bio">{ raw(html) } { currency(price) }</div></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Bio extends PuzzleView {}
</script>
`
	for _, dir := range []string{"vendor", "build", "dist"} {
		t.Run("nested "+dir, func(t *testing.T) {
			root := writeApp(t, map[string]string{"app/components/" + dir + "/Bio.pzl": bio})
			usage, err := ScanUsage(root)
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if !usage.HasRawHTML || !usage.HasRawSanitize || !usage.Formatters["currency"] {
				t.Errorf("app/components/%s/ was pruned: HasRawHTML=%v HasRawSanitize=%v currency=%v",
					dir, usage.HasRawHTML, usage.HasRawSanitize, usage.Formatters["currency"])
			}
		})
		t.Run("root "+dir, func(t *testing.T) {
			root := writeApp(t, map[string]string{dir + "/Bio.pzl": bio})
			usage, err := ScanUsage(root)
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if usage.HasRawHTML || usage.Formatters["currency"] {
				t.Errorf("%s/ at the project root must stay pruned: %+v", dir, usage)
			}
		})
	}
	for _, rel := range []string{"app/node_modules/pkg/Bio.pzl", "app/components/.cache/Bio.pzl"} {
		t.Run(rel, func(t *testing.T) {
			usage, err := ScanUsage(writeApp(t, map[string]string{rel: bio}))
			if err != nil {
				t.Fatalf("ScanUsage: %v", err)
			}
			if usage.HasRawHTML || usage.Formatters["currency"] {
				t.Errorf("%s must stay pruned at any depth: %+v", rel, usage)
			}
		})
	}
}

// An app/ folder outside root/app is another project's source (a repo of
// tutorial or example projects beside the site, with or without their own
// puzzle.config.js): the project walk skips it, so its `t` calls, functions
// and features stay out of this app's usage. A plain sibling folder, and a
// folder named app inside the app's own source, are still read.
func TestScanUsageSkipsOtherProjectsApps(t *testing.T) {
	const lesson = `<puzzle-view><p flip>{ t('greeting') } { raw(html) } { currency(price) }</p></puzzle-view>`
	root := writeApp(t, map[string]string{
		"tutorial/lesson-1/puzzle.config.js":     `export default {};`,
		"tutorial/lesson-1/app/views/Lesson.pzl": lesson,
		"tutorial/lesson-2/start/app/Lesson.pzl": lesson,
		"shared/Card.pzl":                        `<puzzle-view><span>{ truncate(label, 3) }</span></puzzle-view>`,
		"app/components/app/Bar.pzl":             `<puzzle-view><span>{ pluralize(n, 'item') }</span></puzzle-view>`,
	})
	usage, err := ScanUsage(root)
	if err != nil {
		t.Fatalf("ScanUsage: %v", err)
	}
	if usage.UsesT() || len(usage.TKeys) > 0 || usage.HasFlip || usage.HasRawHTML || usage.Formatters["currency"] {
		t.Errorf("another project's app/ leaked into the usage: %+v", usage)
	}
	if !usage.Formatters["truncate"] || !usage.Formatters["pluralize"] {
		t.Errorf("shared/ and app/components/app/ must be read: %#v", usage.Formatters)
	}
}

// A component imported from a sibling directory (outside app/) still ships its
// functions: the scan walks the whole project so `truncate` is seeded and the
// generated render's guarded `__f.get("truncate")(...)` call
// resolves to the real function instead of the D43 pass-through.
func TestScanFormattersOutsideAppDir(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Home.pzl": `<puzzle-view><h1>{ capitalize(title) }</h1></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
		"shared/Card.pzl": `<puzzle-view><span>{ truncate(label, 3) }</span></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Card extends PuzzleView {}
</script>
`,
	})

	got, err := scanFormatters(root)
	if err != nil {
		t.Fatalf("scanFormatters: %v", err)
	}
	for _, want := range []string{"capitalize", "truncate"} {
		if !got[want] {
			t.Errorf("scanFormatters missing %q from project-wide scan: %#v", want, got)
		}
	}
}

// A .pzl that fails to parse must NOT fail the scan (esbuild reports it if the
// app actually imports it), and packages that do not declare Puzzle are pruned
// entirely.
func TestScanFormattersTolerantAndPrunes(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Home.pzl": `<puzzle-view><h1>{ capitalize(title) }</h1></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
		// Malformed template (unclosed {#if}) — previously fatal to the build.
		"app/components/Broken.pzl": `<puzzle-view>{#if oops}<p>{ truncate(x, 2) }</p></puzzle-view>`,
		// A package that does not declare Puzzle must be pruned, not scanned.
		"node_modules/pkg/Thing.pzl": `<puzzle-view>{ currency(v, '$') }</puzzle-view>`,
	})

	got, err := scanFormatters(root)
	if err != nil {
		t.Fatalf("scanFormatters must tolerate a broken .pzl, got error: %v", err)
	}
	if !got["capitalize"] {
		t.Errorf("scanFormatters dropped a valid file's function: %#v", got)
	}
	if got["currency"] {
		t.Errorf("scanFormatters walked node_modules (found currency): %#v", got)
	}
}

// Guard the implicit contract between scan.go (collectUsage) and codegen's
// lowering (lower.go, which emits every library call): the scanner must see a
// function in EVERY position codegen emits one, else the name is seeded
// nowhere and its guarded call falls through to the D43 __missing
// pass-through instead of the real builtin — a silent wrong render the JS
// suite can't catch (it aliases to builtins-all). One distinct function per
// emit site: text run, quoted-attr interpolation, and an inline-{#if} branch
// inside an attribute value.
func TestScanFormattersCoversAllEmitSites(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Home.pzl": `<puzzle-view>
  <p>{ capitalize(title) }</p>
  <h1 class="s { truncate(status, 3) }">x</h1>
  <div class="{#if on}{ json(label) }{/if}">y</div>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
	})
	got, err := scanFormatters(root)
	if err != nil {
		t.Fatalf("scanFormatters: %v", err)
	}
	// capitalize = text run, truncate = attr interpolation, json = inline-if branch.
	for site, want := range map[string]string{"text": "capitalize", "attr": "truncate", "inline-if": "json"} {
		if !got[want] {
			t.Errorf("scanner missed function %q at emit site %q; collectUsage is out of sync with codegen's lowering: %#v", want, site, got)
		}
	}
}

// A bare call names the function library, so the built-in tree-shaking sees a
// function called in any expression position — and never a view handler's
// own call, which shares no code with the library.
func TestScanFunctionsCoverCallPositions(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Home.pzl": `<puzzle-view>
  <h1>{ capitalize(title) }</h1>
  <a title={ truncate(name, 9) }>x</a>
  <Card items={ list.map(x => currency(x)) }><Children item={ json(row) }/></Card>
  <p class="{#if on}{ percentage(n) }{:else}{ compact_number(m) }{/if}">y</p>
  {#if strip_html(body) == ''}<b>a</b>{/if}
  {#case pluralize(n, 'a', 'b')}{:when 'a'}<b>b</b>{/case}
  {#for d in dates.map(v => date(v))}<i>{ d }</i>{/for}
  <button @click={ save(escape(draft)) }>s</button>
  <button @click={ ok ? time(x) : null }>t</button>
  <button @click={ strip_newlines }>u</button>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
import Card from './Card.pzl';
export default class Home extends PuzzleView {}
</script>
`,
	})
	got, err := scanFormatters(root)
	if err != nil {
		t.Fatalf("scanFormatters: %v", err)
	}
	for site, want := range map[string]string{
		"text": "capitalize", "attribute": "truncate", "arrow in a prop": "currency",
		"marker arg": "json", "inline if then": "percentage", "inline if else": "compact_number",
		"if condition": "strip_html", "case subject": "pluralize", "for collection": "date",
		"handler argument": "escape",
	} {
		if !got[want] {
			t.Errorf("scanner missed function %q in the %s position: %#v", want, site, got)
		}
	}
	for _, handler := range []string{"time", "strip_newlines"} {
		if got[handler] {
			t.Errorf("a view handler named %q entered the function set: %#v", handler, got)
		}
	}
}

// Marker fallbacks compile through the same child-emission path as element
// bodies (D141), so build-wide formatter and feature scans must descend into
// them. Missing either result would silently omit the formatter or flip module.
func TestScanUsageCoversMarkerFallbacks(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Home.pzl": `<puzzle-view>
  <Children>
    <p>{ round(amount) }</p>
    <div flip>row</div>
  </Children>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
	})

	usage, err := ScanUsage(root)
	if err != nil {
		t.Fatalf("ScanUsage: %v", err)
	}
	if !usage.Formatters["round"] {
		t.Errorf("scanner missed formatter used in marker fallback: %#v", usage.Formatters)
	}
	if !usage.HasFlip {
		t.Error("scanner missed flip used in marker fallback")
	}
}

// A builtin formatter used ONLY inside a <puzzle-skeleton> section is emitted by
// codegen's renderSkeleton() but was never seeded by the scan (which parsed only
// the template body) — so the runtime logged `unknown formatter` and showed the
// raw value. The scan now also parses the skeleton section.
func TestScanFormattersCoversSkeleton(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/views/Home.pzl": `<puzzle-view>
  <h1>{ title }</h1>
</puzzle-view>

<puzzle-skeleton>
  <p>{ date(when, 'long') }</p>
</puzzle-skeleton>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {
  async data() { return { title: 'x', when: new Date() }; }
}
</script>
`,
	})
	got, err := scanFormatters(filepath.Join(root, "app"))
	if err != nil {
		t.Fatalf("scanFormatters: %v", err)
	}
	if !got["date"] {
		t.Errorf("scanner missed builtin %q used only inside <puzzle-skeleton>: %#v", "date", got)
	}
}

// TestPruneCSS proves PruneCSS drops css entries whose source is absent from the
// keep set (the current module graph) while preserving those present — the
// mechanism behind Fix 2's un-imported-but-on-disk pruning. Keys are matched
// after symlink resolution, so a keep-set derived from a cwd-relative metafile
// key still matches an absolute args.Path css key.
func TestPruneCSS(t *testing.T) {
	dir := t.TempDir()
	kept := filepath.Join(dir, "Kept.pzl")
	dropped := filepath.Join(dir, "Dropped.pzl")
	// Both files exist on disk (so the os.Stat prune in CSS() would keep BOTH);
	// only the module-graph prune distinguishes them.
	if err := os.WriteFile(kept, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dropped, []byte("y"), 0o644); err != nil {
		t.Fatal(err)
	}

	pl := New(dir)
	pl.css[kept] = ".kept{color:red}"
	pl.css[dropped] = ".dropped{color:blue}"

	// keep contains only the still-imported file.
	pl.PruneCSS(map[string]bool{kept: true})

	css := pl.CSS()
	if !strings.Contains(css, ".kept") {
		t.Errorf("PruneCSS dropped an in-graph file's CSS:\n%s", css)
	}
	if strings.Contains(css, ".dropped") {
		t.Errorf("PruneCSS kept an un-imported file's CSS:\n%s", css)
	}
}

func TestCSSRevisionTracksOnlyEffectiveCollectorChanges(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/app.js":                appJS,
		"app/views/Home.pzl":        homePzl,
		"app/components/Button.pzl": buttonPzl,
	})
	res, pl := buildApp(t, root)
	if len(res.Errors) > 0 {
		t.Fatalf("unexpected build errors: %v", res.Errors)
	}

	initial := pl.CSSRevision()
	if initial == 0 {
		t.Fatal("collecting styled modules did not advance the CSS revision")
	}
	css, snapshotRevision := pl.CSSSnapshot()
	if snapshotRevision != initial || !strings.Contains(css, ".btn") || !strings.Contains(css, ".home") {
		t.Fatalf("CSSSnapshot = (revision %d, %q), want revision %d with both blocks", snapshotRevision, css, initial)
	}
	if got := pl.CSSRevision(); got != initial {
		t.Fatalf("read-only CSS snapshot advanced revision: got %d want %d", got, initial)
	}

	home := filepath.Join(root, "app", "views", "Home.pzl")
	button := filepath.Join(root, "app", "components", "Button.pzl")
	pl.PruneCSS(map[string]bool{home: true, button: true})
	if got := pl.CSSRevision(); got != initial {
		t.Fatalf("no-op graph prune advanced revision: got %d want %d", got, initial)
	}

	pl.PruneCSS(map[string]bool{home: true})
	afterPrune := pl.CSSRevision()
	if afterPrune != initial+1 {
		t.Fatalf("effective graph prune revision = %d, want %d", afterPrune, initial+1)
	}
	pl.PruneCSS(map[string]bool{home: true})
	if got := pl.CSSRevision(); got != afterPrune {
		t.Fatalf("repeated no-op prune advanced revision: got %d want %d", got, afterPrune)
	}
}

// TestFormatterManifestFreshAcrossIncrementalRebuilds documents that the virtual
// formatter manifest re-emits the CURRENT used-formatter set on every incremental
// ctx.Rebuild(): a formatter first used mid-session reaches the bundle on the next
// rebuild, no `puzzle dev` restart required.
//
// This is the empirical answer to the "dev staleness" concern from code-review
// round 1. esbuild (v0.19.x) does not cache a namespaced OnLoad result across
// Rebuild() — it has no on-disk mtime to check freshness against, so it re-runs
// the callback every time. The manifest OnLoad therefore always reads the freshly
// scanned pl.formatters. If a future esbuild upgrade starts caching virtual
// modules this test fails, flagging that the OnLoad would then need WatchFiles.
func TestFormatterManifestFreshAcrossIncrementalRebuilds(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/app.js": `import Home from './views/Home.pzl';
import manifest from '@magic-spells/puzzle/formatters/manifest';
console.log(Home, manifest);
`,
		"app/views/Home.pzl": `<puzzle-view><h1>{ capitalize(title) }</h1></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
	})
	runtimeDir := filepath.Join(root, "client-runtime")
	builtinsPath := filepath.ToSlash(filepath.Join(runtimeDir, "formatters", "builtins.js"))
	home := filepath.Join(root, "app", "views", "Home.pzl")

	pl := New(root)
	pl.SetRuntimeDir(runtimeDir)

	// rescan mirrors what `puzzle dev` runs before each incremental Rebuild.
	rescan := func() {
		usage, err := ScanUsage(filepath.Join(root, "app"))
		if err != nil {
			t.Fatalf("ScanUsage: %v", err)
		}
		pl.SetUsage(usage)
	}

	ctx, cerr := api.Context(api.BuildOptions{
		EntryPoints: []string{filepath.Join(root, "app", "app.js")},
		Bundle:      true,
		Write:       false,
		Format:      api.FormatESModule,
		Target:      api.ES2020,
		// The runtime is external (no install here); builtinsPath external keeps the
		// manifest import literal. The plugin's OnResolve still intercepts the
		// manifest subpath (plugin resolvers run before external matching).
		External: []string{"@magic-spells/puzzle", builtinsPath},
		Plugins:  []api.Plugin{pl.ESBuild()},
		LogLevel: api.LogLevelSilent,
	})
	if cerr != nil {
		t.Fatalf("api.Context: %s", cerr.Error())
	}
	defer ctx.Dispose()

	rebuild := func(phase string) string {
		res := ctx.Rebuild()
		if len(res.Errors) > 0 {
			t.Fatalf("%s rebuild errors: %v", phase, res.Errors)
		}
		if len(res.OutputFiles) != 1 {
			t.Fatalf("%s: expected one output file, got %d", phase, len(res.OutputFiles))
		}
		return string(res.OutputFiles[0].Contents)
	}

	rescan()
	first := rebuild("first")
	if !strings.Contains(first, "capitalize") {
		t.Fatalf("first manifest missing the used function capitalize:\n%s", first)
	}
	if strings.Contains(first, "timeago") {
		t.Fatalf("first manifest unexpectedly already imports timeago:\n%s", first)
	}

	// Add a NEW formatter usage mid-session, rescan, and rebuild the same context.
	if err := os.WriteFile(home, []byte(`<puzzle-view><h1>{ capitalize(title) } <span>{ timeago(when) }</span></h1></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`), 0o644); err != nil {
		t.Fatal(err)
	}
	rescan()
	second := rebuild("second")
	if !strings.Contains(second, "timeago") {
		t.Errorf("virtual manifest did not pick up a formatter first used mid-session across an incremental rebuild; the OnLoad result is stale-cached:\n%s", second)
	}
	if !strings.Contains(second, "capitalize") {
		t.Errorf("second manifest dropped the still-used capitalize:\n%s", second)
	}
}

func TestFormatterManifestGolden(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/app.js": `import manifest from '@magic-spells/puzzle/formatters/manifest';
console.log(manifest);
`,
	})
	runtimeDir := filepath.Join(root, "client-runtime")
	builtinsPath := filepath.ToSlash(filepath.Join(runtimeDir, "formatters", "builtins.js"))

	pl := New(root)
	pl.SetRuntimeDir(runtimeDir)
	pl.SetUsage(Usage{Formatters: map[string]bool{
		"capitalize": true,
		"json":       true,
	}})

	res := api.Build(api.BuildOptions{
		EntryPoints: []string{filepath.Join(root, "app", "app.js")},
		Bundle:      true,
		Write:       false,
		Format:      api.FormatESModule,
		Target:      api.ES2020,
		External:    []string{builtinsPath},
		Plugins:     []api.Plugin{pl.ESBuild()},
		LogLevel:    api.LogLevelSilent,
	})
	if len(res.Errors) > 0 {
		t.Fatalf("unexpected build errors: %v", res.Errors)
	}
	if len(res.OutputFiles) != 1 {
		t.Fatalf("expected one output file, got %d", len(res.OutputFiles))
	}

	got := string(res.OutputFiles[0].Contents)
	wantImport := `import { escape, capitalize, json } from "` + builtinsPath + `";`
	wantMap := "var manifest_default = { escape, capitalize, json };"
	if !strings.Contains(got, wantImport) {
		t.Errorf("bundle missing virtual manifest import\nwant: %s\ngot:\n%s", wantImport, got)
	}
	if !strings.Contains(got, wantMap) {
		t.Errorf("bundle missing virtual manifest default map\nwant: %s\ngot:\n%s", wantMap, got)
	}
	if strings.Contains(got, "date") || strings.Contains(got, "timeago") {
		t.Errorf("virtual manifest bundle includes unused formatter names:\n%s", got)
	}
}

// tsHomePzl is a view whose <script lang="ts"> uses TypeScript-only syntax: an
// interface, a typed local, and a typed class field / method signature. None of
// this is valid JavaScript — a clean build proves esbuild stripped the types
// under LoaderTS (v1.22, D54).
const tsHomePzl = `<puzzle-view class="home">
  <h1>{ title }</h1>
</puzzle-view>

<script lang="ts">
import { PuzzleView } from '@magic-spells/puzzle';

interface HomeModel {
  title: string;
}

export default class Home extends PuzzleView {
  private count: number = 1;

  data(): HomeModel {
    const x: number = this.count;
    return { title: 'Hello ' + x };
  }
}
</script>
`

// TestPluginTypeScript drives a <script lang="ts"> view through the plugin and
// asserts the bundle compiles cleanly with all TS syntax stripped (v1.22, D54).
func TestPluginTypeScript(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/app.js":         appJS,
		"app/views/Home.pzl": tsHomePzl,
	})

	res, _ := buildApp(t, root)
	if len(res.Errors) > 0 {
		t.Fatalf("unexpected build errors: %v", res.Errors)
	}
	if len(res.OutputFiles) == 0 {
		t.Fatal("no output files produced")
	}
	bundle := string(res.OutputFiles[0].Contents)

	// Render tail still attached — the generated JS mixed cleanly with the TS body.
	if !strings.Contains(bundle, "Home.prototype.render") {
		t.Errorf("bundle missing Home.prototype.render")
	}
	// TS-only syntax must be gone: no `interface`, no type annotations like
	// `: number` or `: HomeModel`, no `private` field modifier.
	for _, banned := range []string{"interface HomeModel", ": HomeModel", "private count", ": number"} {
		if strings.Contains(bundle, banned) {
			t.Errorf("bundle still contains TypeScript syntax %q:\n%s", banned, bundle)
		}
	}
}

// TestPluginTypeScriptError confirms a bad `lang` value fails the build with a
// positioned error pointing at the .pzl (v1.22, D54).
func TestPluginTypeScriptError(t *testing.T) {
	root := writeApp(t, map[string]string{
		"app/app.js": appJS,
		"app/views/Home.pzl": `<puzzle-view><h1>hi</h1></puzzle-view>
<script lang="typescript">
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`,
	})

	res, _ := buildApp(t, root)
	if len(res.Errors) == 0 {
		t.Fatal("expected a build error for lang=\"typescript\"")
	}
	found := false
	for _, e := range res.Errors {
		if strings.Contains(e.Text, "did you mean \"ts\"?") {
			found = true
		}
	}
	if !found {
		t.Errorf("expected a did-you-mean error; errors: %v", res.Errors)
	}
}

func TestPluginScriptErrorPositions(t *testing.T) {
	for _, tc := range []struct {
		name, open, script string
	}{
		{"javascript multiline", "<script>\n", "import { PuzzleView } from '@magic-spells/puzzle';\nexport default class Home extends PuzzleView {\n  data() { const broken = ; }\n}\n"},
		{"javascript inline", "<script>", "import { PuzzleView } from '@magic-spells/puzzle'; export default class Home extends PuzzleView { data() { const broken = ; } }"},
		{"typescript multiline", "<script lang=\"ts\">\n", "import { PuzzleView } from '@magic-spells/puzzle';\nexport default class Home extends PuzzleView {\n  data() { const broken: string = ; }\n}\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src := "<puzzle-view>\n  <h1>Home</h1>\n</puzzle-view>\n\n" + tc.open + tc.script + "</script>"
			root := writeApp(t, map[string]string{
				"app/app.js":         "import Home from './views/Home.pzl'; export default Home;",
				"app/views/Home.pzl": src,
			})
			res, _ := buildApp(t, root)
			if len(res.Errors) != 1 {
				t.Fatalf("errors = %v, want one syntax error", res.Errors)
			}
			loc := res.Errors[0].Location
			off := strings.Index(src, "= ;") + 2
			line := 1 + strings.Count(src[:off], "\n")
			col := off - strings.LastIndex(src[:off], "\n") - 1
			if loc == nil || loc.Line != line || loc.Column != col || !strings.HasSuffix(filepath.ToSlash(loc.File), "app/views/Home.pzl") {
				t.Fatalf("location = %+v, want Home.pzl:%d:%d", loc, line, col)
			}
		})
	}
}

// The plugin must supply source text itself: esbuild does not read .pzl files
// for plugin diagnostics. Imported files must use their own bytes.
func TestPluginDiagnosticFrames(t *testing.T) {
	for _, tc := range []struct {
		name, line, tail string
	}{
		{"expression", "  {#if todos.length > }", "\n  {/if}"},
		{"tab and UTF-8", "\té🙂 {#if todos.length > }", "\n  {/if}"},
		{"missing for close", "  {#for todo in todos}", "\n  <p>{ todo }</p>"},
		{"style attribute", "<style invalid>", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src := "<puzzle-view>\n" + tc.line + tc.tail + "\n</puzzle-view>"
			if tc.name == "style attribute" {
				src = "<puzzle-view><p>Hi</p></puzzle-view>\n" + tc.line + "body {}\n</style>"
			}
			root := writeApp(t, map[string]string{
				"app/app.js":                "import './views/Home.pzl';",
				"app/views/Home.pzl":        strings.Replace(homePzl, "../components/Button.pzl", "../components/Broken.pzl", 1),
				"app/components/Broken.pzl": src,
			})
			res, _ := buildApp(t, root)
			if len(res.Errors) != 1 {
				t.Fatalf("errors = %v, want one", res.Errors)
			}
			loc := res.Errors[0].Location
			if loc == nil || !strings.HasSuffix(filepath.ToSlash(loc.File), "app/components/Broken.pzl") {
				t.Fatalf("location = %+v, want imported Broken.pzl", loc)
			}
			lines := strings.Split(src, "\n")
			if loc.LineText != lines[loc.Line-1] || loc.LineText == "" {
				t.Errorf("line text = %q, want %q", loc.LineText, lines[loc.Line-1])
			}
			if strings.Contains(tc.name, "expression") || tc.name == "tab and UTF-8" {
				// The missing expression is immediately after > and before its space.
				want := strings.Index(tc.line, ">") + 1
				if loc.Line != 2 || loc.Column != want || loc.Length != 0 {
					t.Errorf("location = %+v, want line 2 byte column %d, point span", loc, want)
				}
			}
		})
	}
}
