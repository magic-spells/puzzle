package build

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"

	"github.com/magic-spells/puzzle/compiler/internal/config"
	"github.com/magic-spells/puzzle/compiler/internal/plugin"
)

// staticEquivalenceFixture is baseSSGFixture plus everything the equivalence
// sequence has to be able to mutate: a component with a <style> block, an
// {#svg}-inlined icon, and a couple of public assets.
func staticEquivalenceFixture() ssgFixtureFiles {
	files := baseSSGFixture()
	files["app/components/Card.pzl"] = `<puzzle-view>
  <section class="card"><span>{#svg 'icons/logo.svg'}</span><Children/></section>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Card extends PuzzleView {}
</script>
<style>
.card { color: rebeccapurple; }
</style>
`
	files["app/assets/icons/logo.svg"] = `<svg viewBox="0 0 24 24"><path d="M0 ORIGINAL"/></svg>`
	files["app/views/Home.pzl"] = `<puzzle-view>
  <h1>Home</h1>
  <p>{label}</p>
  <p>{site}</p>
  <p>{noteText}</p>
  <Card>body</Card>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
import Card from '../components/Card.pzl';
import { tone } from '../public/tokens.js';
import { siteName } from '../lib/site-data.js';
import { note } from '../lib/home-note.js';
export default class Home extends PuzzleView {
  data() { return { greeting: 'hello', label: tone, site: siteName, noteText: note }; }
}
</script>
`
	// site-data.js is the overlap the render-wide walk exists for: app.js reads
	// it while wiring the app (so it shapes every page) AND Home.pzl imports it
	// directly. home-note.js is the ordinary case next to it — a helper only one
	// view imports, which must stay that route's business.
	files["app/lib/site-data.js"] = "export const siteName = 'ORIGINAL SITE';\n"
	files["app/lib/home-note.js"] = "export const note = 'ORIGINAL NOTE';\n"
	files["app/app.js"] = `import { PuzzleApp } from '@magic-spells/puzzle';
import routes from './routes.js';
import { siteName } from './lib/site-data.js';
const app = new PuzzleApp({ target: '#app', routes });
app.siteName = siteName;
app.mount();
export default app;
`
	files["app/public/robots.txt"] = "User-agent: *\n"
	files["app/public/assets/note.txt"] = "one\n"
	// A module that lives under public/ and is imported by one page — the case
	// that separates "copied verbatim" from "compiled in".
	files["app/public/tokens.js"] = "export const tone = 'ORIGINAL';\n"
	return files
}

// staticEquivalenceFixtureI18n is the same fixture with translations configured
// (D175): every page carries the default table's island, so a locale edit is
// render-wide — the step at the end of the i18n sequence.
func staticEquivalenceFixtureI18n() map[string]string {
	files := staticEquivalenceFixture()
	files["puzzle.json"] = `{ "i18n": { "locales": ["en"], "defaultLocale": "en" } }`
	files["app/locales/en.json"] = `{ "site": { "name": "ORIGINAL" } }`
	return files
}

// equivalenceI18n mirrors the i18n fixture's puzzle.json for the dev
// builder, which (like puzzle dev) takes an already-loaded config.
var equivalenceI18n = &config.I18n{Locales: []string{"en"}, DefaultLocale: "en"}

// wantFull / wantRoutes describe the classification a step must produce, so the
// equivalence sequence proves the partial paths are actually TAKEN rather than
// quietly falling back to a full render everywhere (which would pass the
// byte-identity check while buying nothing).
type wantPlan struct {
	full   bool
	routes []string
}

func (w *wantPlan) check(t *testing.T, name string, got renderPlan) {
	t.Helper()
	if w == nil {
		return
	}
	if got.full != w.full {
		t.Errorf("%s: classified full=%v (%s), want full=%v", name, got.full, got.reason, w.full)
		return
	}
	if w.full {
		return
	}
	if strings.Join(got.routes, ",") != strings.Join(w.routes, ",") {
		t.Errorf("%s: rendered routes %v, want %v", name, got.routes, w.routes)
	}
}

// snapshotTree reads every file under dir into a path→contents map. Directories
// are represented only by the files inside them, which is what "the site a host
// would serve" means.
func snapshotTree(t *testing.T, dir string) map[string]string {
	t.Helper()
	out := map[string]string{}
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(dir, p)
		if err != nil {
			return err
		}
		data, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		out[filepath.ToSlash(rel)] = string(data)
		return nil
	})
	if err != nil {
		t.Fatalf("snapshotting %s: %v", dir, err)
	}
	return out
}

// diffTrees renders the first few differences between two snapshots.
func diffTrees(warm, oneShot map[string]string) string {
	var msgs []string
	names := map[string]bool{}
	for k := range warm {
		names[k] = true
	}
	for k := range oneShot {
		names[k] = true
	}
	sorted := make([]string, 0, len(names))
	for k := range names {
		sorted = append(sorted, k)
	}
	sort.Strings(sorted)
	for _, name := range sorted {
		w, inWarm := warm[name]
		o, inOne := oneShot[name]
		switch {
		case !inOne:
			msgs = append(msgs, fmt.Sprintf("only the dev rebuild produced %s", name))
		case !inWarm:
			msgs = append(msgs, fmt.Sprintf("only the one-shot build produced %s", name))
		case w != o:
			msgs = append(msgs, fmt.Sprintf("%s differs (dev %d bytes, one-shot %d bytes)\n  dev:      %.200q\n  one-shot: %.200q",
				name, len(w), len(o), w, o))
		}
		if len(msgs) >= 4 {
			break
		}
	}
	return strings.Join(msgs, "\n")
}

// TestStaticWatchBuilderMatchesOneShot is the contract this whole phase rests
// on: for every kind of edit a dev session sees, the incrementally rebuilt
// dist/ must be byte-for-byte what `puzzle build --static` would have produced
// from the same sources. Anything else means the site a developer clicks
// through in dev is not the site that ships.
func TestStaticWatchBuilderMatchesOneShot(t *testing.T) {
	requireStaticRuntime(t)
	// Both halves: an app without translations (the path every existing static
	// app takes) and one with them, which adds the render-wide locale edit.
	t.Run("without i18n", func(t *testing.T) { staticWatchMatchesOneShot(t, false) })
	t.Run("with i18n", func(t *testing.T) { staticWatchMatchesOneShot(t, true) })
}

func staticWatchMatchesOneShot(t *testing.T, withI18n bool) {
	fixture, cfg := staticEquivalenceFixture(), config.Config{Output: "static"}
	if withI18n {
		fixture, cfg.I18n = staticEquivalenceFixtureI18n(), equivalenceI18n
	}
	root := writeSSGFixture(t, fixture)

	write := func(rel, body string) {
		t.Helper()
		p := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	remove := func(rel string) {
		t.Helper()
		if err := os.Remove(filepath.Join(root, filepath.FromSlash(rel))); err != nil {
			t.Fatal(err)
		}
	}
	abs := func(rel string) string { return filepath.Join(root, filepath.FromSlash(rel)) }

	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: cfg})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()

	dist := filepath.Join(root, "dist")
	step := func(name string, changed []string, want *wantPlan, mutate func()) {
		t.Helper()
		if mutate != nil {
			mutate()
		}
		if err := builder.Rebuild(changed); err != nil {
			t.Fatalf("%s: dev rebuild failed: %v", name, err)
		}
		want.check(t, name, builder.lastPlan)
		warm := snapshotTree(t, dist)

		if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
			t.Fatalf("%s: one-shot build failed: %v", name, err)
		}
		oneShot := snapshotTree(t, dist)

		if len(warm) == 0 {
			t.Fatalf("%s: the dev rebuild produced no output", name)
		}
		if d := diffTrees(warm, oneShot); d != "" {
			t.Errorf("%s: dev output is not the one-shot output:\n%s", name, d)
		}
	}

	step("initial", nil, &wantPlan{full: true}, nil)

	step("leaf .pzl edit", []string{abs("app/views/About.pzl")}, &wantPlan{routes: []string{"/about"}}, func() {
		write("app/views/About.pzl", `<puzzle-view>
  <h1>About, revised</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class About extends PuzzleView {}
</script>
`)
	})

	step("page CSS import", []string{abs("app/views/About.pzl")}, &wantPlan{routes: []string{"/about"}}, func() {
		write("app/views/about.css", ".about { color: teal; }\n")
		write("app/views/About.pzl", `<puzzle-view>
  <h1 class="about">About, revised</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
import './about.css';
export default class About extends PuzzleView {}
</script>
`)
	})
	if about := readFile(t, filepath.Join(dist, "about", "index.html")); !strings.Contains(about, `<link rel="stylesheet" href="/_puzzle/about.css">`) {
		t.Errorf("the dev page does not link its own stylesheet:\n%s", about)
	}

	step("component edit", []string{abs("app/components/Card.pzl")}, &wantPlan{routes: []string{"/"}}, func() {
		write("app/components/Card.pzl", `<puzzle-view>
  <section class="card"><span>{#svg 'icons/logo.svg'}</span><em>edited</em><Children/></section>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Card extends PuzzleView {}
</script>
<style>
.card { color: rebeccapurple; }
</style>
`)
	})

	step("style block edit", []string{abs("app/components/Card.pzl")}, &wantPlan{routes: []string{"/"}}, func() {
		write("app/components/Card.pzl", `<puzzle-view>
  <section class="card"><span>{#svg 'icons/logo.svg'}</span><em>edited</em><Children/></section>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Card extends PuzzleView {}
</script>
<style>
.card { color: seagreen; border: 1px solid; }
</style>
`)
	})

	step("public asset added", []string{abs("app/public/added.txt")}, &wantPlan{routes: []string{}}, func() {
		write("app/public/added.txt", "added\n")
	})

	step("public asset edited", []string{abs("app/public/assets/note.txt")}, &wantPlan{routes: []string{}}, func() {
		write("app/public/assets/note.txt", "two\n")
	})

	step("public asset deleted", []string{abs("app/public/added.txt")}, &wantPlan{routes: []string{}}, func() {
		remove("app/public/added.txt")
	})

	// public/ is inside the resolve tree, so a module that lives there is a
	// module: editing it re-renders the page that imports it rather than taking
	// the copy-only zero-route path its unimported neighbours take.
	step("imported public module edit", []string{abs("app/public/tokens.js")}, &wantPlan{routes: []string{"/"}}, func() {
		write("app/public/tokens.js", "export const tone = 'REVISED';\n")
	})

	// A helper only Home.pzl imports sits BELOW its chain root, so the
	// render-wide walk never reaches it: still one route. This is the fast path
	// the cut is drawn to preserve.
	step("view-private helper edit", []string{abs("app/lib/home-note.js")}, &wantPlan{routes: []string{"/"}}, func() {
		write("app/lib/home-note.js", "export const note = 'REVISED NOTE';\n")
	})

	// The overlap case, against the REAL metafiles: site-data.js is page-reachable
	// (Home.pzl imports it) and render-wide (app.js reads it while wiring the app,
	// so it can move every page's markup and data island). Render-wide has to win
	// — attributing it to '/' alone would leave /about and 404 serving stale HTML
	// with nothing in the session to ever wash it out.
	step("module both app.js and a view import", []string{abs("app/lib/site-data.js")}, &wantPlan{full: true}, func() {
		write("app/lib/site-data.js", "export const siteName = 'REVISED SITE';\n")
	})

	// The one edit a content-hash-keyed transform memo cannot see on its own:
	// the .pzl that inlines this icon is byte-identical across the change.
	step("inlined svg edit", []string{abs("app/assets/icons/logo.svg")}, &wantPlan{routes: []string{"/"}}, func() {
		write("app/assets/icons/logo.svg", `<svg viewBox="0 0 24 24"><path d="M0 REVISED"/></svg>`)
	})

	// The layout every route inherits: partial, but the partition is the whole
	// site. The catch-all's route path is '*', which sorts first.
	step("layout edit", []string{abs("app/layouts/Default.pzl")}, &wantPlan{routes: []string{"*", "/", "/about"}}, func() {
		write("app/layouts/Default.pzl", `<puzzle-view>
  <main class="shell"><Outlet/></main>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class DefaultLayout extends PuzzleView {}
</script>
`)
	})

	// CSS that only app.js imports ships as app.css while a public page links
	// /app.css; the next step's shell drops the link and with it the file.
	step("shell links app.js CSS", []string{abs("app/app.js"), abs("app/public/index.html")}, &wantPlan{full: true}, func() {
		write("app/entry.css", "body { margin: 0; }\n")
		write("app/app.js", "import './entry.css';\n"+readFile(t, abs("app/app.js")))
		write("app/public/index.html", strings.Replace(readFile(t, abs("app/public/index.html")), "</head>", "  <link href=\"/app.css\" rel=\"stylesheet\">\n</head>", 1))
	})

	// The shell is spliced into every page and belongs to no module graph.
	step("shell edit", []string{abs("app/public/index.html")}, &wantPlan{full: true}, func() {
		write("app/public/index.html", `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="generator" content="puzzle">
  <title>Fixture Shell</title>
  <link href="/styles.css" rel="stylesheet">
</head>
<body>
  <div id="app"></div>
  <script type="module" src="/app.js"></script>
</body>
</html>
`)
	})

	// app.js owns beforeMount, the store seed and the service wiring — it is the
	// prerender graph's own root, above every chain root, so it can never be
	// partial.
	step("app entry edit (render-wide)", []string{abs("app/app.js")}, &wantPlan{full: true}, func() {
		write("app/app.js", `import { PuzzleApp } from '@magic-spells/puzzle';
import routes from './routes.js';
import { siteName } from './lib/site-data.js';
const app = new PuzzleApp({ target: '#app', routes });
app.siteName = siteName;
app.mount();
export default app;
// touched
`)
	})

	// A stylesheet outside the module graph: styles.css is recomposed on every
	// rebuild anyway and no page's HTML embeds it, so nothing needs re-rendering.
	step("standalone css edit", []string{abs("app/styles/extra.css")}, &wantPlan{routes: []string{}}, func() {
		write("app/styles/extra.css", ".extra { color: red; }\n")
	})

	step(".pzl added with its route", []string{abs("app/views/Extra.pzl"), abs("app/routes.js")}, &wantPlan{full: true}, func() {
		write("app/views/Extra.pzl", `<puzzle-view>
  <h1>Extra</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Extra extends PuzzleView {}
</script>
`)
		write("app/routes.js", `import Home from './views/Home.pzl';
import About from './views/About.pzl';
import Post from './views/Post.pzl';
import Extra from './views/Extra.pzl';
import NotFound from './views/NotFound.pzl';
import DefaultLayout from './layouts/Default.pzl';

export default [
  { path: '/', name: 'home', view: Home, layout: DefaultLayout, meta: { title: 'Home Page' } },
  { path: '/about', name: 'about', view: About, layout: DefaultLayout, meta: { title: 'About Page' } },
  { path: '/extra', name: 'extra', view: Extra, layout: DefaultLayout, meta: { title: 'Extra Page' } },
  { path: '/blog/:id', name: 'post', view: Post, layout: DefaultLayout, meta: { title: 'Post Page' } },
  { path: '*', name: 'not-found', view: NotFound, layout: DefaultLayout, meta: { title: 'Not Found Page' } },
];
`)
	})

	step("routes.js edit (route renamed)", []string{abs("app/routes.js")}, &wantPlan{full: true}, func() {
		write("app/routes.js", `import Home from './views/Home.pzl';
import About from './views/About.pzl';
import Post from './views/Post.pzl';
import Extra from './views/Extra.pzl';
import NotFound from './views/NotFound.pzl';
import DefaultLayout from './layouts/Default.pzl';

export default [
  { path: '/', name: 'home', view: Home, layout: DefaultLayout, meta: { title: 'Home Page' } },
  { path: '/about', name: 'about', view: About, layout: DefaultLayout, meta: { title: 'About Page' } },
  { path: '/bonus', name: 'bonus', view: Extra, layout: DefaultLayout, meta: { title: 'Bonus Page' } },
  { path: '/blog/:id', name: 'post', view: Post, layout: DefaultLayout, meta: { title: 'Post Page' } },
  { path: '*', name: 'not-found', view: NotFound, layout: DefaultLayout, meta: { title: 'Not Found Page' } },
];
`)
	})

	step(".pzl deleted with its route", []string{abs("app/views/Extra.pzl"), abs("app/routes.js")}, &wantPlan{full: true}, func() {
		write("app/routes.js", `import Home from './views/Home.pzl';
import About from './views/About.pzl';
import Post from './views/Post.pzl';
import NotFound from './views/NotFound.pzl';
import DefaultLayout from './layouts/Default.pzl';

export default [
  { path: '/', name: 'home', view: Home, layout: DefaultLayout, meta: { title: 'Home Page' } },
  { path: '/about', name: 'about', view: About, layout: DefaultLayout, meta: { title: 'About Page' } },
  { path: '/blog/:id', name: 'post', view: Post, layout: DefaultLayout, meta: { title: 'Post Page' } },
  { path: '*', name: 'not-found', view: NotFound, layout: DefaultLayout, meta: { title: 'Not Found Page' } },
];
`)
		remove("app/views/Extra.pzl")
	})

	if !withI18n {
		return
	}
	// A locale file is read from disk, never imported, so no metafile carries it
	// — and every page embeds the default table's island. Render-wide (D175),
	// and classified as a locale edit by route_deps.go rather than falling
	// through to the generic unknown-path fallback.
	step("locale edit (render-wide)", []string{abs("app/locales/en.json")}, &wantPlan{full: true}, func() {
		write("app/locales/en.json", `{ "site": { "name": "REVISED" } }`)
	})
	if got := builder.lastPlan.reason; got != "a locale file changed" {
		t.Errorf("locale edit classified as %q, want the locale classification", got)
	}
}

// CSS only app.js imports reaches no static page. The one-shot build names it
// on every run; a dev session names it once, like the SPA dev builder.
func TestStaticWatchWarnsUnloadedCSSOnce(t *testing.T) {
	requireStaticRuntime(t)
	files := baseSSGFixture()
	files["app/entry.css"] = "body { margin: 0; }\n"
	files["app/app.js"] = "import './entry.css';\n" + files["app/app.js"]
	root := writeSSGFixture(t, files)
	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatal(err)
	}
	defer builder.Dispose()
	for i, want := range []int{1, 0} {
		stderr := captureStderr(t, func() { err = builder.Rebuild(nil) })
		if got := strings.Count(stderr, "app/entry.css is imported outside every page's views and layouts"); err != nil || got != want {
			t.Fatalf("rebuild %d: %v; warning printed %d times, want %d: %s", i+1, err, got, want, stderr)
		}
	}
}

// An app reached through a symlink (macOS /tmp and /var are links) must serve
// the pages a one-shot build ships, not ../ URLs into .puzzle/tmp.
func TestStaticWatchSymlinkedRootMatchesOneShot(t *testing.T) {
	requireStaticRuntime(t)
	target := writeSSGFixture(t, baseSSGFixture())
	root := target + "-link"
	if err := os.Symlink(target, root); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	t.Cleanup(func() { os.Remove(root) })
	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatal(err)
	}
	defer builder.Dispose()
	if err := builder.Rebuild(nil); err != nil {
		t.Fatal(err)
	}
	dist := filepath.Join(root, "dist")
	warm := snapshotTree(t, dist)
	if !strings.Contains(warm["about/index.html"], `src="/_puzzle/about.js"`) {
		t.Errorf("about page does not load /_puzzle/about.js:\n%s", warm["about/index.html"])
	}
	if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
		t.Fatal(err)
	}
	if d := diffTrees(warm, snapshotTree(t, dist)); d != "" {
		t.Errorf("dev output is not the one-shot output:\n%s", d)
	}
}

// TestStaticWatchRecomposeStylesRendersNoRoutes: the warm Tailwind child
// rewrites its output after every save, and a styles-only change must cost
// exactly one stylesheet write. Not a single page may be re-rendered.
func TestStaticWatchRecomposeStylesRendersNoRoutes(t *testing.T) {
	requireStaticRuntime(t)
	root := writeSSGFixture(t, staticEquivalenceFixture())
	dist := filepath.Join(root, "dist")

	layer := ".tw{color:red}"
	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()
	builder.SetTailwind(func() (string, error) { return layer, nil })

	if err := builder.Rebuild(nil); err != nil {
		t.Fatalf("initial rebuild failed: %v", err)
	}
	before := snapshotTree(t, dist)
	page := filepath.Join(dist, "index.html")
	stat, err := os.Stat(page)
	if err != nil {
		t.Fatal(err)
	}

	layer = ".tw{color:blue}"
	changed, err := builder.RecomposeStyles()
	if err != nil {
		t.Fatalf("recomposing styles: %v", err)
	}
	if !changed {
		t.Error("a new Tailwind layer must reach dist/styles.css")
	}
	got, err := os.ReadFile(filepath.Join(dist, "styles.css"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(got), "color:blue") {
		t.Errorf("dist/styles.css is missing the new Tailwind layer:\n%s", got)
	}
	if !strings.Contains(string(got), "rebeccapurple") {
		t.Errorf("dist/styles.css lost the collected <style> layer:\n%s", got)
	}

	after := snapshotTree(t, dist)
	for name, want := range before {
		if name == "styles.css" {
			continue
		}
		if after[name] != want {
			t.Errorf("a styles-only change rewrote %s", name)
		}
	}
	if now, err := os.Stat(page); err != nil {
		t.Fatal(err)
	} else if !now.ModTime().Equal(stat.ModTime()) {
		t.Error("a styles-only change re-rendered dist/index.html")
	}

	// The same layer again is not a change: the browser is already holding it.
	if changed, err := builder.RecomposeStyles(); err != nil || changed {
		t.Errorf("recomposing an identical stylesheet: changed=%v err=%v", changed, err)
	}
}

// TestStaticWatchFailedSwapKeepsChangesPending: until the swap lands, dist/ is
// still the pre-edit site. A builder that believed otherwise would render only
// the NEXT save's routes and hard-link this save's stale pages back in as
// "last-good", serving them for the rest of the session.
func TestStaticWatchFailedSwapKeepsChangesPending(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("a read-only directory mode does not block the swap's renames on Windows")
	}
	if os.Geteuid() == 0 {
		t.Skip("running as root: directory permissions don't prevent the swap")
	}
	requireStaticRuntime(t)
	root := writeSSGFixture(t, staticEquivalenceFixture())
	dist := filepath.Join(root, "dist")

	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()
	if err := builder.Rebuild(nil); err != nil {
		t.Fatalf("initial rebuild failed: %v", err)
	}

	about := filepath.Join(root, "app", "views", "About.pzl")
	if err := os.WriteFile(about, []byte(`<puzzle-view>
  <h1>About, swapped</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class About extends PuzzleView {}
</script>
`), 0o644); err != nil {
		t.Fatal(err)
	}
	// The staging swap is the only phase that writes into the app root itself
	// (renaming dist/ aside); everything before it works inside .puzzle/tmp. So a
	// read-only root fails the rebuild exactly at the swap.
	if err := os.Chmod(root, 0o555); err != nil {
		t.Fatal(err)
	}
	swapErr := builder.Rebuild([]string{about})
	if err := os.Chmod(root, 0o755); err != nil {
		t.Fatal(err)
	}
	if swapErr == nil {
		t.Fatal("a rebuild that cannot swap its staging tree in must fail")
	}
	if page, err := os.ReadFile(filepath.Join(dist, "about", "index.html")); err != nil {
		t.Fatal(err)
	} else if strings.Contains(string(page), "About, swapped") {
		t.Fatal("the swap was supposed to fail; dist/ already has the new page")
	}

	// A later save of a DIFFERENT view. The About edit never reached dist/, so it
	// has to still be in the batch.
	home := filepath.Join(root, "app", "views", "Home.pzl")
	if err := os.WriteFile(home, []byte(`<puzzle-view>
  <h1>Home, later</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Home extends PuzzleView {}
</script>
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := builder.Rebuild([]string{home}); err != nil {
		t.Fatalf("recovery rebuild failed: %v", err)
	}
	warm := snapshotTree(t, dist)
	if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
		t.Fatalf("one-shot build failed: %v", err)
	}
	if d := diffTrees(warm, snapshotTree(t, dist)); d != "" {
		t.Errorf("the site served after a failed swap is not the one-shot output:\n%s", d)
	}
}

// TestStaticWatchBuilderFailureKeepsLastGoodSite pins the D148 guarantee for the
// warm path: a compile error mid-session must not disturb the served site, and
// the next good save must recover it.
func TestStaticWatchBuilderFailureKeepsLastGoodSite(t *testing.T) {
	requireStaticRuntime(t)
	root := writeSSGFixture(t, staticEquivalenceFixture())
	dist := filepath.Join(root, "dist")

	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()

	if err := builder.Rebuild(nil); err != nil {
		t.Fatalf("initial rebuild failed: %v", err)
	}
	good := snapshotTree(t, dist)

	broken := filepath.Join(root, "app", "views", "About.pzl")
	if err := os.WriteFile(broken, []byte("<puzzle-view><h1>unclosed</puzzle-view>\n<script>\nexport default class About extends PuzzleView {\n</script>\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := builder.Rebuild([]string{broken}); err == nil {
		t.Fatal("a broken .pzl should fail the rebuild")
	}
	if after := snapshotTree(t, dist); diffTrees(after, good) != "" {
		t.Errorf("a failed rebuild changed the served site:\n%s", diffTrees(after, good))
	}

	// No orphaned staging trees: a failed rebuild cleans up after itself.
	entries, err := os.ReadDir(workTmp(root))
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), stagingPrefix) {
			t.Errorf("failed rebuild left a staging tree behind: %s", e.Name())
		}
	}

	// Recovery: the next good save produces a working site again.
	if err := os.WriteFile(broken, []byte(`<puzzle-view>
  <h1>About, recovered</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class About extends PuzzleView {}
</script>
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := builder.Rebuild([]string{broken}); err != nil {
		t.Fatalf("recovery rebuild failed: %v", err)
	}
	page, err := os.ReadFile(filepath.Join(dist, "about", "index.html"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(page), "About, recovered") {
		t.Error("the recovered page did not reach dist/")
	}
}

// TestStaticWatchFailedBuildKeepsCommittedCSS proves the Tailwind-only path
// cannot publish plugin working state from a failed esbuild pass. esbuild may
// run Card.pzl's onLoad (updating its CSS) before rejecting its JavaScript.
func TestStaticWatchFailedBuildKeepsCommittedCSS(t *testing.T) {
	requireStaticRuntime(t)
	root := writeSSGFixture(t, staticEquivalenceFixture())
	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()
	if err := builder.Rebuild(nil); err != nil {
		t.Fatalf("initial rebuild failed: %v", err)
	}

	card := filepath.Join(root, "app", "components", "Card.pzl")
	broken := `<puzzle-view><section class="card"><Children/></section></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Card extends PuzzleView { broken( }
</script>
<style>
.card { color: dodgerblue; }
</style>
`
	if err := os.WriteFile(card, []byte(broken), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := builder.Rebuild([]string{card}); err == nil {
		t.Fatal("invalid JavaScript should fail after the plugin collected CSS")
	}

	builder.SetTailwind(func() (string, error) { return ".tw { display: block; }\n", nil })
	changed, err := builder.RecomposeStyles()
	if err != nil {
		t.Fatalf("recomposing after the failed build: %v", err)
	}
	if !changed {
		t.Fatal("new Tailwind bytes should rewrite the committed stylesheet")
	}
	css, err := os.ReadFile(filepath.Join(root, "dist", "styles.css"))
	if err != nil {
		t.Fatal(err)
	}
	if got := string(css); !strings.Contains(got, "rebeccapurple") || strings.Contains(got, "dodgerblue") {
		t.Fatalf("failed-build CSS leaked through RecomposeStyles:\n%s", got)
	}
}

// TestSameEntrySet covers the cheap route-set comparison that decides whether
// the per-page esbuild context has to be replaced.
func TestSameEntrySet(t *testing.T) {
	cases := []struct {
		name string
		a, b []string
		want bool
	}{
		{"identical", []string{"a", "b"}, []string{"a", "b"}, true},
		{"reordered", []string{"b", "a"}, []string{"a", "b"}, true},
		{"added", []string{"a"}, []string{"a", "b"}, false},
		{"removed", []string{"a", "b"}, []string{"a"}, false},
		{"renamed", []string{"a", "b"}, []string{"a", "c"}, false},
		{"both empty is never a match — there is no context to keep", nil, nil, false},
		{"empty vs one", nil, []string{"a"}, false},
	}
	for _, tt := range cases {
		if got := sameEntrySet(tt.a, tt.b); got != tt.want {
			t.Errorf("%s: sameEntrySet(%v, %v) = %v, want %v", tt.name, tt.a, tt.b, got, tt.want)
		}
	}
}

// TestStaticWatchPartialFallsBackWithoutLastGood pins the fallback discipline:
// a partial render is only ever a shortcut through artifacts that still exist.
// With the served tree gone there is nothing to reuse, so the rebuild must
// quietly become a full one rather than ship a site missing every page it did
// not re-render.
func TestStaticWatchPartialFallsBackWithoutLastGood(t *testing.T) {
	requireStaticRuntime(t)
	root := writeSSGFixture(t, staticEquivalenceFixture())
	dist := filepath.Join(root, "dist")

	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()

	if err := builder.Rebuild(nil); err != nil {
		t.Fatalf("initial rebuild failed: %v", err)
	}
	// The graph is warm now, so this edit would classify as one route…
	if err := os.WriteFile(filepath.Join(root, "app", "views", "About.pzl"), []byte(`<puzzle-view>
  <h1>About, again</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class About extends PuzzleView {}
</script>
`), 0o644); err != nil {
		t.Fatal(err)
	}
	// …but with the last-good tree deleted, the pages it would have reused are
	// nowhere to be copied from.
	if err := os.RemoveAll(dist); err != nil {
		t.Fatal(err)
	}
	if err := builder.Rebuild([]string{filepath.Join(root, "app", "views", "About.pzl")}); err != nil {
		t.Fatalf("rebuild after losing dist/ failed: %v", err)
	}
	if !builder.lastPlan.full {
		t.Errorf("expected the rebuild to fall back to a full render, got routes %v", builder.lastPlan.routes)
	}
	warm := snapshotTree(t, dist)
	if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
		t.Fatalf("one-shot build failed: %v", err)
	}
	if d := diffTrees(warm, snapshotTree(t, dist)); d != "" {
		t.Errorf("the fallback rebuild is not the one-shot output:\n%s", d)
	}
}

// TestStaticWatchPendingChangesSurviveAFailedRebuild covers the staleness hole
// route-level invalidation would otherwise have: the graph is only refreshed by
// a rebuild that SUCCEEDS, so an import added during a broken save must keep
// being classified until a graph that knows about it exists.
func TestStaticWatchPendingChangesSurviveAFailedRebuild(t *testing.T) {
	requireStaticRuntime(t)
	root := writeSSGFixture(t, staticEquivalenceFixture())

	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()
	if err := builder.Rebuild(nil); err != nil {
		t.Fatalf("initial rebuild failed: %v", err)
	}

	// A save that cannot build: routes.js is a render-wide module, so its change
	// is a full render — and it must still be pending after the failure.
	routes := filepath.Join(root, "app", "routes.js")
	original, err := os.ReadFile(routes)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(routes, []byte("import Missing from './views/Missing.pzl';\n"+string(original)), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := builder.Rebuild([]string{routes}); err == nil {
		t.Fatal("a routes.js importing a missing view should fail the rebuild")
	}

	// The next save touches only a leaf. On its own that is one route — but
	// routes.js is still pending, so the batch is a full render.
	if err := os.WriteFile(routes, original, 0o644); err != nil {
		t.Fatal(err)
	}
	leaf := filepath.Join(root, "app", "views", "About.pzl")
	if err := os.WriteFile(leaf, []byte(`<puzzle-view>
  <h1>About, third</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class About extends PuzzleView {}
</script>
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := builder.Rebuild([]string{leaf}); err != nil {
		t.Fatalf("recovery rebuild failed: %v", err)
	}
	if !builder.lastPlan.full {
		t.Errorf("a change batch carrying a failed save's render-wide edit must be full, got %v", builder.lastPlan.routes)
	}
}

// TestStaticWatchStaticPathsRebuilds: a `staticPaths` route (D179) is ONE
// route to the dev loop — its generated pages share one entry, its view edit
// re-renders all of them, and an edit elsewhere reuses them. The list itself
// is re-read on every rebuild (here from the environment, standing in for an
// external data source no file change reports): an entry that appeared has no
// last-good page, so the partial render falls back to a full one; an entry that
// disappeared is simply no longer written. Every step ends byte-identical to a
// one-shot build.
func TestStaticWatchStaticPathsRebuilds(t *testing.T) {
	requireStaticRuntime(t)
	const listVar = "PUZZLE_TEST_STATIC_PATHS"
	files := baseSSGFixture()
	files["app/routes.js"] = strings.Replace(files["app/routes.js"],
		"view: Post, layout: DefaultLayout, meta: { title: 'Post Page' } }",
		"view: Post, layout: DefaultLayout, meta: { title: 'Post Page' },\n"+
			"    staticPaths: () => (process.env."+listVar+" || '').split(',').filter(Boolean).map((id) => ({ id })) }",
		1)
	post := func(heading string) string {
		return `<puzzle-view>
  <h1>` + heading + ` {id}</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Post extends PuzzleView {
  data() { return { id: this.params.id }; }
}
</script>
`
	}
	files["app/views/Post.pzl"] = post("Post")
	root := writeSSGFixture(t, files)
	dist := filepath.Join(root, "dist")
	read := func(rel string) string {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(dist, filepath.FromSlash(rel)))
		if err != nil {
			t.Fatalf("reading dist/%s: %v", rel, err)
		}
		return string(data)
	}
	exists := func(rel string) bool {
		_, err := os.Stat(filepath.Join(dist, filepath.FromSlash(rel)))
		return err == nil
	}
	edit := func(rel, body string) string {
		t.Helper()
		p := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	matchesOneShot := func(step string) {
		t.Helper()
		warm := snapshotTree(t, dist)
		if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
			t.Fatalf("%s: one-shot build failed: %v", step, err)
		}
		if d := diffTrees(warm, snapshotTree(t, dist)); d != "" {
			t.Errorf("%s: the dev rebuild is not the one-shot output:\n%s", step, d)
		}
	}

	t.Setenv(listVar, "a,b")
	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()
	if err := builder.Rebuild(nil); err != nil {
		t.Fatalf("initial rebuild failed: %v", err)
	}
	if !strings.Contains(read("blog/a/index.html"), "Post a") || !strings.Contains(read("blog/b/index.html"), "Post b") {
		t.Fatal("initial render is missing a generated page")
	}
	entry := read("_puzzle/blog--_id.js")
	if !strings.Contains(entry, "data-puzzle-static-route") {
		t.Errorf("the shared entry does not read the page's route island:\n%s", entry)
	}

	// The route's view: one route, every generated page re-rendered.
	viewFile := edit("app/views/Post.pzl", post("Entry"))
	if err := builder.Rebuild([]string{viewFile}); err != nil {
		t.Fatalf("view rebuild failed: %v", err)
	}
	(&wantPlan{routes: []string{"/blog/:id"}}).check(t, "view edit", builder.lastPlan)
	if !strings.Contains(read("blog/a/index.html"), "Entry a") || !strings.Contains(read("blog/b/index.html"), "Entry b") {
		t.Error("a view edit did not re-render every generated page")
	}
	matchesOneShot("view edit")

	// The list changes under an edit elsewhere: "c" is new, so there is no
	// last-good page to reuse and the rebuild becomes a full render; "a" is gone.
	t.Setenv(listVar, "b,c")
	homeFile := edit("app/views/Home.pzl", "<puzzle-view>\n  <h1>Home, again</h1>\n</puzzle-view>\n")
	if err := builder.Rebuild([]string{homeFile}); err != nil {
		t.Fatalf("rebuild with a new entry failed: %v", err)
	}
	if !builder.lastPlan.full {
		t.Errorf("a new entry with no last-good page must fall back to a full render, got %v", builder.lastPlan.routes)
	}
	if exists("blog/a/index.html") || !strings.Contains(read("blog/c/index.html"), "Entry c") {
		t.Error("the rebuild did not drop the removed entry and add the new one")
	}
	matchesOneShot("entry added")

	// Only a removal: the partial render still runs, reusing "b".
	t.Setenv(listVar, "b")
	aboutFile := edit("app/views/About.pzl", "<puzzle-view>\n  <h1>About, again</h1>\n</puzzle-view>\n")
	if err := builder.Rebuild([]string{aboutFile}); err != nil {
		t.Fatalf("rebuild with a removed entry failed: %v", err)
	}
	(&wantPlan{routes: []string{"/about"}}).check(t, "entry removed", builder.lastPlan)
	if exists("blog/c/index.html") || !strings.Contains(read("blog/b/index.html"), "Entry b") {
		t.Error("the partial rebuild did not drop the removed entry while reusing the rest")
	}
	matchesOneShot("entry removed")
}

// TestStaticWatchSkippedRouteViewIsChainRoot: a route the prerender SKIPS still
// hangs off the route table, so its views have to cut the render-wide walk like
// any other chain root. Without them the walk descends through the skipped route
// and marks every component it shares with a rendered page render-wide — the
// `/blog` index beside `/blog/:id` shape — so one component edit re-renders the
// whole site on every save.
func TestStaticWatchSkippedRouteViewIsChainRoot(t *testing.T) {
	requireStaticRuntime(t)
	files := baseSSGFixture()
	card := `<puzzle-view>
  <article class="card"><Children/></article>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Card extends PuzzleView {}
</script>
`
	files["app/components/Card.pzl"] = card
	// Home renders at '/'; Post is the view of the DYNAMIC '/blog/:id' route,
	// which v1 skips. Both import the same component.
	files["app/views/Home.pzl"] = `<puzzle-view>
  <Card>home</Card>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
import Card from '../components/Card.pzl';
export default class Home extends PuzzleView {}
</script>
`
	files["app/views/Post.pzl"] = `<puzzle-view>
  <Card>post</Card>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
import Card from '../components/Card.pzl';
export default class Post extends PuzzleView {}
</script>
`
	root := writeSSGFixture(t, files)

	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()
	if err := builder.Rebuild(nil); err != nil {
		t.Fatalf("initial rebuild failed: %v", err)
	}

	component := filepath.Join(root, "app", "components", "Card.pzl")
	if err := os.WriteFile(component, []byte(strings.Replace(card, "card", "card revised", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := builder.Rebuild([]string{component}); err != nil {
		t.Fatalf("component rebuild failed: %v", err)
	}
	plan := builder.lastPlan
	if plan.full {
		t.Fatalf("a component shared with a SKIPPED route classified render-wide (%s) — every save re-renders the site", plan.reason)
	}
	if strings.Join(plan.routes, ",") != "/" {
		t.Errorf("component edit rendered %v, want just the route that ships it", plan.routes)
	}

	// And the partial output is still the site a one-shot build produces.
	warm := snapshotTree(t, filepath.Join(root, "dist"))
	if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
		t.Fatalf("one-shot build failed: %v", err)
	}
	if d := diffTrees(warm, snapshotTree(t, filepath.Join(root, "dist"))); d != "" {
		t.Errorf("the partial rebuild is not the one-shot output:\n%s", d)
	}
}

// prefixRoutingFixture is i18nFixture under prefix routing (D177), with a
// component on the home page so a component edit has exactly one route to
// re-render — in every locale.
func prefixRoutingFixture(homeLink string) ssgFixtureFiles {
	files := i18nFixture()
	files["puzzle.json"] = `{ "output": "static", "site": "https://example.com", "i18n": { "locales": ["en", "es"], "defaultLocale": "en", "routing": "prefix" } }`
	files["app/components/Badge.pzl"] = prefixBadge("ORIGINAL BADGE")
	files["app/views/Home.pzl"] = prefixHome(homeLink)
	return files
}

func prefixBadge(text string) string {
	return `<puzzle-view>
  <span class="badge">` + text + `</span>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class Badge extends PuzzleView {}
</script>
`
}

func prefixHome(link string) string {
	return `<puzzle-view>
  <h1>{ t('home.title') }</h1>
  <Badge/>
  ` + link + `
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
import Badge from '../components/Badge.pzl';
export default class Home extends PuzzleView {}
</script>
`
}

var prefixRoutingI18n = &config.I18n{Locales: []string{"en", "es"}, DefaultLocale: "en", Routing: config.RoutingPrefix}

// TestStaticWatchLocaleRouting covers `puzzle dev` under i18n.routing: 'prefix'
// (D177): the routing define reaches every dev pass, a component edit re-renders
// its route in every locale, a locale-file edit re-renders the site, the
// root-relative href warning follows edits, and the result is still the
// one-shot build's output.
func TestStaticWatchLocaleRouting(t *testing.T) {
	requireStaticRuntime(t)
	root := writeSSGFixture(t, prefixRoutingFixture(`<a href={ link('/about') }>About</a>`))
	abs := func(rel string) string { return filepath.Join(root, filepath.FromSlash(rel)) }
	dist := filepath.Join(root, "dist")
	cfg := config.Config{Output: "static", I18n: prefixRoutingI18n, Site: "https://example.com"}

	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: cfg})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	defer builder.Dispose()
	rebuild := func(name string, changed ...string) string {
		t.Helper()
		var rebuildErr error
		out := captureStderr(t, func() { rebuildErr = builder.Rebuild(changed) })
		if rebuildErr != nil {
			t.Fatalf("%s: dev rebuild failed: %v", name, rebuildErr)
		}
		return out
	}
	page := func(rel string) string { return readFile(t, filepath.Join(dist, filepath.FromSlash(rel))) }

	if stderr := rebuild("initial"); strings.Contains(stderr, "skips the locale prefix") {
		t.Errorf("initial: a link() href warned:\n%s", stderr)
	}
	for name, pl := range map[string]*plugin.Plugin{"app": builder.appPl, "prerender": builder.prePl, "pages": builder.pagesPl} {
		if pl == nil {
			t.Fatalf("%s pass has no plugin after the initial rebuild", name)
		}
		if got := bundleDefines(pl, bundleFlags{Dev: true})["__PUZZLE_HAS_LOCALE_ROUTING__"]; got != "true" {
			t.Errorf("%s pass: __PUZZLE_HAS_LOCALE_ROUTING__ = %s in dev, want true", name, got)
		}
	}
	for rel, want := range map[string]string{"index.html": "Welcome", "es/index.html": "Bienvenido"} {
		if body := page(rel); !strings.Contains(body, want) || !strings.Contains(body, "ORIGINAL BADGE") {
			t.Errorf("initial %s missing %q or the badge:\n%s", rel, want, body)
		}
	}
	if _, err := os.Stat(filepath.Join(dist, "es", "404.html")); err != nil {
		t.Errorf("dev output has no es/404.html: %v", err)
	}

	// A component edit: one route, rendered in both locales.
	write(t, abs("app/components/Badge.pzl"), prefixBadge("REVISED BADGE"))
	rebuild("component edit", abs("app/components/Badge.pzl"))
	if plan := builder.lastPlan; plan.full || strings.Join(plan.routes, ",") != "/" {
		t.Errorf("component edit planned full=%v routes=%v (%s), want just /", plan.full, plan.routes, plan.reason)
	}
	for _, rel := range []string{"index.html", "es/index.html"} {
		if body := page(rel); !strings.Contains(body, "REVISED BADGE") {
			t.Errorf("component edit did not re-render %s:\n%s", rel, body)
		}
	}

	// A root-relative href added by an edit warns on that rebuild...
	write(t, abs("app/views/Home.pzl"), prefixHome(`<a href="/about">About</a>`))
	stderr := rebuild("href added", abs("app/views/Home.pzl"))
	if !strings.Contains(stderr, `app/views/Home.pzl:4:6: href="/about" skips the locale prefix`) {
		t.Errorf("href added: no positioned warning on the rebuild:\n%s", stderr)
	}
	// ...and is gone once the href is fixed.
	write(t, abs("app/views/Home.pzl"), prefixHome(`<a href={ link('/about') }>About</a>`))
	if stderr := rebuild("href fixed", abs("app/views/Home.pzl")); strings.Contains(stderr, "skips the locale prefix") {
		t.Errorf("href fixed: the warning still printed:\n%s", stderr)
	}
	if got := builder.usage.RootHrefs; len(got) != 0 {
		t.Errorf("href fixed: the builder's scan still holds %+v", got)
	}

	// A locale-file edit is render-wide and lands in that locale's pages.
	write(t, abs("app/locales/es.json"), `{ "home": { "title": "Hola de nuevo" } }`)
	rebuild("locale edit", abs("app/locales/es.json"))
	if plan := builder.lastPlan; !plan.full || plan.reason != "a locale file changed" {
		t.Errorf("locale edit planned full=%v (%s), want the render-wide locale classification", plan.full, plan.reason)
	}
	if body := page("es/index.html"); !strings.Contains(body, "Hola de nuevo") {
		t.Errorf("locale edit did not re-render es/index.html:\n%s", body)
	}
	if body := page("index.html"); !strings.Contains(body, "Welcome") {
		t.Errorf("locale edit changed the default page:\n%s", body)
	}

	warm := snapshotTree(t, dist)
	if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
		t.Fatalf("one-shot build failed: %v", err)
	}
	if d := diffTrees(warm, snapshotTree(t, dist)); d != "" {
		t.Errorf("the dev output is not the one-shot output:\n%s", d)
	}
}

// TestStaticSitemapAndPublicFile: with `site` set the prerender writes
// dist/sitemap.xml (D177), and a public/sitemap.xml wins instead. Neither the
// public-folder validation nor the public copy may reject or double-write it,
// in the one-shot build or in a dev session — including a partial rebuild,
// whose sitemap must still list every page.
func TestStaticSitemapAndPublicFile(t *testing.T) {
	requireStaticRuntime(t)
	cfg := config.Config{Output: "static", I18n: prefixRoutingI18n, Site: "https://example.com"}
	const hand = "<?xml version=\"1.0\"?>\n<urlset>HAND WRITTEN</urlset>\n"

	t.Run("generated", func(t *testing.T) {
		root := writeSSGFixture(t, prefixRoutingFixture(""))
		sitemap := filepath.Join(root, "dist", "sitemap.xml")
		if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
			t.Fatalf("one-shot build: %v", err)
		}
		oneShot := readFile(t, sitemap)
		for _, want := range []string{"<loc>https://example.com/about</loc>", "<loc>https://example.com/es/about</loc>", `hreflang="es"`} {
			if !strings.Contains(oneShot, want) {
				t.Errorf("one-shot sitemap missing %s:\n%s", want, oneShot)
			}
		}

		builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: cfg})
		if err != nil {
			t.Fatalf("creating the static dev builder: %v", err)
		}
		defer builder.Dispose()
		if err := builder.Rebuild(nil); err != nil {
			t.Fatalf("initial dev rebuild: %v", err)
		}
		if got := readFile(t, sitemap); got != oneShot {
			t.Errorf("dev sitemap differs from the one-shot one:\n%s\nwant\n%s", got, oneShot)
		}
		badge := filepath.Join(root, "app", "components", "Badge.pzl")
		write(t, badge, prefixBadge("REVISED BADGE"))
		if err := builder.Rebuild([]string{badge}); err != nil {
			t.Fatalf("partial dev rebuild: %v", err)
		}
		if builder.lastPlan.full {
			t.Fatalf("the component edit was not a partial rebuild (%s)", builder.lastPlan.reason)
		}
		if got := readFile(t, sitemap); got != oneShot {
			t.Errorf("a partial rebuild changed the sitemap:\n%s\nwant\n%s", got, oneShot)
		}
	})

	t.Run("public file wins", func(t *testing.T) {
		files := prefixRoutingFixture("")
		files["app/public/sitemap.xml"] = hand
		root := writeSSGFixture(t, files)
		sitemap := filepath.Join(root, "dist", "sitemap.xml")
		if err := ValidatePublic(root, false, prefixRoutingI18n); err != nil {
			t.Fatalf("ValidatePublic rejected public/sitemap.xml: %v", err)
		}
		if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
			t.Fatalf("one-shot build: %v", err)
		}
		if got := readFile(t, sitemap); got != hand {
			t.Errorf("one-shot build replaced public/sitemap.xml:\n%s", got)
		}

		builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: cfg})
		if err != nil {
			t.Fatalf("creating the static dev builder: %v", err)
		}
		defer builder.Dispose()
		if err := builder.Rebuild(nil); err != nil {
			t.Fatalf("initial dev rebuild: %v", err)
		}
		if got := readFile(t, sitemap); got != hand {
			t.Errorf("dev build replaced public/sitemap.xml:\n%s", got)
		}
		public := filepath.Join(root, "app", "public", "sitemap.xml")
		edited := strings.Replace(hand, "HAND WRITTEN", "HAND EDITED", 1)
		write(t, public, edited)
		if err := builder.Rebuild([]string{public}); err != nil {
			t.Fatalf("public edit rebuild: %v", err)
		}
		if got := readFile(t, sitemap); got != edited {
			t.Errorf("dev did not serve the edited public/sitemap.xml:\n%s", got)
		}
	})
}

func TestStaticHotUpdateTakesTemplatesAlone(t *testing.T) {
	root := writeSSGFixture(t, baseSSGFixture())
	about := filepath.Join(root, "app", "views", "About.pzl")
	content := filepath.Join(root, "app", "content.md")
	save := func(path, text string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	view := func(heading, member string) string {
		return `<puzzle-view><h1>` + heading + `</h1></puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class About extends PuzzleView {` + member + `}
</script>
`
	}
	save(about, view("one", ""))
	builder, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}, Hot: true})
	if err != nil {
		t.Fatal(err)
	}
	defer builder.Dispose()
	rebuild := func(paths ...string) bool {
		t.Helper()
		if err := builder.Rebuild(paths); err != nil {
			t.Fatal(err)
		}
		reload, _ := builder.Landed()
		return reload
	}
	if !rebuild() {
		t.Fatal("the first build must reload")
	}

	save(about, view("two", ""))
	if modules, ok := builder.HotUpdate([]string{about}); !ok || len(modules) != 1 {
		t.Fatalf("a template edit was not hot: %v %v", modules, ok)
	}
	if rebuild(about) {
		t.Error("the page already has the edit, and was told to reload")
	}
	page, _ := os.ReadFile(filepath.Join(root, "dist", "about", "index.html"))
	if !strings.Contains(string(page), "two") {
		t.Error("the page on disk does not have the edit")
	}

	// Content a view reads at build time is in no bundle.
	save(about, view("three", ""))
	save(content, "x")
	if _, ok := builder.HotUpdate([]string{about, content}); ok {
		t.Error("a batch with another file was hot")
	}
	if !rebuild(about, content) {
		t.Error("a batch with another file did not reload")
	}
	save(about, view("four", ""))
	if err := os.Remove(content); err != nil {
		t.Fatal(err)
	}
	if _, ok := builder.HotUpdate([]string{about, content}); ok {
		t.Error("a batch that deletes another file was hot")
	}
	if !rebuild(about, content) {
		t.Error("a batch that deletes another file did not reload")
	}
	save(about, view("three", ""))
	if _, ok := builder.HotUpdate([]string{about, about + ".tmp.123"}); !ok {
		t.Error("an editor's temporary file made a template edit reload")
	}
	rebuild(about)

	save(about, view("three", "extra() {}"))
	if _, ok := builder.HotUpdate([]string{about}); ok {
		t.Error("a script edit was hot")
	}
	if !rebuild(about) {
		t.Error("a script edit did not reload")
	}
}
