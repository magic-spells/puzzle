package build

import (
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/evanw/esbuild/pkg/api"
)

// page_files.go: build.pageFiles. esbuild writes one file per dynamic import()
// and one per distinct set of files that share code, and it has no option to
// merge them. This is a second, in-memory pass over the first pass's chunks: it
// moves whole chunks and never looks inside the app's own source.
//
// The files it writes:
//
//	app        the entry's own code
//	chunk-*    startup code the entry shares with the pages; code that
//	           several of the files below share
//	pages-N    the lazy pages, merged into build.pageFiles files
//	small      every other import() too small to be worth its own request
//	import-N   every other import(), one file each

// smallImportBytes is the size of minified code, startup code aside, under which
// an import() that is not a page goes into the shared "small" file.
const smallImportBytes = 50_000

// A lazyGroup is one output file: the lazy chunks it merges, and every chunk
// they load that the app has not already loaded at startup.
type lazyGroup struct {
	name    string
	members []string
	chunks  map[string]bool
}

type chunkGraph struct {
	outputs map[string]bundleOutput
	size    map[string]int
	entry   string
	startup map[string]bool // the entry and its static imports
}

func (g *chunkGraph) group(name string, members ...string) lazyGroup {
	chunks := map[string]bool{}
	for _, member := range members {
		for _, chunk := range append(staticImportClosure(g.outputs, member), member) {
			if !g.startup[chunk] {
				chunks[chunk] = true
			}
		}
	}
	return lazyGroup{name, members, chunks}
}

func (g *chunkGraph) bytes(group lazyGroup) int {
	total := 0
	for chunk := range group.chunks {
		total += g.size[chunk]
	}
	return total
}

// lazyTargets returns the chunks reached by import(), pages first. A page is a
// .pzl file imported from a script: the route table, where lazy() is written. A
// .pzl file imported from another .pzl file is a component that loads itself late.
func (g *chunkGraph) lazyTargets(metafile string) (pages, others []string, err error) {
	var mf struct {
		Inputs map[string]struct {
			Imports []bundleImport `json:"imports"`
		} `json:"inputs"`
	}
	if err := json.Unmarshal([]byte(metafile), &mf); err != nil {
		return nil, nil, fmt.Errorf("reading bundle metafile: %w", err)
	}
	fromScript := map[string]bool{}
	for importer, input := range mf.Inputs {
		for _, imp := range input.Imports {
			if imp.Kind == "dynamic-import" && path.Ext(importer) != ".pzl" && path.Ext(imp.Path) == ".pzl" {
				fromScript[imp.Path] = true
			}
		}
	}
	seen := map[string]bool{}
	for _, output := range g.outputs {
		for _, imp := range output.Imports {
			if imp.Kind != "dynamic-import" || imp.External || seen[imp.Path] || g.startup[imp.Path] {
				continue
			}
			seen[imp.Path] = true
			if fromScript[g.outputs[imp.Path].EntryPoint] {
				pages = append(pages, imp.Path)
			} else {
				others = append(others, imp.Path)
			}
		}
	}
	sort.Strings(pages)
	sort.Strings(others)
	return pages, others, nil
}

// mergePages joins the two groups that make the smallest file until count are
// left, which keeps the files close to one size and puts pages that share code
// together.
func (g *chunkGraph) mergePages(pages []string, count int) []lazyGroup {
	groups := make([]lazyGroup, len(pages))
	for i, page := range pages {
		groups[i] = g.group("", page)
	}
	for len(groups) > count {
		var best lazyGroup
		from, into, size := 0, 0, -1
		for i := range groups {
			for j := i + 1; j < len(groups); j++ {
				members := append(append([]string{}, groups[i].members...), groups[j].members...)
				merged := g.group("", members...)
				if n := g.bytes(merged); size < 0 || n < size {
					best, into, from, size = merged, i, j, n
				}
			}
		}
		groups[into] = best
		groups = append(groups[:from], groups[from+1:]...)
	}
	for i := range groups {
		groups[i].name = fmt.Sprintf("pages-%d", i+1)
	}
	return groups
}

func (g *chunkGraph) groups(pages, others []string, pageFiles int) []lazyGroup {
	groups := g.mergePages(pages, pageFiles)
	var small []string
	large := 0
	for _, target := range others {
		group := g.group("", target)
		if g.bytes(group) < smallImportBytes {
			small = append(small, target)
			continue
		}
		large++
		group.name = fmt.Sprintf("import-%d", large)
		groups = append(groups, group)
	}
	if len(small) > 0 {
		groups = append(groups, g.group("small", small...))
	}
	return groups
}

// groupPageFiles merges the first pass's output files into pageFiles page files
// and writes the result to outdir. first must be a Write: false build. It
// returns a metafile for the written files, with the entry's own entryPoint and
// cssBundle, for the shell rewrite.
func groupPageFiles(first api.BuildResult, opts api.BuildOptions, pageFiles int, linkedMaps bool) (string, error) {
	outdir, err := filepath.Abs(opts.Outdir)
	if err != nil {
		return "", err
	}
	outputs, err := bundleOutputs(first.Metafile, "", outdir)
	if err != nil {
		return "", err
	}
	_, entry := shellRenames(outputs, "", opts.EntryPoints[0])
	g := &chunkGraph{outputs: outputs, size: map[string]int{}, entry: entry, startup: map[string]bool{entry: true}}
	startup := staticImportClosure(outputs, entry)
	for _, chunk := range startup {
		g.startup[chunk] = true
	}

	source := map[string]string{}
	root := resolvePath(outdir)
	for _, file := range first.OutputFiles {
		rel, err := filepath.Rel(root, resolvePath(file.Path))
		if err != nil {
			return "", err
		}
		rel = filepath.ToSlash(rel)
		if path.Ext(rel) == ".js" {
			source[rel] = string(file.Contents)
			g.size[rel] = len(file.Contents)
			continue
		}
		if err := writeOutput(file.Path, file.Contents); err != nil {
			return "", err
		}
	}

	pages, others, err := g.lazyTargets(first.Metafile)
	if err != nil {
		return "", err
	}
	groups := g.groups(pages, others, pageFiles)

	// Every group imports all the startup chunks, and every chunk two groups need.
	// esbuild splits by the set of files that reach a module, so each of the two
	// becomes one file instead of one per combination. The entry itself is left
	// out: a page file that waited for it could never load while a top-level
	// await in app.js waits for the first page.
	users := map[string]int{}
	for _, group := range groups {
		for chunk := range group.chunks {
			users[chunk]++
		}
	}
	common := append([]string{}, startup...)
	for chunk, n := range users {
		if n > 1 {
			common = append(common, chunk)
		}
	}
	sort.Strings(common[len(startup):])

	virtual := map[string]string{}
	replacement := map[string]string{} // lazy chunk → the import() that now loads it
	for _, group := range groups {
		var code strings.Builder
		for _, chunk := range common {
			fmt.Fprintf(&code, "import %q;\n", "/"+chunk)
		}
		taken := map[string]bool{}
		for _, member := range group.members {
			name := exportName(member, taken)
			fmt.Fprintf(&code, "export * as %s from %q;\n", name, "/"+member)
			replacement[member] = fmt.Sprintf("import(%q).then(e=>e.%s)", "group:"+group.name, name)
		}
		virtual[group.name] = code.String()
	}
	for name, output := range outputs {
		done := map[string]bool{} // the metafile lists a target once per import()
		for _, imp := range output.Imports {
			if imp.Kind != "dynamic-import" || imp.External || replacement[imp.Path] == "" || done[imp.Path] {
				continue
			}
			done[imp.Path] = true
			rel, err := filepath.Rel(path.Dir(name), imp.Path)
			if err != nil {
				return "", err
			}
			// esbuild prints every import() of a chunk in this one form, and the
			// name's content hash keeps it from matching anything else.
			specifier := filepath.ToSlash(rel)
			if !strings.HasPrefix(specifier, "../") {
				specifier = "./" + specifier
			}
			old := fmt.Sprintf("import(%q)", specifier)
			if !strings.Contains(source[name], old) {
				return "", fmt.Errorf("build.pageFiles: %s does not contain %s", name, old)
			}
			source[name] = strings.ReplaceAll(source[name], old, replacement[imp.Path])
		}
	}

	second := opts
	second.EntryPoints = nil
	second.EntryPointsAdvanced = []api.EntryPoint{{InputPath: "/" + entry, OutputPath: "app"}}
	second.Plugins = []api.Plugin{chunkPlugin(source, virtual)}
	second.Define, second.Inject, second.Alias = nil, nil, nil
	second.Write = false
	second.Sourcemap = api.SourceMapNone
	if linkedMaps {
		second.Sourcemap = api.SourceMapLinked
	}
	result := api.Build(second)
	if len(result.Errors) > 0 {
		return "", formatBuildErrors("puzzle build: build.pageFiles failed", result.Errors)
	}
	for _, file := range result.OutputFiles {
		if err := writeOutput(file.Path, file.Contents); err != nil {
			return "", err
		}
	}
	return pageFilesMetafile(result.Metafile, outdir, outputs[entry])
}

var notIdentRE = regexp.MustCompile(`[^A-Za-z0-9_$]+`)

// exportName names a lazy chunk inside its group after the source file it came
// from (chunks/Theme-XXXXXXXX.js is Theme), so the built import() still says
// which page it loads. taken holds the names already used in the group.
func exportName(chunk string, taken map[string]bool) string {
	base := strings.TrimSuffix(path.Base(chunk), ".js")
	if i := strings.LastIndexByte(base, '-'); i > 0 {
		base = base[:i] // the content hash
	}
	base = "_" + notIdentRE.ReplaceAllString(base, "_")
	if c := base[1]; c < '0' || c > '9' {
		base = base[1:]
	}
	name := base
	for n := 2; taken[name]; n++ {
		name = fmt.Sprintf("%s_%d", base, n)
	}
	taken[name] = true
	return name
}

func writeOutput(name string, contents []byte) error {
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		return err
	}
	return os.WriteFile(name, contents, 0o644)
}

// pageFilesMetafile gives the second pass's entry the first pass's identity.
func pageFilesMetafile(metafile, outdir string, entry bundleOutput) (string, error) {
	outputs, err := bundleOutputs(metafile, "", outdir)
	if err != nil {
		return "", err
	}
	absolute := make(map[string]bundleOutput, len(outputs))
	for name, output := range outputs {
		if output.EntryPoint != "" && !strings.HasPrefix(name, chunksDirName+"/") {
			output.EntryPoint = entry.EntryPoint
			if entry.CSSBundle != "" {
				output.CSSBundle = filepath.Join(outdir, entry.CSSBundle)
			}
		}
		for i := range output.Imports {
			if !output.Imports[i].External {
				output.Imports[i].Path = filepath.Join(outdir, output.Imports[i].Path)
			}
		}
		absolute[filepath.Join(outdir, name)] = output
	}
	out, err := json.Marshal(map[string]any{"outputs": absolute})
	return string(out), err
}

// chunkPlugin serves the first pass's chunks and the generated group modules
// from memory. Chunk paths are outdir-relative with a leading slash.
func chunkPlugin(source, virtual map[string]string) api.Plugin {
	return api.Plugin{Name: "puzzle-page-files", Setup: func(b api.PluginBuild) {
		b.OnResolve(api.OnResolveOptions{Filter: ".*"}, func(args api.OnResolveArgs) (api.OnResolveResult, error) {
			if name, ok := strings.CutPrefix(args.Path, "group:"); ok {
				return api.OnResolveResult{Path: name, Namespace: "group"}, nil
			}
			name := strings.TrimPrefix(args.Path, "/")
			if args.Namespace == "chunk" && name == args.Path {
				name = path.Join(path.Dir(args.Importer), args.Path)
			}
			if _, ok := source[name]; !ok {
				return api.OnResolveResult{Path: args.Path, External: true}, nil
			}
			return api.OnResolveResult{Path: name, Namespace: "chunk"}, nil
		})
		load := func(files map[string]string) func(api.OnLoadArgs) (api.OnLoadResult, error) {
			return func(args api.OnLoadArgs) (api.OnLoadResult, error) {
				code := files[args.Path]
				return api.OnLoadResult{Contents: &code, Loader: api.LoaderJS}, nil
			}
		}
		b.OnLoad(api.OnLoadOptions{Filter: ".*", Namespace: "chunk"}, load(source))
		b.OnLoad(api.OnLoadOptions{Filter: ".*", Namespace: "group"}, load(virtual))
	}}
}
