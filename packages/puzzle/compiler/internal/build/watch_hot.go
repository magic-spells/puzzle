package build

import (
	"encoding/json"
	"path/filepath"
	"strings"

	"github.com/evanw/esbuild/pkg/api"
	"github.com/magic-spells/puzzle/compiler/internal/codegen"
	"github.com/magic-spells/puzzle/compiler/internal/fsutil"
	"github.com/magic-spells/puzzle/compiler/internal/plugin"
)

// watch_hot.go: what a save can change without a page reload (D209). HotUpdate
// answers from the edited files alone, before the bundle is rebuilt, so its
// cost does not grow with the app. compareOutputs answers for every other save,
// from what the finished bundle changed.

// HotUpdate compiles the changed templates by themselves and reports whether
// the open page can take the whole batch without a reload. The caller sends the
// modules and the collected styles, then runs Rebuild with the same batch, so
// dist/ is current for the next page load.
//
// It answers false unless the batch holds at least one .pzl of the current
// graph and nothing else that a build reads, the last rebuild landed, and no
// feature define or library function changed. Rebuild then handles the batch
// alone, and reports any error in it.
func (b *WatchBuilder) HotUpdate(changed []string) ([]codegen.HotModule, bool) {
	if !b.landed || len(b.refused) > 0 || b.pendingBundleCommit || !b.haveBundleInputs {
		return nil, false
	}
	public := PublicDir(b.root)
	var templates []string
	for _, path := range changed {
		if pathTouchesDir(path, public) || pathTouchesDir(path, b.publicSource) {
			return nil, false
		}
		inGraph := pathsTouchInputs([]string{path}, b.bundleInputs)
		switch {
		case strings.HasSuffix(path, ".pzl") && inGraph && fsutil.FileExists(path):
			templates = append(templates, resolvePath(path))
		case inGraph, plugin.IsScanInput(path), b.i18n != nil && localesChanged(b.root, []string{path}):
			return nil, false
		}
	}
	if len(templates) == 0 {
		return nil, false
	}

	features, functions := b.pl.Features(), b.usage.Formatters
	if err := b.refreshUsage(); err != nil {
		return nil, false
	}
	if b.pl.Features() != features || !sameNames(functions, b.usage.Formatters) {
		return nil, false
	}

	var modules []codegen.HotModule
	for _, path := range templates {
		module, ok := b.pl.PrepareHot(path)
		if !ok {
			return nil, false
		}
		if module != nil {
			modules = append(modules, *module)
		}
	}
	b.pl.CommitHot(templates)
	b.commitCSS(false)
	b.hotSent, b.hotModulesSent = true, len(modules) > 0
	return modules, true
}

func sameNames(a, b map[string]bool) bool {
	for name, on := range a {
		if on && !b[name] {
			return false
		}
	}
	for name, on := range b {
		if on && !a[name] {
			return false
		}
	}
	return true
}

// compareOutputs records this pass's outputs and reports how they differ from
// the last one's: whether anything but a stylesheet changed, and which
// stylesheets did. The first pass always needs a reload.
func (b *WatchBuilder) compareOutputs(files []api.OutputFile) (needsReload bool, stylesheets []string) {
	next := make(map[string]string, len(files))
	needsReload = b.outputHashes == nil
	for _, file := range files {
		if strings.HasSuffix(file.Path, ".map") {
			continue
		}
		next[file.Path] = file.Hash
		if b.outputHashes[file.Path] == file.Hash {
			continue
		}
		rel, err := filepath.Rel(b.outdir, file.Path)
		if err == nil && strings.HasSuffix(rel, ".css") && b.outputHashes[file.Path] != "" {
			stylesheets = append(stylesheets, "/"+filepath.ToSlash(rel))
		} else {
			needsReload = true
		}
	}
	for path := range b.outputHashes {
		if _, still := next[path]; !still {
			needsReload = true
		}
	}
	b.outputHashes = next
	return needsReload, stylesheets
}

// changedStylesheets returns the URL paths of the public stylesheets in a batch.
// only is false when the batch touched any other public path, or removed one.
func changedStylesheets(changed []string, publicDir string) (sheets []string, only bool) {
	for _, path := range changed {
		if !pathTouchesDir(path, publicDir) {
			continue
		}
		rel, err := filepath.Rel(publicDir, path)
		if err != nil || !strings.HasSuffix(rel, ".css") || !fsutil.FileExists(path) {
			return nil, false
		}
		sheets = append(sheets, "/"+filepath.ToSlash(rel))
	}
	return sheets, len(sheets) > 0
}

// otherInputsChanged reports whether an input outside this batch has a different
// size than at the last pass, and records the new sizes.
func (b *WatchBuilder) otherInputsChanged(metafile string, changed []string) bool {
	next, moved := compareInputs(b.inputBytes, metafile, "", changed)
	if next != nil {
		b.inputBytes = next
	}
	return moved
}

// compareInputs reads the input sizes out of a metafile, whose keys are relative
// to base, and reports whether one outside the batch differs from before.
func compareInputs(before map[string]int, metafile, base string, changed []string) (sizes map[string]int, moved bool) {
	var mf struct {
		Inputs map[string]struct {
			Bytes int `json:"bytes"`
		} `json:"inputs"`
	}
	if json.Unmarshal([]byte(metafile), &mf) != nil {
		return nil, true
	}
	batch := make(map[string]bool, len(changed))
	for _, path := range changed {
		batch[resolvePath(path)] = true
	}
	sizes = make(map[string]int, len(mf.Inputs))
	for key, input := range mf.Inputs {
		if base != "" && !filepath.IsAbs(key) {
			key = filepath.Join(base, key)
		}
		path := resolvePath(key)
		sizes[path] = input.Bytes
		if before[path] != input.Bytes && !batch[path] {
			moved = true
		}
	}
	return sizes, moved
}
