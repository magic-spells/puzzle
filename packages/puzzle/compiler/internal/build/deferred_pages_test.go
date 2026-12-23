package build

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/magic-spells/puzzle/compiler/internal/config"
)

// deferredFixture is the equivalence site plus a `staticPaths` route, so late
// pages include a fixed route's and a generated route's.
func deferredFixture() ssgFixtureFiles {
	files := staticEquivalenceFixture()
	files["app/routes.js"] = strings.Replace(files["app/routes.js"],
		"path: '/blog/:id',", "path: '/blog/:id', staticPaths: [{ id: 'one' }, { id: 'two' }],", 1)
	return files
}

func aboutView(body, data string) string {
	return `<puzzle-view>
  <h1>` + body + `</h1>
</puzzle-view>
<script>
import { PuzzleView } from '@magic-spells/puzzle';
export default class About extends PuzzleView {
  data() { ` + data + ` }
}
</script>
`
}

// deferredSite starts a RenderLater builder on files and runs its first build.
func deferredSite(t *testing.T, files ssgFixtureFiles, cfg config.Config) (b *StaticWatchBuilder, root string) {
	t.Helper()
	requireStaticRuntime(t)
	root = writeSSGFixture(t, files)
	b, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: cfg, RenderLater: true})
	if err != nil {
		t.Fatalf("creating the static dev builder: %v", err)
	}
	t.Cleanup(b.Dispose)
	if err := b.Rebuild(nil); err != nil {
		t.Fatalf("first build failed: %v", err)
	}
	return b, root
}

func hasPage(root, rel string) bool {
	_, err := os.Stat(filepath.Join(root, "dist", filepath.FromSlash(rel)))
	return err == nil
}

func wantPages(t *testing.T, step, root string, want map[string]bool) {
	t.Helper()
	for rel, there := range want {
		if hasPage(root, rel) != there {
			t.Errorf("%s: %s in dist/ = %v, want %v", step, rel, !there, there)
		}
	}
}

// finishAndCompare renders what is left and holds dist/ to the one-shot build.
func finishAndCompare(t *testing.T, step string, b *StaticWatchBuilder, root string) {
	t.Helper()
	if _, err := b.RenderRest(); err != nil {
		t.Fatalf("%s: RenderRest: %v", step, err)
	}
	dist := filepath.Join(root, "dist")
	dev := snapshotTree(t, dist)
	if err := Build(root, Options{Development: true, Output: "static"}); err != nil {
		t.Fatalf("%s: one-shot build failed: %v", step, err)
	}
	if d := diffTrees(dev, snapshotTree(t, dist)); d != "" {
		t.Errorf("%s: dev output is not the one-shot output:\n%s", step, d)
	}
}

func TestDeferredPagesMatchOneShot(t *testing.T) {
	t.Run("plain", func(t *testing.T) {
		b, root := deferredSite(t, deferredFixture(), config.Config{Output: "static"})
		wantPages(t, "startup", root, map[string]bool{
			"index.html": true, "404.html": true, "_puzzle/about.js": true,
			"about/index.html": false, "blog/one/index.html": false,
		})
		finishAndCompare(t, "startup", b, root)
		if n, err := b.RenderRest(); n != 0 || err != nil {
			t.Errorf("a second RenderRest = %d, %v; want nothing left", n, err)
		}
	})
	t.Run("page CSS", func(t *testing.T) {
		files := deferredFixture()
		files["app/views/about.css"] = ".about { color: teal; }\n"
		files["app/views/About.pzl"] = strings.Replace(aboutView("About", "return {};"), "export default", "import './about.css';\nexport default", 1)
		b, root := deferredSite(t, files, config.Config{Output: "static"})
		if err := b.EnsurePage(context.Background(), "/about"); err != nil {
			t.Fatal(err)
		}
		if page := readFile(t, filepath.Join(root, "dist", "about", "index.html")); !strings.Contains(page, `href="/_puzzle/about.css"`) {
			t.Errorf("a late page does not link its stylesheet:\n%s", page)
		}
		finishAndCompare(t, "page CSS", b, root)
	})
	t.Run("locale prefixes", func(t *testing.T) {
		b, root := deferredSite(t, prefixRoutingFixture(`<a href={ link('/about') }>About</a>`),
			config.Config{Output: "static", I18n: prefixRoutingI18n, Site: "https://example.com"})
		wantPages(t, "startup", root, map[string]bool{
			"index.html": true, "es/index.html": true, "es/404.html": true, "sitemap.xml": true,
			"about/index.html": false, "es/about/index.html": false,
		})
		if err := b.EnsurePage(context.Background(), "/es/about/"); err != nil {
			t.Fatal(err)
		}
		wantPages(t, "after /es/about/", root, map[string]bool{"about/index.html": true, "es/about/index.html": true})
		finishAndCompare(t, "locale prefixes", b, root)
	})
}

func TestEnsurePageRendersOnlyThatRoute(t *testing.T) {
	b, root := deferredSite(t, deferredFixture(), config.Config{Output: "static"})
	for _, url := range []string{"/nope", "/favicon.ico", "/../about/../..", "/blog"} {
		if err := b.EnsurePage(context.Background(), url); err != nil {
			t.Errorf("EnsurePage(%s) = %v, want nil", url, err)
		}
	}
	wantPages(t, "unknown URLs", root, map[string]bool{"about/index.html": false, "blog/one/index.html": false})

	if err := b.EnsurePage(context.Background(), "/blog/two"); err != nil {
		t.Fatal(err)
	}
	wantPages(t, "after /blog/two", root, map[string]bool{"blog/two/index.html": true, "about/index.html": false})
}

// A save made while pages are still waiting renders its own routes and leaves
// the rest waiting — it neither falls back to a full render nor loses them.
func TestDeferredPagesSurviveASave(t *testing.T) {
	b, root := deferredSite(t, deferredFixture(), config.Config{Output: "static"})
	about := filepath.Join(root, "app", "views", "About.pzl")
	note := filepath.Join(root, "app", "lib", "home-note.js")

	write(t, note, "export const note = 'REVISED NOTE';\n")
	if err := b.Rebuild([]string{note}); err != nil {
		t.Fatal(err)
	}
	(&wantPlan{routes: []string{"/"}}).check(t, "home save", b.lastPlan)
	wantPages(t, "home save", root, map[string]bool{"about/index.html": false, "blog/one/index.html": false})

	write(t, about, aboutView("About, revised", "return {};"))
	if err := b.Rebuild([]string{about}); err != nil {
		t.Fatal(err)
	}
	(&wantPlan{routes: []string{"/about"}}).check(t, "about save", b.lastPlan)
	wantPages(t, "about save", root, map[string]bool{"about/index.html": true, "blog/one/index.html": false})
	finishAndCompare(t, "after both saves", b, root)
}

// Saves, requests and the background render overlap in a real session. Whatever
// the interleaving, no page may come from an older source than the last save.
func TestDeferredPagesConcurrentWithRebuilds(t *testing.T) {
	b, root := deferredSite(t, deferredFixture(), config.Config{Output: "static"})
	about := filepath.Join(root, "app", "views", "About.pzl")

	var wg sync.WaitGroup
	for _, url := range []string{"/about", "/blog/one", "/blog/two", "/about"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := b.EnsurePage(context.Background(), url); err != nil {
				t.Errorf("EnsurePage(%s): %v", url, err)
			}
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		if _, err := b.RenderRest(); err != nil {
			t.Errorf("RenderRest: %v", err)
		}
	}()
	for _, body := range []string{"rev 1", "rev 2"} {
		write(t, about, aboutView(body, "return {};"))
		if err := b.Rebuild([]string{about}); err != nil {
			t.Fatal(err)
		}
	}
	wg.Wait()
	if page := readFile(t, filepath.Join(root, "dist", "about", "index.html")); !strings.Contains(page, "rev 2") {
		t.Errorf("the served page is older than the last save:\n%s", page)
	}
	finishAndCompare(t, "after overlap", b, root)
}

func TestDeferredPageErrors(t *testing.T) {
	files := deferredFixture()
	files["app/views/About.pzl"] = aboutView("About", "throw new Error('no data here');")
	b, root := deferredSite(t, files, config.Config{Output: "static"})
	about := filepath.Join(root, "app", "views", "About.pzl")

	// The background render reports a page nobody opened, naming its route.
	if _, err := b.RenderRest(); err == nil || !strings.Contains(err.Error(), `route "/about": no data here`) {
		t.Fatalf("RenderRest = %v, want the /about failure", err)
	}
	if err := b.EnsurePage(context.Background(), "/about"); err == nil || !strings.Contains(err.Error(), "no data here") {
		t.Fatalf("EnsurePage(/about) = %v, want its failure", err)
	}
	// One broken page does not take the others down.
	if err := b.EnsurePage(context.Background(), "/blog/one"); err != nil {
		t.Fatalf("a healthy page failed beside a broken one: %v", err)
	}

	// A broken compile: a page with no copy yet cannot be rendered from the
	// half-written bundle, and says so.
	write(t, about, "<puzzle-view><h1>unclosed</puzzle-view>\n")
	if err := b.Rebuild([]string{about}); err == nil {
		t.Fatal("a broken .pzl should fail the rebuild")
	}
	if err := b.EnsurePage(context.Background(), "/about"); !errors.Is(err, ErrPageStale) {
		t.Errorf("EnsurePage during a broken build = %v, want ErrPageStale", err)
	}
	if n, err := b.RenderRest(); n != 0 || err != nil {
		t.Errorf("RenderRest during a broken build = %d, %v; want nothing", n, err)
	}

	write(t, about, aboutView("About, fixed", "return {};"))
	if err := b.Rebuild([]string{about}); err != nil {
		t.Fatalf("the fix did not build: %v", err)
	}
	finishAndCompare(t, "after the fix", b, root)
}

// The home page is part of the first build, so app-wide setup that throws fails
// it before anything is reported ready — and the retry is still a startup build.
func TestDeferredFirstBuildFailsOnHome(t *testing.T) {
	requireStaticRuntime(t)
	files := deferredFixture()
	app := files["app/app.js"]
	files["app/app.js"] = strings.Replace(app, "routes });", "routes, beforeMount() { throw new Error('setup broke'); } });", 1)
	root := writeSSGFixture(t, files)
	b, err := NewStaticWatchBuilder(root, StaticWatchOptions{Config: config.Config{Output: "static"}, RenderLater: true})
	if err != nil {
		t.Fatal(err)
	}
	defer b.Dispose()
	if err := b.Rebuild(nil); err == nil || !strings.Contains(err.Error(), "setup broke") {
		t.Fatalf("first build = %v, want the beforeMount failure", err)
	}
	appFile := filepath.Join(root, "app", "app.js")
	write(t, appFile, app)
	if err := b.Rebuild([]string{appFile}); err != nil {
		t.Fatal(err)
	}
	wantPages(t, "retry", root, map[string]bool{"index.html": true, "about/index.html": false})
	finishAndCompare(t, "retry", b, root)
}
