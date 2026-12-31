package plugin

// hot.go: the dev hot path of the .pzl transform (D209). One edited file is
// compiled ahead of the bundle, so its template and styles can reach the open
// page without waiting for esbuild; the bundle pass that follows picks the same
// result up instead of compiling the file again.

import (
	"bytes"

	"github.com/magic-spells/puzzle/compiler/internal/codegen"
)

// preparedFile is a transform PrepareHot ran, held for the bundle pass.
type preparedFile struct {
	src []byte
	res pzlResult
}

// SetHot compiles every .pzl with the hot-swap registration. Only the dev
// builders set it. Plugins that share a CompileCache must agree on it.
func (p *Plugin) SetHot(hot bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.hot = hot
}

// PrepareHot compiles one .pzl of the current graph and says whether an open
// page can take the edit without a reload. ok is false when the file does not compile, is not on the page, or
// changed anything other than its template and styles. The module is nil when
// only the styles changed. Nothing is recorded until CommitHot.
func (p *Plugin) PrepareHot(path string) (module *codegen.HotModule, ok bool) {
	path = p.graphPath(path)
	src, err := readSource(path)
	if err != nil {
		return nil, false
	}
	p.mu.Lock()
	cache := p.cache
	p.mu.Unlock()
	res := cache.load(p.appRoot, path, src, func() pzlResult { return p.transformPZL(path, src) })
	p.mu.Lock()
	page := p.hotPage[path]
	p.prepared[path] = preparedFile{src: src, res: res}
	p.mu.Unlock()

	next := res.hot
	if len(res.errs) > 0 || page == nil || next == nil || page.Hash != next.Hash {
		return nil, false
	}
	// Every open page registered at least what this version needed, so a patch
	// that needs no more can always be applied.
	have := make(map[string]bool, len(page.Needs))
	for _, name := range page.Needs {
		have[name] = true
	}
	for _, name := range next.Needs {
		if !have[name] {
			return nil, false
		}
	}
	if next.Code == page.Code {
		return nil, true
	}
	return next, true
}

// graphPath returns esbuild's spelling of a file, which keys everything this
// plugin holds. The two differ on Windows, where esbuild keeps a short (8.3)
// name or the letter case it was given.
func (p *Plugin) graphPath(path string) string {
	real := resolveSymlinks(path)
	p.mu.Lock()
	defer p.mu.Unlock()
	if spelled, ok := p.hotPaths[real]; ok {
		return spelled
	}
	return path
}

// CommitHot records prepared files as what open pages now run, and puts their
// styles in the collector.
func (p *Plugin) CommitHot(paths []string) {
	for _, path := range paths {
		path = p.graphPath(path)
		p.mu.Lock()
		file, ok := p.prepared[path]
		if ok {
			p.hotPage[path] = file.res.hot
		}
		p.mu.Unlock()
		if ok {
			p.applyResult(path, file.res)
		}
	}
}

// CommitPage records that open pages are about to load the bundle just built.
// Until then a file bundled behind a hot update may be newer than the page: it
// was saved while the bundle ran, and its own batch is still to come.
func (p *Plugin) CommitPage() {
	p.mu.Lock()
	defer p.mu.Unlock()
	for path, module := range p.hotCompiled {
		p.hotPage[path] = module
	}
	p.hotCompiled = map[string]*codegen.HotModule{}
}

// takePrepared returns the transform PrepareHot already ran for these bytes.
func (p *Plugin) takePrepared(path string, src []byte) (pzlResult, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	file, ok := p.prepared[path]
	delete(p.prepared, path)
	if !ok || !bytes.Equal(file.src, src) {
		return pzlResult{}, false
	}
	return file.res, true
}

// applyResult records one successful transform in the per-plugin state.
//
// Set-or-delete keeps the <style> collector correct across incremental rebuilds
// (the persistent dev api.Context reuses one Plugin — see build.WatchBuilder):
// a file edited to REMOVE its <style> must drop its old entry, not keep the
// stale block. onLoad re-runs for every changed file, so this fires whenever a
// .pzl's styles appear or disappear. Deleted files (whose onLoad never re-runs)
// are pruned separately in CSS().
func (p *Plugin) applyResult(path string, res pzlResult) {
	real := resolveSymlinks(path)
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.hot {
		p.hotPaths[real] = path
		p.hotCompiled[path] = res.hot
	}
	if res.hasStyles {
		if previous, ok := p.css[path]; !ok || previous != res.cssBody {
			p.css[path] = res.cssBody
			p.cssRevision++
		}
	} else if _, ok := p.css[path]; ok {
		delete(p.css, path)
		p.cssRevision++
	}
}
