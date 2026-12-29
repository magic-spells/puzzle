package build

// deferred_pages.go — the pages static dev has not rendered yet (D208).
//
// `puzzle dev` renders `/` and the 404 page before it reports ready and leaves
// every other page for later: one a browser asks for renders right then, and
// RenderRest renders whatever is left. Everything else about the build is
// complete by that point — every module compiled, every route enumerated, every
// page bundle emitted — so a late page is only the node render of its HTML, by
// the same route filter a partial rebuild uses (D155), moved into the served
// dist/ once it is whole.
//
// A rebuild and a late render never overlap. The render reads the warm
// prerender bundle the rebuild is about to overwrite, so a rebuild cancels the
// renders in flight and waits for them (pause), and requests that arrive during
// it wait for resume.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/magic-spells/puzzle/compiler/internal/locales"
	"github.com/magic-spells/puzzle/compiler/internal/ui"
)

// startupRoutes are the routes the first build renders: the home page, which is
// also what proves the app's setup (beforeMount, the store seed) runs, and the
// catch-all, which answers every unknown URL.
var startupRoutes = []string{"/", "*"}

// restKey is RenderRest's key in deferredPages.calls. No route is spelled this
// way: a route path is "*" or starts with "/".
const restKey = ""

// ErrPageStale answers a request for a page that was never rendered while the
// last rebuild is broken: there is no last-good copy to serve.
var ErrPageStale = errors.New("puzzle dev: this page has not been rendered yet, and the last build failed")

// pageSet is what one landed build left unrendered, with the inputs a late
// render needs that the next rebuild may replace.
type pageSet struct {
	// files maps each unrendered page's file (dist-relative, slash-separated) to
	// its route key, the unit the route filter names.
	files map[string]string
	// metafile is the per-page bundle's, which linkStaticPages reads.
	metafile string
	locales  *locales.Result
	// warnings are the ones the build already printed.
	warnings map[string]bool
}

type deferredPages struct {
	warm, workTmp, outdir string

	mu  sync.Mutex
	set pageSet
	// stale: the last rebuild failed, so the warm prerender bundle no longer
	// matches what dist/ serves and nothing may be rendered from it.
	stale bool
	// paused is non-nil while a rebuild runs, and closed when it ends.
	paused  chan struct{}
	ctx     context.Context
	cancel  context.CancelFunc
	calls   map[string]*pageCall
	running sync.WaitGroup
}

// pageCall is one render in flight, shared by everyone waiting for it. The
// fields are written before done closes.
type pageCall struct {
	done      chan struct{}
	count     int
	err       error
	cancelled bool
}

func newDeferredPages(warm, workTmp, outdir string) *deferredPages {
	d := &deferredPages{warm: warm, workTmp: workTmp, outdir: outdir, calls: map[string]*pageCall{}}
	d.ctx, d.cancel = context.WithCancel(context.Background())
	return d
}

// shellCopy is where a rebuild keeps the untouched app shell: dist/index.html
// is the rendered home page by the time a late render needs it.
func (d *deferredPages) shellCopy() string {
	return filepath.Join(d.warm, prerenderDir, "shell.html")
}

// pause cancels the renders in flight and returns once they have stopped. The
// set it returns is the caller's to read until resume.
func (d *deferredPages) pause() pageSet {
	d.mu.Lock()
	if d.paused == nil {
		d.paused = make(chan struct{})
	}
	d.cancel()
	set := d.set
	d.mu.Unlock()
	d.running.Wait()
	return set
}

// resume ends a pause. next is what the rebuild left unrendered; nil means the
// rebuild failed, which keeps the previous set but renders nothing from it.
func (d *deferredPages) resume(next *pageSet) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.stale = next == nil
	if next != nil {
		d.set = *next
	}
	d.ctx, d.cancel = context.WithCancel(context.Background())
	close(d.paused)
	d.paused = nil
}

// routeFor returns the route key of the unrendered page urlPath names, matching
// the file or the clean URL exactly as serve.Resolve does. Callers hold d.mu.
func (d *deferredPages) routeFor(urlPath string) (string, bool) {
	rel := strings.TrimPrefix(path.Clean("/"+urlPath), "/")
	if route, ok := d.set.files[rel]; ok {
		return route, true
	}
	route, ok := d.set.files[path.Join(rel, "index.html")]
	return route, ok
}

// start joins the render registered under key, or begins one. Callers hold d.mu
// and have checked that nothing is paused.
func (d *deferredPages) start(key string, routes []string) *pageCall {
	if call := d.calls[key]; call != nil {
		return call
	}
	call := &pageCall{done: make(chan struct{})}
	d.calls[key] = call
	d.running.Add(1)
	ctx, set := d.ctx, d.set
	go func() {
		defer d.running.Done()
		count, err := d.render(ctx, set, routes)
		d.mu.Lock()
		call.count, call.err, call.cancelled = count, err, ctx.Err() != nil
		delete(d.calls, key)
		d.mu.Unlock()
		close(call.done)
	}()
	return call
}

// render runs node over routes in a private directory and moves the finished
// pages into dist/. It returns how many it moved.
func (d *deferredPages) render(ctx context.Context, set pageSet, routes []string) (int, error) {
	// The staging prefix is what lets SweepWorkDirs collect the directory if this
	// process is killed.
	dir, err := os.MkdirTemp(d.workTmp, stagingPrefix+"*")
	if err != nil {
		return 0, fmt.Errorf("creating a render dir under %s: %w", d.workTmp, err)
	}
	defer os.RemoveAll(dir)
	// The render reads its translation tables from its output dir (D175).
	if set.locales != nil {
		if err := set.locales.WriteTo(dir, false); err != nil {
			return 0, err
		}
	}
	payload, err := runPrerender(ctx, filepath.Join(d.warm, prerenderDir, "prerender.mjs"), dir, d.shellCopy(), "--static", prerenderOnlyArgs(routes, false)...)
	if err != nil {
		return 0, err
	}
	var summary staticSummary
	if err := json.Unmarshal([]byte(payload), &summary); err != nil {
		return 0, fmt.Errorf("puzzle dev: prerender summary was not readable JSON: %w", err)
	}
	if err := linkStaticPages(dir, d.warm, set.metafile, summary.Written, false); err != nil {
		return 0, err
	}

	d.mu.Lock()
	defer d.mu.Unlock()
	if ctx.Err() != nil {
		return 0, ctx.Err() // a rebuild is waiting: its tree, not this one, is next
	}
	moved := 0
	for _, page := range summary.Written {
		if page.Reused {
			continue
		}
		rel, err := filepath.Rel(dir, page.File)
		if err != nil {
			return moved, err
		}
		// Not in the set: another render already delivered it.
		if _, waiting := d.set.files[filepath.ToSlash(rel)]; !waiting {
			continue
		}
		target := filepath.Join(d.outdir, rel)
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return moved, err
		}
		if err := os.Rename(page.File, target); err != nil {
			return moved, err
		}
		delete(d.set.files, filepath.ToSlash(rel))
		moved++
	}
	// A `staticPaths` list can shrink between two runs; a page it no longer names
	// is not waiting for anything.
	rendered := make(map[string]bool, len(routes))
	for _, route := range routes {
		rendered[route] = true
	}
	for file, route := range d.set.files {
		if rendered[route] {
			delete(d.set.files, file)
		}
	}
	for _, w := range summary.Warnings {
		if !d.set.warnings[w] {
			d.set.warnings[w] = true
			fmt.Fprintf(os.Stdout, "  %s %s\n", ui.New(os.Stdout).Yellow("!"), w)
		}
	}
	return moved, nil
}

// EnsurePage renders the page urlPath names if the last build left it for
// later, and returns once it is in dist/. A URL that names no such page returns
// nil at once. During a rebuild it waits for the new build.
func (b *StaticWatchBuilder) EnsurePage(ctx context.Context, urlPath string) error {
	d := b.deferred
	for {
		d.mu.Lock()
		route, ok := d.routeFor(urlPath)
		if !ok {
			d.mu.Unlock()
			return nil
		}
		wait := d.paused
		var call *pageCall
		if wait == nil {
			if d.stale {
				d.mu.Unlock()
				return ErrPageStale
			}
			call = d.start(route, []string{route})
			wait = call.done
		}
		d.mu.Unlock()

		select {
		case <-wait:
		case <-ctx.Done():
			return ctx.Err()
		}
		if call != nil && !call.cancelled {
			return call.err
		}
	}
}

// RenderRest renders every page the last build left for later and returns how
// many it added. A rebuild that starts meanwhile cancels it (0, nil); the caller
// runs it again after that rebuild.
func (b *StaticWatchBuilder) RenderRest() (int, error) {
	d := b.deferred
	d.mu.Lock()
	if d.paused != nil || d.stale || len(d.set.files) == 0 {
		d.mu.Unlock()
		return 0, nil
	}
	seen := map[string]bool{}
	var routes []string
	for _, route := range d.set.files {
		if !seen[route] {
			seen[route] = true
			routes = append(routes, route)
		}
	}
	sort.Strings(routes)
	call := d.start(restKey, routes)
	d.mu.Unlock()

	<-call.done
	if call.cancelled {
		return 0, nil
	}
	return call.count, call.err
}
