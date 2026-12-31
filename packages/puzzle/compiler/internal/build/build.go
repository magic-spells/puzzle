// Package build drives a full `puzzle build` (constellation/doc/DOC-COMPILER-DESIGN.md, "The lane"): one
// esbuild api.Build pass over the app entry (app/app.ts or app/app.js) with the .pzl plugin registered, then
// the collected global CSS and the static public/ assets are written next to
// the bundle. It replaces the Phase 1 prototype orchestrator (internal/compiler,
// deleted): no intermediate files, no runtime concatenation — the runtime is a
// package esbuild resolves and bundles.
package build

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/evanw/esbuild/pkg/api"
	"github.com/magic-spells/puzzle/compiler/internal/config"
	"github.com/magic-spells/puzzle/compiler/internal/fsutil"
	"github.com/magic-spells/puzzle/compiler/internal/locales"
	"github.com/magic-spells/puzzle/compiler/internal/styles"
)

// Options configure a build.
type Options struct {
	// Development disables minification (readable output for debugging and the
	// compiled-fixture test). Production (the default, Development=false) minifies.
	Development bool

	// Runner runs the Tailwind pipeline when puzzle.json declares it. Left
	// nil, the real npx-backed runner is used; tests inject a fake. It is only
	// consulted when a config actually enables Tailwind.
	Runner styles.Runner

	// Output is the prerender mode requested on the CLI: "" (no flag), "static"
	// (the true static-pages mode, `--static`), or "hybrid" (prerender + SPA
	// takeover, `--hybrid`). It is reconciled with puzzle.json `output` in
	// Build: a flag and a *different* config value is an error; either one alone
	// (or agreeing) selects the mode. Empty on both sides is the default SPA build.
	Output string

	// Fixtures wires the app's app/fixtures.js (or .ts) through the detachable
	// fixtures/mock runtime module (`--fixtures`, D98): the build bundles a
	// generated wrapper entry that installs the module before the app boots,
	// instead of bundling app/app.js directly. Off, nothing about the output
	// changes — the module is simply never imported, which is the whole
	// tree-shake. Unsupported alongside either prerender output mode.
	Fixtures bool

	// Metafile receives esbuild's JSON metafile when non-nil. It is primarily a
	// build-test seam for proving an input contributes zero production bytes;
	// production builds also use it internally to rewrite shell references and
	// preload statically imported chunks.
	Metafile *string

	// Config is an ALREADY-LOADED puzzle.json. Non-nil, Build uses it as-is
	// and never shells out to node; nil, Build loads it itself.
	//
	// This exists for `puzzle dev`, which loads the config once at startup and
	// deliberately refuses to reload it mid-session (a config edit only prints a
	// "restart to apply" advisory). Its static rebuild path calls Build on every
	// save, so without this the dev loop spawned a `node -e` subprocess per
	// keystroke-burst to re-read a file it had already decided to ignore. A
	// standalone `puzzle build` leaves this nil and is unaffected.
	Config *config.Config

	// Profile prints a per-phase timing table to stderr after the build
	// (`puzzle build --profile-build`). The PUZZLE_PROFILE_BUILD environment
	// variable turns it on too. Off, the profiler is a nil pointer and every
	// phase call is a nil check.
	Profile bool

	// Quiet suppresses the success report of the --static/--hybrid prerender
	// passes (`puzzle build -q`); warnings and errors still print.
	Quiet bool

	// Profiler folds phases into a caller-owned table instead of printing a
	// separate `puzzle build` report. The dev server uses this only for its
	// non-incremental fallback so startup/rebuild still emits exactly one table.
	Profiler *PhaseProfile
}

// Build compiles the app rooted at root (the directory containing the app/app.ts
// or app/app.js entry — see ResolveEntry)
// into root/dist. It returns a formatted error if esbuild reports any errors.
func Build(root string, opts Options) error {
	prof := opts.Profiler
	if prof == nil {
		prof = NewPhaseProfile(ProfileEnabled(opts.Profile), "puzzle build")
		defer prof.Report(os.Stderr)
	}

	absRoot, err := filepath.Abs(root)
	if err != nil {
		return fmt.Errorf("resolving app root: %w", err)
	}

	// Drop whatever a previous, interrupted build left behind before doing any
	// work. Leftover output trees are not merely untidy: Tailwind v4 walks the
	// project for sources, and a stale copy of dist/ under a name no gitignore
	// rule matches turned a 112ms source scan into 14s on the reference site.
	SweepWorkDirs(absRoot)

	entry, err := ResolveEntry(absRoot)
	if err != nil {
		return err
	}
	outdir := filepath.Join(absRoot, "dist")

	// Load puzzle.json ONCE for the whole build: it drives both the
	// console-stripping decision below and the Tailwind step, so loading it here
	// (rather than inside runTailwind) avoids a second node invocation per build.
	// No config file is not an error. A malformed one now fails the build up
	// front, BEFORE the stale-dist prune — previously runTailwind surfaced it
	// only after the last good dist/ had already been cleared.
	// A caller that has already loaded the config (opts.Config) hands it over
	// instead, which is what keeps `puzzle dev` from re-spawning node per rebuild.
	var cfg config.Config
	if opts.Config != nil {
		cfg = *opts.Config
	} else {
		endConfig := prof.Phase("config load")
		loaded, err := config.LoadConfig(absRoot)
		endConfig()
		if err != nil {
			return err
		}
		cfg = loaded
	}

	// The effective prerender mode reconciles the CLI flag with puzzle.json
	// `output`. Resolved HERE, before any work, so both a flag/config disagreement
	// and the --fixtures conflict below fail fast instead of after a full bundle
	// pass. The prerender switch near the end of the build reuses this value.
	mode, err := resolveOutputMode(opts.Output, cfg)
	if err != nil {
		return err
	}
	warnDeadSPARouteMeta(absRoot, mode, os.Stderr)
	warnUntranslatedRouteMeta(absRoot, cfg.I18n, os.Stderr)

	// --fixtures (D98): validate and generate the wrapper entry that installs the
	// fixtures module ahead of the app module. Checking mode (not opts.Output)
	// catches a prerender selected by the CONFIG file too.
	var fixtures fixturesWrapper
	if opts.Fixtures {
		var ferr error
		fixtures, ferr = prepareFixtures(absRoot, entry, mode)
		// The scratch dir is removed on failure as well as success, so a rejected
		// build leaves the app tree exactly as it found it.
		defer cleanupFixturesWorkDir(absRoot, fixtures.CreatedWorkDir)
		if ferr != nil {
			return ferr
		}
		entry = fixtures.Entry
	}

	// Code splitting for the SPA bundle is opt-in (build.splitting) and is forced
	// OFF in static mode: that pass's app.js is deleted before the swap
	// (prerender_pages.go), so its chunks would ship as orphans nothing imports.
	// Resolved here, before ValidatePublic, because it decides whether dist/chunks
	// is a reserved output name for this build.
	splitting := cfg.Splitting() && mode != "static"
	hash := !opts.Development && cfg.HashNames()
	hashEntry := hash && mode != "static"
	hashStyles := hash
	// Hashing on by default (build.hashNames unset) must never fail a build, or
	// ship a dangling link, that the app's public HTML cannot follow: when
	// public/index.html does not reference a file in a rewritable tag, or another
	// public page names it by its fixed name, that file keeps its fixed name with
	// one warning. An explicit hashNames: true is strict instead: rewriteShell
	// errors on a missing entry reference and rewrites the other pages.
	strictHash := hash && cfg.Build.HashNames != nil
	var stylesFallback string
	linkedCSS := func() bool { return shellHashSupport(absRoot).appCSS }
	if hash && !strictHash {
		plan := shellHashSupport(absRoot)
		linkedCSS = func() bool { return plan.appCSS }
		if hashEntry {
			reason := ""
			switch {
			case !plan.entry:
				reason = "public/index.html has no <script src> loading app.js"
			case len(plan.entryPages) > 0:
				reason = strings.Join(plan.entryPages, ", ") + " names app.js or app.css by its fixed name"
			}
			if reason != "" {
				hashEntry = false
				fmt.Fprint(os.Stderr, hashFallbackWarning("app.js", reason))
			}
		}
		switch {
		case !plan.styles:
			stylesFallback = "public/index.html has no <link> or <script> referencing styles.css"
		case len(plan.stylesPages) > 0:
			stylesFallback = strings.Join(plan.stylesPages, ", ") + " names styles.css by its fixed name"
		}
		if stylesFallback != "" {
			hashStyles = false
		}
	}
	preloadShell := !opts.Development && splitting

	// Translations (D175): read, validate, flatten, and fill every locale up
	// front, so a broken locale file fails the build before dist/ is touched and
	// every esbuild pass below serves the same manifest. nil without i18n.
	var localeRes *locales.Result
	if cfg.I18nEnabled() {
		endLocales := prof.Phase("locales")
		localeRes, err = loadLocales(absRoot, cfg)
		endLocales()
		if err != nil {
			return err
		}
	}

	// Reject a public/ tree that would clobber compiler output BEFORE touching
	// dist/ — a config error must never destroy the last good build.
	if err := ValidatePublic(absRoot, splitting, cfg.I18n); err != nil {
		return err
	}

	// Build into a temporary STAGING dir and swap it in for dist/ only after
	// esbuild, the styles pipeline, AND public copying all succeed. Previously
	// dist/ was wiped up front, so ANY .pzl compile error (or a Tailwind failure)
	// left the last good build as an EMPTY directory. Staging closes that hole: on
	// any failure below, dist/ is left exactly as it was.
	//
	// The staging dir lives in <root>/.puzzle/tmp — still under the app root, so
	// the final rename into <root>/dist is same-filesystem (atomic, no
	// cross-device copy), but inside the single self-ignoring scratch directory
	// rather than as a sibling of dist/ that no gitignore rule matches (see
	// workdir.go). Building from scratch each time also prunes stale output for
	// free — a since-removed public asset or a deleted view's chunk cannot
	// linger, since the swapped-in tree only ever contains what this build
	// produced.
	//
	// One-shot path only: the incremental dev/watch path (watch.go) deliberately
	// keeps dist warm and rebuilds in place — it is untouched here.
	workTmpDir, err := ensureWorkTmp(absRoot)
	if err != nil {
		return fmt.Errorf("creating the build scratch dir under %s: %w", absRoot, err)
	}
	staging, err := os.MkdirTemp(workTmpDir, stagingPrefix+"*")
	if err != nil {
		return fmt.Errorf("creating build staging dir under %s: %w", workTmpDir, err)
	}
	// MkdirTemp creates the dir 0700; dist/ is conventionally 0755 (it may be
	// served directly), so match that after the swap-in.
	_ = os.Chmod(staging, 0o755)
	// A long build writes into this tree's SUBDIRECTORIES, which never bumps its
	// root mtime — keep it warm so a sibling process's sweep cannot mistake it
	// for the residue of a killed build.
	defer keepWorkDirFresh(staging)()
	swapped := false
	defer func() {
		// Leave nothing behind on failure (and on the success path the rename has
		// already consumed staging, so RemoveAll is a harmless no-op).
		if !swapped {
			os.RemoveAll(staging)
		}
	}()

	// One usage scan for the WHOLE build. The scan is a serial walk that parses
	// every .pzl in the project, and a static build has three esbuild passes that
	// each used to redo it over identical bytes. passContext computes it once and
	// hands the same immutable result to every pass's plugin, so the profiler
	// reports a single "usage scan" row and the three passes cannot disagree.
	endScan := prof.Phase("usage scan")
	pc, scanErr := newPassContext(absRoot)
	endScan()
	if scanErr != nil {
		return scanErr
	}
	pc.env = cfg.Env
	pc.i18n = cfg.I18n
	pc.locales = localeRes
	pc.stripStamps = !opts.Development && mode == ""
	printI18nWarnings(os.Stderr, i18nWarnings(absRoot, cfg, pc.usage, localeRes))
	// The hashed locale files go into staging before any pass runs: the prerender
	// (both output modes) reads the default table from staging/locales/.
	if localeRes != nil {
		if err := localeRes.WriteTo(staging, false); err != nil {
			return err
		}
	}
	pl := pc.plugin(absRoot)

	// Takeover is a HYBRID-only capability for this bundle: only `output:
	// 'hybrid'` emits a `data-puzzle-ssg` container for the router to adopt. A
	// plain SPA build (and a --static build, whose app.js is not what boots a
	// static page — the per-page mountStatic bundles are) can never reach those
	// branches, so the define folds them — and ssg/preload.js — away.
	buildOpts := newBundleOptions(absRoot, entry, staging, pl, bundleFlags{
		Env:       cfg.Env,
		Dev:       opts.Development,
		Takeover:  mode == "hybrid",
		Splitting: splitting,
		HashEntry: hashEntry,
	})
	buildOpts.Metafile = true
	if opts.Fixtures {
		buildOpts.Plugins = append(buildOpts.Plugins, fixtures.Plugin())
	}
	// Salvaged from the prototype's BuildOptions block (compiler.go): the same
	// minify toggles, flipped to on-by-default (production) with --mode
	// development turning them off.
	if !opts.Development {
		buildOpts.MinifyWhitespace = true
		buildOpts.MinifyIdentifiers = true
		buildOpts.MinifySyntax = true
		// Linked source maps are an explicit production opt-in. Development
		// retains the shared options' existing linked-map behavior.
		if cfg.Build.SourceMap {
			buildOpts.Sourcemap = api.SourceMapLinked
		}
		// Strip console.* diagnostics from production bundles only (~570 B gzip),
		// unless puzzle.json opts out with build.dropConsole: false. The
		// framework's advisory warnings are dev-only anyway, but this also strips
		// the console.error a contained framework error falls back to when the app
		// has no onError hook. Dev builds keep every console.* call regardless.
		if cfg.DropConsole() {
			buildOpts.Drop = api.DropConsole
		}
	}

	// build.pageFiles merges the split files in a second pass, which reads the
	// first pass's output from memory.
	pageFiles := 0
	if splitting && !opts.Development {
		pageFiles = cfg.Build.PageFiles
	}
	if pageFiles > 0 {
		buildOpts.Write = false
		if cfg.Build.SourceMap {
			buildOpts.Sourcemap = api.SourceMapInline // the second pass links it
		}
	}

	// The browser graph and Tailwind source scan are independent: neither reads
	// the other's output, and both write only to private destinations (staging for
	// esbuild, a runner-owned temporary file for Tailwind). Run them together when
	// Tailwind is enabled, then join BOTH before inspecting either result so no
	// worker can outlive Build and race staging cleanup on an error path.
	endBundle := prof.Phase("browser bundle")
	browser := func() api.BuildResult {
		defer endBundle()
		return api.Build(buildOpts)
	}
	var tailwind func() (string, error)
	if cfg.TailwindEnabled() {
		endTailwind := prof.Phase("tailwind")
		tailwind = func() (string, error) {
			defer endTailwind()
			return runTailwind(absRoot, cfg, opts)
		}
	}
	result, tailwindCSS, tailwindErr := runBrowserAndTailwind(browser, tailwind)
	if opts.Metafile != nil {
		*opts.Metafile = result.Metafile
	}
	if len(result.Errors) > 0 {
		return formatBuildErrors("puzzle build failed", result.Errors)
	}
	// shellMetafile describes the files in dist/; opts.Metafile above keeps the
	// first pass's, which still names the app's own modules and packages.
	shellMetafile := result.Metafile
	if pageFiles > 0 {
		endPages := prof.Phase("page files")
		shellMetafile, err = groupPageFiles(result, buildOpts, pageFiles, cfg.Build.SourceMap)
		endPages()
		if err != nil {
			return err
		}
	}
	// Preserve the historical failure priority: if both concurrent lanes fail,
	// the browser compile error above wins; Tailwind is surfaced only after the
	// browser bundle is known good.
	if tailwindErr != nil {
		return tailwindErr
	}

	// Static pages link their own CSS, so only the other modes need the shell to.
	if mode != "static" {
		warnUnlinkedCSS(shellMetafile, staging, entry, linkedCSS)
	}

	// Styles → one global stylesheet (the shell follows its emitted name): the
	// Tailwind layer (when puzzle.json declares it) followed by the
	// collected <style> blocks. A declared-but-unrunnable Tailwind fails the
	// build — the pipeline is never silently skipped. Written into staging, not
	// dist/, so a Tailwind failure above never touches the last good build.
	endStyles := prof.Phase("styles compose")
	collected := pl.CSS()
	if !opts.Development {
		if collected, err = styles.Minify(collected); err != nil {
			endStyles()
			return err
		}
	}
	final := styles.Compose(tailwindCSS, collected)
	stylesheet := "styles.css"
	if hashStyles {
		stylesheet = "styles-" + fsutil.ContentHash([]byte(final)) + ".css"
	} else if stylesFallback != "" && final != "" {
		// An app with no CSS at all (an empty stylesheet nothing links) has
		// nothing to warn about.
		fmt.Fprint(os.Stderr, hashFallbackWarning("styles.css", stylesFallback))
	}
	writeErr := os.WriteFile(filepath.Join(staging, stylesheet), []byte(final), 0o644)
	endStyles()
	if writeErr != nil {
		return fmt.Errorf("writing styles.css: %w", writeErr)
	}

	// Static assets: index.html and anything else under the app's public/ dir,
	// copied into staging. Keep the copied set so prerender modes can distinguish
	// public-owned files from generated output before writing the final dist tree.
	endPublic := prof.Phase("public copy")
	publicFiles, err := copyPublic(absRoot, staging, copyIntoStaging)
	endPublic()
	if err != nil {
		return fmt.Errorf("copying public assets: %w", err)
	}

	if hash || preloadShell {
		if err := rewriteShell(staging, shellMetafile, stylesheet, entry, hashEntry, preloadShell, strictHash, publicFiles); err != nil {
			return err
		}
	}
	if mode != "static" {
		if err := stampBuild(staging); err != nil {
			return err
		}
	}

	// Prerender modes (D67 hybrid / D81 static): render each route inside staging,
	// AFTER the shell (public/index.html) has been copied in — the prerender
	// injects into it — and BEFORE the swap, so a prerender failure discards
	// staging and leaves the last good dist/ untouched (same guarantee as a
	// compile failure). mode was resolved up front, before any work.
	switch mode {
	case "hybrid":
		endHybrid := prof.Phase("prerender (hybrid)")
		hybridErr := prerenderHybrid(absRoot, entry, staging, cfg.Site, publicFiles, opts.Quiet, pc)
		endHybrid()
		if hybridErr != nil {
			return hybridErr
		}
	case "static":
		// The per-page pass decides its own source-map mode from cfg + dev
		// (staticPagesSourcemap), so there is no generate-then-delete pass here.
		if err := prerenderStaticPages(absRoot, entry, staging, result.Metafile, publicFiles, cfg, opts.Development, opts.Quiet, linkedCSS(), prof, pc); err != nil {
			return err
		}
	}

	// Everything succeeded — swap staging in for dist/. The previous dist is
	// renamed aside first; if installing staging fails, swapOutput restores it
	// instead of leaving the app buildless.
	endSwap := prof.Phase("staging swap")
	swapErr := swapOutput(staging, outdir, workTmpDir)
	endSwap()
	if swapErr != nil {
		return swapErr
	}
	swapped = true

	return nil
}

// resolveOutputMode reconciles the CLI --static/--hybrid flag (flag ∈ {"",
// "static", "hybrid"}) with puzzle.json `output`. A flag combined with a
// DIFFERENT config value is a hard error naming both; otherwise the non-empty
// side wins (they agree when both are set). Empty on both sides is the default
// SPA build.
func resolveOutputMode(flag string, cfg config.Config) (string, error) {
	cfgOut := cfg.Output
	if flag != "" && cfgOut != "" && flag != cfgOut {
		return "", fmt.Errorf(
			"puzzle build --%s conflicts with output: '%s' in %s — pass --%s, or change the config output key",
			flag, cfgOut, config.ConfigFileName, cfgOut,
		)
	}
	if flag != "" {
		return flag, nil
	}
	return cfgOut, nil
}

// swapOutput durably replaces outdir with staging. An existing output is moved
// into workTmpDir under a random name first, keeping the last good build
// recoverable until staging has landed. If that second rename fails, the old output is put
// back; after success the old sibling is removed.
func swapOutput(staging, outdir, workTmpDir string) error {
	return swapOutputWith(staging, outdir, workTmpDir, false)
}

// swapOutputWith is swapOutput with control over WHEN the superseded output tree
// is deleted. A one-shot build removes it inline (deferAsync=false): the process
// is about to exit, so a goroutine would simply be killed and the leftover would
// survive until some later build's sweep.
//
// A dev session passes deferAsync=true. The swap has already succeeded by that
// point — dist/ IS the new build — and removing the old tree is pure
// housekeeping the developer is waiting on for no reason: on a 150-page site
// that RemoveAll is ~50ms of every single save, comparable to the entire esbuild
// half of the rebuild. Backgrounding it hands the browser its reload sooner. A
// session killed before the goroutine finishes leaves one `dist-old-*` inside
// .puzzle/tmp, which is exactly what SweepWorkDirs exists to reap.
func swapOutputWith(staging, outdir, workTmpDir string, deferAsync bool) error {
	switch _, err := os.Lstat(outdir); {
	case os.IsNotExist(err):
		if err := os.Rename(staging, outdir); err != nil {
			return fmt.Errorf("finalizing dist %s: %w", outdir, err)
		}
		return nil
	case err != nil:
		return fmt.Errorf("checking dist %s: %w", outdir, err)
	}

	// The holding dir goes in the same scratch tree as staging, not beside dist/:
	// same filesystem (so renaming dist/ into it stays atomic), but a leftover
	// from a failed cleanup lands somewhere gitignored instead of as an
	// unignorable `dist.old-*` sibling.
	old, err := os.MkdirTemp(workTmpDir, oldDistPrefix+"*")
	if err != nil {
		return fmt.Errorf("reserving a path for the previous dist under %s: %w", workTmpDir, err)
	}
	if err := os.Remove(old); err != nil {
		return fmt.Errorf("preparing previous dist path %s: %w", old, err)
	}
	if err := os.Rename(outdir, old); err != nil {
		return fmt.Errorf("preserving previous dist %s: %w", outdir, err)
	}
	if err := os.Rename(staging, outdir); err != nil {
		if restoreErr := os.Rename(old, outdir); restoreErr != nil {
			return fmt.Errorf("finalizing dist %s: %v (restoring previous dist from %s also failed: %v)", outdir, err, old, restoreErr)
		}
		return fmt.Errorf("finalizing dist %s: %w", outdir, err)
	}
	// The swap has ALREADY succeeded: dist/ is the new build. Deleting the
	// previous tree is best-effort housekeeping — reporting its failure as a
	// build error would fail a build whose output is correct and complete (and
	// the user would still have the fresh dist/ on disk). Warn instead, naming
	// the leftover directory so it can be removed by hand.
	if deferAsync {
		go os.RemoveAll(old)
		return nil
	}
	if err := os.RemoveAll(old); err != nil {
		fmt.Fprintf(os.Stderr, "warning: could not remove the previous dist %s: %v (the new build is in place; delete it by hand)\n", old, err)
	}
	return nil
}

// runTailwind runs the Tailwind pipeline when cfg enables it and returns the
// generated CSS. Tailwind not declared returns "" with no error and never
// invokes the runner. cfg is loaded once by Build and threaded in, so node is
// not evaluated a second time per build.
func runTailwind(absRoot string, cfg config.Config, opts Options) (string, error) {
	if !cfg.TailwindEnabled() {
		return "", nil
	}
	runner := opts.Runner
	if runner == nil {
		runner = styles.NpxRunner{}
	}
	css, err := runner.Run(styles.RunOptions{
		AppRoot:    absRoot,
		Input:      styles.DefaultInput(absRoot),
		Production: !opts.Development,
	})
	if err != nil {
		return "", err
	}
	return css, nil
}

// runBrowserAndTailwind runs the two independent cold-build phases together
// and joins both before returning. A nil tailwind function is the disabled
// pipeline: the browser build stays synchronous, avoiding goroutine overhead
// for apps that do not use Tailwind.
//
// Error arbitration deliberately stays with Build. This helper returns both
// results only after both functions have completed, letting Build preserve its
// long-standing browser-before-Tailwind failure priority without leaving a
// worker behind on the losing error path.
func runBrowserAndTailwind(
	browser func() api.BuildResult,
	tailwind func() (string, error),
) (api.BuildResult, string, error) {
	if tailwind == nil {
		return browser(), "", nil
	}

	browserDone := make(chan api.BuildResult, 1)
	type tailwindResult struct {
		css string
		err error
	}
	tailwindDone := make(chan tailwindResult, 1)

	go func() {
		browserDone <- browser()
	}()
	go func() {
		css, err := tailwind()
		tailwindDone <- tailwindResult{css: css, err: err}
	}()

	result := <-browserDone
	tw := <-tailwindDone
	return result, tw.css, tw.err
}

// reservedOutputNames are the root-level filenames the compiler itself writes
// into dist/. A public/ asset with one of these names at the ROOT of the public
// tree would silently overwrite compiler output, so it is rejected up front (see
// ValidatePublic). Nested files with these names (public/vendor/app.js) are fine.
// Keys are lowercase — the ValidatePublic lookup folds case so an App.js /
// STYLES.CSS still collides on the case-insensitive filesystems macOS and
// Windows default to (where dist/ would be clobbered just the same).
var reservedOutputNames = map[string]bool{
	"app.js":     true,
	"app.js.map": true,
	"styles.css": true,
	BuildFile:    true,
}

// chunksDirName is the dist-relative directory the SPA pass emits lazy chunks
// into when build.splitting is on (options.go ChunkNames). It is reserved only
// while splitting is enabled — an app that never opts in keeps its
// public/chunks/ assets — which is why ValidatePublic takes the flag rather than
// listing the name in reservedOutputNames.
const chunksDirName = "chunks"

// PublicDir returns the app's static-assets source directory, or "" if none.
// The examples keep assets under app/public/; a flat public/ at the root is also
// honored (app/public/ wins when both exist). Exported so `puzzle dev` watches,
// and `puzzle add deploy` writes into, the same folder the copier reads.
func PublicDir(root string) string {
	src := filepath.Join(root, "app", "public")
	if dirExists(src) {
		return src
	}
	src = filepath.Join(root, "public")
	if dirExists(src) {
		return src
	}
	return ""
}

// ValidatePublic reports an error if the app's public/ tree contains a
// ROOT-LEVEL file whose name collides with a reserved compiler output
// (app.js, app.js.map, styles.css, puzzle-build.json). Such a file would be
// copied over the bundle, stylesheet or build file the build just produced. Nested occurrences are allowed. It
// is exported so `puzzle dev` (a separate package) can revalidate on every
// incremental rebuild. No public/ dir is not an error.
//
// splitting extends the check to the root-level chunks/ ENTRY (file or
// directory), which the SPA pass owns only while build.splitting is on — the
// same class of collision the static pass rejects for _puzzle
// (prerender_pages.go). Off, that name belongs to the app again.
//
// i18n (the config's block, nil without translations) does the same for the
// root-level locales/ entry, which the build owns while puzzle.json
// configures translations (D175). Under prefix routing (D177) it also reserves
// one root entry per non-default locale tag: that locale's pages are written to
// dist/<tag>/, so a public/<tag> folder or file would be merged into or
// clobbered by them.
func ValidatePublic(root string, splitting bool, i18n *config.I18n) error {
	src := PublicDir(root)
	if src == "" {
		return nil
	}
	entries, err := os.ReadDir(src)
	if err != nil {
		return fmt.Errorf("reading public assets: %w", err)
	}
	for _, e := range entries {
		name := e.Name()
		if splitting && strings.EqualFold(name, chunksDirName) {
			return fmt.Errorf(
				"public asset %s would overwrite compiler output dist/%s (a reserved output name while build.splitting is on); rename or remove it",
				filepath.Join(src, name), chunksDirName,
			)
		}
		if i18n != nil && strings.EqualFold(name, locales.OutDirName) {
			return fmt.Errorf(
				"public asset %s would overwrite compiler output dist/%s (a reserved output name while i18n is configured); rename or remove it",
				filepath.Join(src, name), locales.OutDirName,
			)
		}
		if i18n.PrefixRouting() {
			for _, tag := range i18n.Locales {
				if tag != i18n.DefaultLocale && strings.EqualFold(name, tag) {
					return fmt.Errorf(
						"public asset %s collides with the /%s/ locale prefix — with i18n.routing: 'prefix' the build writes that locale's pages to dist/%s/; rename or remove it",
						filepath.Join(src, name), tag, tag,
					)
				}
			}
		}
		if e.IsDir() {
			continue
		}
		if reservedOutputNames[strings.ToLower(name)] {
			return fmt.Errorf(
				"public asset %s would overwrite compiler output dist/%s (%s is a reserved output name); rename or remove it",
				filepath.Join(src, name), name, name,
			)
		}
	}
	return nil
}

// publicCopyMode selects how copyPublic writes each file. The two destinations
// have genuinely different requirements, and paying the strictest one everywhere
// made the dev loop re-read and re-write the entire public tree on every save.
type publicCopyMode int

const (
	// copyIntoStaging writes into the private, freshly created staging dir that
	// nothing can observe until the whole tree is atomically swapped into dist/.
	// There is no concurrent reader and no pre-existing file, so a plain write is
	// enough: the temp-file + chmod + rename of an atomic write buys nothing here.
	//
	// Hardlinking from public/ instead of copying is deliberately NOT done. The
	// prerender passes edit staging's copy of the shell (public/index.html) in
	// place, so a hardlinked staging file would write straight through into the
	// app's own source asset. Halving the copy cost is not worth a build that can
	// corrupt its inputs.
	copyIntoStaging publicCopyMode = iota

	// copyIntoLiveDist writes into the dist/ the dev server is serving RIGHT NOW,
	// so every write must be atomic — a client must never receive a half-written
	// file. It also skips any file whose destination already matches on size and
	// mtime, which on an incremental rebuild is normally the entire tree: nothing
	// under public/ changed, so nothing needs rewriting. Copies stamp the source
	// mtime onto the destination so that comparison stays meaningful.
	copyIntoLiveDist
)

// copyPublic copies the app's static assets into outdir and returns the set of
// dist-relative paths (slash-separated, files only) that belong to the public
// tree this pass — including files skipped as already-current, since the set
// describes ownership, not work done. The examples/todos keeps them under
// app/public/; a flat public/ at the root is also honored. The returned set lets
// the incremental dev path mirror deletions across rebuilds
// (WatchBuilder.Rebuild) and lets prerender builds reject route outputs that
// would overwrite a copied asset. Compiler outputs (app.js, app.js.map,
// styles.css) are never produced here, so they never appear in the set — a
// mirror built from it can never delete a build output.
func copyPublic(root, outdir string, mode publicCopyMode) (map[string]bool, error) {
	copied := make(map[string]bool)
	src := PublicDir(root)
	if src == "" {
		return copied, nil // nothing to copy is not an error
	}
	err := filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(outdir, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if mode == copyIntoLiveDist && publicFileCurrent(target, info) {
			copied[filepath.ToSlash(rel)] = true
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if mode == copyIntoLiveDist {
			if err := fsutil.WriteFileAtomic(target, data, 0o644); err != nil {
				return err
			}
			// Carry the source mtime across so the next rebuild's skip check has
			// something to compare against. Best-effort: a filesystem that refuses
			// only costs the next rebuild a redundant copy.
			_ = os.Chtimes(target, info.ModTime(), info.ModTime())
		} else if err := os.WriteFile(target, data, 0o644); err != nil {
			return err
		}
		copied[filepath.ToSlash(rel)] = true
		return nil
	})
	return copied, err
}

// publicFileCurrent reports whether target is already an up-to-date copy of a
// source file described by info — same size, same mtime. It is deliberately a
// cheap stat rather than a content hash: the copier stamps the source mtime onto
// every file it writes, so a match means "this build already produced this
// file", and any doubt (missing file, stat error, drifted timestamp) falls
// through to a plain re-copy.
func publicFileCurrent(target string, info fs.FileInfo) bool {
	dst, err := os.Stat(target)
	if err != nil || dst.IsDir() {
		return false
	}
	return dst.Size() == info.Size() && dst.ModTime().Equal(info.ModTime())
}

// FindRuntime walks up from start looking for the in-repo runtime: a directory
// holding client-runtime/index.js whose package.json is named
// "@magic-spells/puzzle". Returns the absolute path to index.js, or "" if none.
func FindRuntime(start string) string {
	dir, err := filepath.Abs(start)
	if err != nil {
		dir = start
	}
	for {
		idx := filepath.Join(dir, "client-runtime", "index.js")
		if fsutil.FileExists(idx) && PkgIsPuzzle(filepath.Join(dir, "package.json")) {
			return idx
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return ""
		}
		dir = parent
	}
}

// FindInstalledRuntime walks up from start for an installed Puzzle runtime and
// returns the absolute path to its client-runtime/index.js, or "" if absent.
func FindInstalledRuntime(start string) string {
	return fsutil.FindUp(start, filepath.Join("node_modules", "@magic-spells", "puzzle", "client-runtime", "index.js"))
}

// PkgIsPuzzle reports whether pkgPath is a package.json for
// "@magic-spells/puzzle".
func PkgIsPuzzle(pkgPath string) bool {
	data, err := os.ReadFile(pkgPath)
	if err != nil {
		return false
	}
	var pkg struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(data, &pkg); err != nil {
		return false
	}
	return pkg.Name == "@magic-spells/puzzle"
}

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}
