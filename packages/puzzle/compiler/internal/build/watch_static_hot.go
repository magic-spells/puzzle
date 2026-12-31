package build

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/magic-spells/puzzle/compiler/internal/codegen"
	"github.com/magic-spells/puzzle/compiler/internal/fsutil"
	"github.com/magic-spells/puzzle/compiler/internal/plugin"
)

// watch_static_hot.go: template swaps for `output: 'static'` (D209). A static page
// mounts the same compiled views an SPA does, so an edited template is compiled
// alone and sent to the open pages first. The rebuild that follows writes the
// pages for the next load.

type staticHot struct {
	enabled bool
	// sent is set by HotUpdate for the Rebuild that follows it. modules: it had
	// templates, not styles alone.
	sent    bool
	modules bool
	// metafile is the page pass's of the rebuild in flight; inputBytes is every
	// input's size in the last one that landed.
	metafile   string
	inputBytes map[string]int

	// What the open pages have to do for the last landed rebuild.
	reload      bool
	stylesheets []string
}

// setHot turns the registration on once pl's bundle options exist, which is when
// it knows its runtime: an older one, named by PUZZLE_RUNTIME, has no hot.js. All
// three passes get it because they share compiled modules.
func (b *StaticWatchBuilder) setHot(pl *plugin.Plugin) {
	pl.SetHot(b.hot.enabled && fsutil.FileExists(filepath.Join(pl.RuntimeDir(), "hot.js")))
}

// HotUpdate is WatchBuilder.HotUpdate for static output: the same promise, over
// the page bundles. It answers false for a batch that holds any other file too,
// because a static page is built from files the bundles do not name, such as
// content read in beforeMount.
func (b *StaticWatchBuilder) HotUpdate(changed []string) ([]codegen.HotModule, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	// A path still pending is one a failed rebuild has not delivered.
	if !b.hot.enabled || b.pagesPl == nil || b.graph == nil || !b.haveCommittedCSS || len(b.pending) > 0 {
		return nil, false
	}
	var templates []string
	for _, path := range changed {
		if !fsutil.FileExists(path) {
			// Content a page was built from may be gone, unless it was the file an
			// editor writes before renaming it over the real one.
			if !isSaveScratch(path, changed) {
				return nil, false
			}
			continue
		}
		if !strings.HasSuffix(path, ".pzl") || b.graph.byModule[resolvePath(path)] == nil {
			return nil, false
		}
		templates = append(templates, resolvePath(path))
	}
	if len(templates) == 0 {
		return nil, false
	}

	usage, err := scanUsageWith(b.root, b.scanner)
	if err != nil || usage.Features() != b.defined || !sameNames(b.usage.Formatters, usage.Formatters) {
		return nil, false
	}

	b.cache.Evict(changed)
	var modules []codegen.HotModule
	for _, path := range templates {
		module, ok := b.pagesPl.PrepareHot(path)
		if !ok {
			return nil, false
		}
		if module != nil {
			modules = append(modules, *module)
		}
	}
	b.pagesPl.CommitHot(templates)
	b.hot.sent, b.hot.modules = true, len(modules) > 0
	return modules, true
}

// isSaveScratch reports whether a file that is gone is named after another file in
// the batch, such as .Home.pzl.tmp1234 beside Home.pzl.
func isSaveScratch(gone string, changed []string) bool {
	for _, path := range changed {
		if path != gone && filepath.Dir(path) == filepath.Dir(gone) &&
			strings.Contains(filepath.Base(gone), filepath.Base(path)) && fsutil.FileExists(path) {
			return true
		}
	}
	return false
}

// Landed says what the open pages have to do for the last successful Rebuild:
// reload, or load these stylesheets again, or nothing.
func (b *StaticWatchBuilder) Landed() (reload bool, stylesheets []string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.hot.reload, b.hot.stylesheets
}

// commitHot works that out once a rebuild is in dist/.
func (b *StaticWatchBuilder) commitHot(changed []string, cssChanged bool) {
	// A module outside the watched folders can change under a hot update.
	sizes, moved := compareInputs(b.hot.inputBytes, b.hot.metafile, b.warm, changed)
	b.hot.inputBytes = sizes
	b.hot.stylesheets = nil
	b.hot.reload = !b.hot.sent || moved || !b.hot.modules && !cssChanged
	switch {
	case b.hot.reload:
		if b.pagesPl != nil {
			b.pagesPl.CommitPage()
		}
	case cssChanged:
		b.hot.stylesheets = []string{"/styles.css"}
	}
}

// keepPageFiles carries the served page bundles over into staging. A page that
// took a hot update still runs the files it loaded, and may ask for one of their
// lazy chunks. The next reload's rebuild leaves them behind.
func (b *StaticWatchBuilder) keepPageFiles(staging string) error {
	from := filepath.Join(b.outdir, staticPagesDir)
	return filepath.WalkDir(from, func(path string, entry fs.DirEntry, err error) error {
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil || entry.IsDir() {
			return err
		}
		rel, err := filepath.Rel(b.outdir, path)
		if err != nil {
			return err
		}
		target := filepath.Join(staging, rel)
		if fsutil.FileExists(target) {
			return nil
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if os.Link(path, target) == nil {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		return os.WriteFile(target, data, 0o644)
	})
}
