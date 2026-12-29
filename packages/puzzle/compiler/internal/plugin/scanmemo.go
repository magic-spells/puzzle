package plugin

// scanmemo.go — the per-file memo that makes the usage scan incremental.
//
// ScanUsage is a serial walk that READS AND FULLY PARSES every .pzl in the
// project and in the installed packages that declare Puzzle (scanpkg.go)
// (SplitSections + ParseTemplate, plus ParseSkeleton when present) to
// answer the formatter union plus the D85 flip, D144 Portal, and D150 raw-block
// feature facts, and additionally READS (never parses) every .js/.ts-family
// module for the D163 lazy() bit. All are properties of the source
// tree, and a one-shot build runs the walk once — fine.
//
// A dev session runs it on EVERY rebuild, over a tree in which exactly one file
// changed. On the reference site that is 262 full template parses to discover
// that 261 of them still say what they said 400ms ago. The parse result per
// file is a pure function of its bytes, so the scanner keeps a memo keyed by
// path + mtime + size and re-parses only the files whose stamp moved.
//
// mtime+size rather than a content hash: the point is to avoid READING the
// file, and hashing requires reading it. The failure mode of a stamp collision
// (a same-size edit written back inside the filesystem's mtime resolution) is
// bounded and self-correcting in the direction that matters: a stale entry can
// only lose NEWLY-added usage for one rebuild, and the next
// edit to that file — or any edit that moves its size — restores it. The
// compile path is unaffected: it is keyed by content hash (cache.go), so the
// generated module is never stale.
//
// A scanner is safe for use from one goroutine at a time, which is what the
// build/dev callers do (the walk is serial; only the parses run in parallel).

import (
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"

	"github.com/magic-spells/puzzle/packages/puzzle-lang/parser"
)

// fileUsage is one file's contribution to the project-wide Usage.
type fileUsage struct {
	formatters       []string
	hasFlip          bool
	hasPortal        bool
	hasRawAt         bool
	hasLazy          bool
	hasSnippets      bool
	hasComponentSlot bool
	hasCondSlot      bool
	hasListenerOpts  bool
	hasRawHTML       bool
	hasRawSan        bool
	// name is the app-relative file name and tKeys the literal `t` keys it uses
	// (D175 diagnostics).
	name  string
	tKeys []string
	// rootHrefs are its literal root-relative links (D177 diagnostics), File set.
	rootHrefs []RootHref
}

// scanStamp identifies a file version cheaply enough to check without reading.
type scanStamp struct {
	modUnixNano int64
	size        int64
}

type scanEntry struct {
	stamp scanStamp
	usage fileUsage
}

// UsageScanner is a reusable, incremental ScanUsage. Construct one per
// long-lived builder; a one-shot build has nothing to reuse and calls ScanUsage
// instead.
type UsageScanner struct {
	entries map[string]scanEntry
	// pkgs memoizes installed-package classification by real directory
	// (scanpkg.go).
	pkgs map[string]pkgEntry
}

// NewUsageScanner returns an empty scanner. Its first Scan is a full walk.
func NewUsageScanner() *UsageScanner {
	return &UsageScanner{entries: map[string]scanEntry{}, pkgs: map[string]pkgEntry{}}
}

// Scan walks scanRoot, then the installed packages that declare Puzzle
// (scanpkg.go), and returns the build-wide Usage, re-reading only the files
// whose mtime or size changed since the previous Scan. It follows ScanUsage's
// contract exactly — same walk, same pruned directories, same fail-soft
// handling of unreadable or unparseable files — so the two are interchangeable
// and a builder can be tested against either.
func (s *UsageScanner) Scan(scanRoot string) (Usage, error) {
	allow, err := builtinAllowlist()
	if err != nil {
		return Usage{}, err
	}

	usage := Usage{Formatters: map[string]bool{}, PZLFiles: map[string]bool{}}
	// WalkDir does not follow a symlink at its root. Use the plugin's resolved
	// spelling so real/link aliases share memo keys and app-relative names.
	root := resolveSymlinks(filepath.Clean(scanRoot))
	// Files seen this pass, so entries for deleted files are dropped rather than
	// contributing their usage forever.
	seen := make(map[string]bool, len(s.entries))
	var files []scanFile

	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			if path != root && skipScanDir(root, path) {
				return fs.SkipDir
			}
			return nil
		}
		if IsScanInput(path) {
			visit(path, d, &files, seen, false)
		}
		return nil
	})
	if err != nil {
		return Usage{}, err
	}
	s.scanPackages(root, &files, seen)
	for path := range s.entries {
		if !seen[path] {
			delete(s.entries, path)
		}
	}
	s.parseChanged(root, allow, files)
	for _, f := range files {
		if filepath.Ext(f.path) == ".pzl" {
			usage.PZLFiles[f.path] = true
		}
		fu := s.entries[f.path].usage
		if f.pkg {
			fu.hasLazy = false
		}
		mergeFileUsage(&usage, fu)
	}
	return usage, nil
}

// scanFile is one scan input, in walk order so the merge is deterministic.
// pkg marks a file the package walk reached: its lazy() text match is dropped,
// because the lazy bit is an app route-table fact and a package template that
// merely mentions `lazy(` must not pull the resolver in.
type scanFile struct {
	path  string
	stamp scanStamp
	pkg   bool
}

// visit records one scan input. A path already visited this pass (a package
// inside the project tree that both walks reach) is counted once.
func visit(path string, d fs.DirEntry, files *[]scanFile, seen map[string]bool, pkg bool) {
	if seen[path] {
		return
	}
	seen[path] = true
	stamp := scanStamp{}
	if info, err := d.Info(); err == nil {
		stamp = scanStamp{modUnixNano: info.ModTime().UnixNano(), size: info.Size()}
	}
	*files = append(*files, scanFile{path: path, stamp: stamp, pkg: pkg})
}

// parseChanged re-parses every file whose stamp moved since the previous Scan
// (on the first Scan, every file) across a GOMAXPROCS-bounded worker pool. A
// cold scan of a large site is hundreds of parses, each a pure function of one
// file's bytes, so run serially it was most of a static dev session's setup.
func (s *UsageScanner) parseChanged(root string, allow map[string]bool, files []scanFile) {
	var todo []scanFile
	for _, f := range files {
		if prev, ok := s.entries[f.path]; !ok || prev.stamp != f.stamp || f.stamp == (scanStamp{}) {
			todo = append(todo, f)
		}
	}
	parsed := make([]fileUsage, len(todo))
	work := make(chan int)
	var wg sync.WaitGroup
	for range min(runtime.GOMAXPROCS(0), len(todo)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range work {
				parsed[i] = scanFileUsage(root, todo[i].path, allow)
			}
		}()
	}
	for i := range todo {
		work <- i
	}
	close(work)
	wg.Wait()
	for i, f := range todo {
		s.entries[f.path] = scanEntry{stamp: f.stamp, usage: parsed[i]}
	}
}

// mergeFileUsage folds one file's contribution into the project-wide result.
func mergeFileUsage(usage *Usage, fu fileUsage) {
	for _, name := range fu.formatters {
		usage.Formatters[name] = true
	}
	if fu.hasFlip {
		usage.HasFlip = true
	}
	if fu.hasPortal {
		usage.HasPortal = true
	}
	if fu.hasRawAt {
		usage.HasRawAt = true
	}
	if fu.hasLazy {
		usage.HasLazy = true
	}
	if fu.hasListenerOpts {
		usage.HasListenerOptions = true
	}
	if fu.hasSnippets {
		usage.HasSnippets = true
	}
	if fu.hasComponentSlot {
		usage.HasComponentSlot = true
	}
	if fu.hasCondSlot {
		usage.HasConditionalSlot = true
	}
	if fu.hasRawHTML {
		usage.HasRawHTML = true
	}
	if fu.hasRawSan {
		usage.HasRawSanitize = true
	}
	for _, key := range fu.tKeys {
		if usage.TKeys == nil {
			usage.TKeys = map[string][]string{}
		}
		usage.TKeys[key] = append(usage.TKeys[key], fu.name)
	}
	usage.RootHrefs = append(usage.RootHrefs, fu.rootHrefs...)
}

// scanFileUsage reads and parses one .pzl and returns its contribution. It is
// the body of the ScanUsage walk, extracted so the memo and the one-shot walk
// cannot drift: unreadable, empty, or unparseable files contribute nothing and
// never fail the scan (see ScanUsage for why over-inclusion is the safe
// direction and a scan failure is not).
func scanFileUsage(root, path string, allow map[string]bool) fileUsage {
	src, err := os.ReadFile(path)
	if err != nil {
		return fileUsage{}
	}
	return fileUsageFromSource(root, path, string(src), allow)
}

// fileUsageFromSource is scanFileUsage over bytes already in hand — the
// plugin's per-file check calls it with the source its OnLoad just read.
func fileUsageFromSource(root, path, raw string, allow map[string]bool) fileUsage {
	if strings.TrimSpace(raw) == "" {
		return fileUsage{}
	}

	// Script-level facts come from the RAW bytes and apply to both kinds of file:
	// a plain .js/.ts module, and a .pzl whose <script> section calls lazy(). This
	// runs before the template parse so a .pzl the parser rejects still
	// contributes its script usage — the fail-soft path must not lose a bit whose
	// false negative breaks the app.
	one := fileUsage{}
	scanScriptUsage(raw, &one)

	if filepath.Ext(path) != ".pzl" {
		return one
	}

	name := filepath.ToSlash(path)
	if rel, err := filepath.Rel(root, path); err == nil && !strings.HasPrefix(rel, "..") {
		name = filepath.ToSlash(rel)
	}

	sec, err := parser.SplitSections(raw, name)
	if err != nil {
		return one
	}
	tree, err := parser.ParseTemplate(sec, name)
	if err != nil {
		return one
	}

	tpl := Usage{Formatters: map[string]bool{}}
	collectUsage(tree, &tpl, allow)
	// Codegen also emits formatter calls inside renderSkeleton(), so a builtin
	// used ONLY in a skeleton must be seeded too.
	var skel parser.Node
	if sec.HasSkeleton {
		if s, serr := parser.ParseSkeleton(sec, name); serr == nil && s != nil {
			skel = s
			collectUsage(skel, &tpl, allow)
		}
	}

	one.hasFlip = tpl.HasFlip
	one.hasPortal = tpl.HasPortal
	one.hasRawAt = tpl.HasRawAt
	one.hasSnippets = tpl.HasSnippets
	one.hasComponentSlot = tpl.HasComponentSlot
	one.hasCondSlot = conditionalSlot(tree, false) || (skel != nil && conditionalSlot(skel, true))
	one.hasListenerOpts = tpl.HasListenerOptions
	one.hasRawHTML = tpl.HasRawHTML
	one.hasRawSan = tpl.HasRawSanitize
	for formatter := range tpl.Formatters {
		one.formatters = append(one.formatters, formatter)
	}
	if tpl.Formatters[TranslateFormatter] {
		keys := map[string]bool{}
		collectTKeys([]parser.Node{tree}, keys)
		if skel != nil {
			collectTKeys([]parser.Node{skel}, keys)
		}
		one.name = name
		for key := range keys {
			one.tKeys = append(one.tKeys, key)
		}
		sort.Strings(one.tKeys)
	}
	collectRootHrefs([]parser.Node{tree}, &one.rootHrefs)
	if skel != nil {
		collectRootHrefs([]parser.Node{skel}, &one.rootHrefs)
	}
	for i := range one.rootHrefs {
		one.rootHrefs[i].File = name
	}
	return one
}
