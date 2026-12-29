package build

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// hotApp is a small SPA with one public stylesheet, built once.
func hotApp(t *testing.T, opts WatchOptions) (*WatchBuilder, func(rel, body string) string) {
	t.Helper()
	root := t.TempDir()
	t.Setenv(RuntimeEnvVar, repoRuntimeRoot(t))
	write := func(rel, body string) string {
		t.Helper()
		path := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	write("app/public/index.html", `<link rel="stylesheet" href="/styles.css"><div id="app"></div><script type="module" src="/app.js"></script>`)
	write("app/public/extra.css", "a{}")
	write("app/words.js", "export const word = 'one';\n")
	write("app/app.js", "import { PuzzleApp } from '@magic-spells/puzzle';\nimport Home from './views/Home.pzl';\nexport default new PuzzleApp({ target: '#app', routes: [{ path: '/', view: Home }] });\n")
	write("app/views/Home.pzl", hotHome("<h1>one</h1>", "", ""))
	b, err := NewWatchBuilder(root, opts)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.Dispose)
	if res, err := b.Rebuild(nil); err != nil || !res.NeedsReload {
		t.Fatalf("first build: %+v, %v", res, err)
	}
	return b, write
}

func repoRuntimeRoot(t *testing.T) string {
	t.Helper()
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	return root
}

func hotHome(template, script, style string) string {
	return "<puzzle-view>" + template + "</puzzle-view>\n<script>\nimport { PuzzleView } from '@magic-spells/puzzle';\nimport { word } from '../words.js';\n" + script +
		"\nexport default class Home extends PuzzleView { created() { this.setState({ word }); } }\n</script>\n<style>" + style + "</style>\n"
}

func TestHotUpdateSendsOnlyWhatAPageCanTake(t *testing.T) {
	b, write := hotApp(t, WatchOptions{})
	land := func(changed string, wantReload bool) {
		t.Helper()
		res, err := b.Rebuild([]string{changed})
		if err != nil {
			t.Fatal(err)
		}
		if res.NeedsReload != wantReload {
			t.Fatalf("NeedsReload = %v, want %v", res.NeedsReload, wantReload)
		}
	}

	home := write("app/views/Home.pzl", hotHome("<h1>two</h1>", "", ""))
	modules, ok := b.HotUpdate([]string{home})
	if !ok || len(modules) != 1 || !strings.Contains(modules[0].Code, "two") {
		t.Fatalf("template edit: %v, %+v", ok, modules)
	}
	land(home, false)
	if js := readFile(t, filepath.Join(b.outdir, "app.js")); !strings.Contains(js, "two") {
		t.Fatal("the bundle behind the update does not hold the edit")
	}

	write("app/views/Home.pzl", hotHome("<h1>two</h1>", "", "h1{color:red}"))
	if modules, ok = b.HotUpdate([]string{home}); !ok || len(modules) != 0 {
		t.Fatalf("style edit: %v, %+v", ok, modules)
	}
	if !strings.Contains(b.CSS(), "color:red") {
		t.Fatal("the style edit is not ready before the bundle")
	}
	land(home, false)

	write("app/views/Home.pzl", hotHome("<h1>two</h1>", "const more = 1;", "h1{color:red}"))
	if _, ok = b.HotUpdate([]string{home}); ok {
		t.Fatal("a script edit must not be sent")
	}
	write("app/views/Home.pzl", hotHome("<h1>{ round(1.5) }</h1>", "", "h1{color:red}"))
	if _, ok = b.HotUpdate([]string{home}); ok {
		t.Fatal("a template that needs a function the page's bundle lacks must not be sent")
	}
	land(home, true)

	words := write("app/words.js", "export const word = 'two';\n")
	if _, ok = b.HotUpdate([]string{words}); ok {
		t.Fatal("a module edit must not be sent")
	}
	land(words, true)

	css := write("app/public/extra.css", "b{}")
	res, err := b.Rebuild([]string{css})
	if err != nil || res.NeedsReload || !slices.Equal(res.Stylesheets, []string{"/extra.css"}) {
		t.Fatalf("public stylesheet: %+v, %v", res, err)
	}
	other := write("app/public/robots.txt", "x")
	if res, err = b.Rebuild([]string{other}); err != nil || !res.NeedsReload {
		t.Fatalf("public file: %+v, %v", res, err)
	}
}

// The page keeps the sent template when the bundle behind it fails, so putting
// the old text back restores the last bundle but not the page.
func TestHotUpdateFollowedByAFailedBundleReloads(t *testing.T) {
	b, write := hotApp(t, WatchOptions{})
	old := hotHome("<h1>one</h1>", "", "")
	home := write("app/views/Home.pzl", hotHome("<h1>two</h1>", "", ""))
	if _, ok := b.HotUpdate([]string{home}); !ok {
		t.Fatal("not sent")
	}
	words := write("app/words.js", "export const word = ;\n")
	if _, err := b.Rebuild([]string{home}); err == nil {
		t.Fatal("want a failed bundle")
	}
	write("app/words.js", "export const word = 'one';\n")
	write("app/views/Home.pzl", old)
	if _, ok := b.HotUpdate([]string{home, words}); ok {
		t.Fatal("nothing may be sent while a rebuild is owed")
	}
	if res, err := b.Rebuild([]string{home, words}); err != nil || !res.NeedsReload {
		t.Fatalf("recovery: %+v, %v", res, err)
	}
}

// A file saved while the bundle behind a hot update runs is already in that
// bundle. Its own rebuild changes nothing, but the page never got it.
func TestFileSavedDuringAHotBundleStillReachesThePage(t *testing.T) {
	b, write := hotApp(t, WatchOptions{})
	home := write("app/views/Home.pzl", hotHome("<h1>two</h1>", "", ""))
	if _, ok := b.HotUpdate([]string{home}); !ok {
		t.Fatal("not sent")
	}
	// Same length, so the bundle's input sizes do not give it away.
	words := write("app/words.js", "export const word = 'six';\n")
	write("app/views/Home.pzl", hotHome("<h1>six</h1>", "", ""))
	if res, err := b.Rebuild([]string{home}); err != nil || res.NeedsReload {
		t.Fatalf("landing: %+v, %v", res, err)
	}
	if modules, ok := b.HotUpdate([]string{home}); !ok || len(modules) != 1 {
		t.Fatalf("the later template was not sent: %v, %+v", ok, modules)
	}
	if res, err := b.Rebuild([]string{home}); err != nil || res.NeedsReload {
		t.Fatalf("second landing: %+v, %v", res, err)
	}
	if res, err := b.Rebuild([]string{words}); err != nil || !res.NeedsReload {
		t.Fatalf("the later module: %+v, %v", res, err)
	}
}

// An open page imports the chunk names it was served with, so a chunk a hot
// update replaced stays until the page reloads.
func TestHotUpdateKeepsTheChunksAPageStillNames(t *testing.T) {
	b, write := hotApp(t, WatchOptions{Splitting: true})
	write("app/views/Lazy.pzl", hotHome("<h1>lazy one</h1>", "", ""))
	entry := write("app/app.js", "import { PuzzleApp, lazy } from '@magic-spells/puzzle';\nimport Home from './views/Home.pzl';\nexport default new PuzzleApp({ target: '#app', routes: [{ path: '/', view: Home }, { path: '/lazy', view: lazy(() => import('./views/Lazy.pzl')) }] });\n")
	if _, err := b.Rebuild([]string{entry}); err != nil {
		t.Fatal(err)
	}
	chunks := func() []string {
		files, _ := filepath.Glob(filepath.Join(b.outdir, "chunks", "Lazy-*.js"))
		return files
	}
	before := chunks()
	lazy := write("app/views/Lazy.pzl", hotHome("<h1>lazy two</h1>", "", ""))
	if _, ok := b.HotUpdate([]string{lazy}); !ok {
		t.Fatal("not sent")
	}
	if _, err := b.Rebuild([]string{lazy}); err != nil {
		t.Fatal(err)
	}
	if after := chunks(); len(after) != 2 || !slices.Contains(after, before[0]) {
		t.Fatalf("chunks = %v, want %v kept beside the new one", after, before)
	}
	write("app/words.js", "export const word = 'three';\n")
	if res, err := b.Rebuild([]string{filepath.Join(b.root, "app", "words.js")}); err != nil || !res.NeedsReload {
		t.Fatalf("%+v, %v", res, err)
	}
	if after := chunks(); len(after) != 1 {
		t.Fatalf("chunks = %v after a reload, want one", after)
	}
}

// Saving empties the file and then writes it. A build that starts in between
// must use the finished save: the empty file would reload the page.
func TestHotUpdateReadsPastAnUnfinishedSave(t *testing.T) {
	b, write := hotApp(t, WatchOptions{})
	finish := func(text string) (home string, done chan struct{}) {
		home = write("app/views/Home.pzl", "")
		done = make(chan struct{})
		go func() {
			defer close(done)
			time.Sleep(10 * time.Millisecond)
			_ = os.WriteFile(home, []byte(hotHome("<h1>"+text+"</h1>", "", "")), 0o644)
		}()
		return home, done
	}

	home, done := finish("two")
	modules, ok := b.HotUpdate([]string{home})
	<-done
	if !ok || len(modules) != 1 || !strings.Contains(modules[0].Code, "two") {
		t.Fatalf("HotUpdate = %+v, %v", modules, ok)
	}

	// The next save is underway when the bundle behind that update runs.
	home, done = finish("three")
	res, err := b.Rebuild([]string{home})
	<-done
	if err != nil || res.NeedsReload {
		t.Fatalf("Rebuild = %+v, %v", res, err)
	}
	if modules, ok = b.HotUpdate([]string{home}); !ok || len(modules) != 1 || !strings.Contains(modules[0].Code, "three") {
		t.Fatalf("second HotUpdate = %+v, %v", modules, ok)
	}
}
