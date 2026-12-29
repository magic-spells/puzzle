package build

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/evanw/esbuild/pkg/api"
	"github.com/magic-spells/puzzle/compiler/internal/config"
	"github.com/magic-spells/puzzle/compiler/internal/fsutil"
	"github.com/magic-spells/puzzle/compiler/internal/locales"
	"github.com/magic-spells/puzzle/compiler/internal/plugin"
)

// WatchBuilder is the incremental esbuild driver for `puzzle dev` (D27). It
// holds a persistent api.Context so each Rebuild reuses esbuild's parse/resolve
// caches — only changed inputs are re-read — instead of the cold full pass that
// build.Build does for production. It owns ONLY the JS bundle and the static
// public/ copy; the dev loop composes dist/styles.css itself (Tailwind comes
// from the warm --watch child, not a one-shot per rebuild).
//
// The single Plugin instance lives for the context's lifetime, so its <style>
// collector is shared across rebuilds. That live collector is candidate state;
// CSS() exposes only the snapshot promoted after a complete successful rebuild,
// with set-or-delete and graph pruning keeping each candidate honest.
type WatchBuilder struct {
	root   string
	outdir string
	entry  string // the app entry, or the generated --fixtures wrapper (D98)
	// appEntry is the app entry ResolveEntry chose at construction (app/app.ts
	// or app/app.js). The esbuild context is frozen over it, so every rebuild
	// re-resolves and refuses to go on once the answer changes.
	appEntry string
	// refused holds the changed paths of rebuilds that failed, replayed into
	// the next rebuild: a batch is consumed only once its effects land in dist.
	refused []string
	pl      *plugin.Plugin
	ctx     api.BuildContext

	// fixtures is the generated --fixtures wrapper, zero when the flag is off. Its
	// resolver plugin has to be re-registered every time a fresh esbuild context is
	// built (see refreshUsage).
	fixtures    fixturesWrapper
	useFixtures bool

	// prevPublic is the set of dist-relative paths copyPublic wrote on the
	// PREVIOUS Rebuild. Diffing it against the current pass lets the dev loop
	// mirror deletions: a public asset removed mid-session must not linger in
	// dist for the rest of the run (the one-shot build prunes via a full wipe;
	// the incremental path keeps dist warm, so it prunes explicitly). nil before
	// the first Rebuild — nothing is ever pruned on the first pass.
	prevPublic map[string]bool
	// publicSource is the source directory used by the last successful public
	// sync ("" when the project had no public tree). Keeping it separately from
	// PublicDir(root)'s current answer is what lets a delete/rename of app/public
	// switch cleanly to the root fallback, and what makes a public tree that
	// APPEARS mid-session sync on the next rebuild: the two disagree, and no
	// changed path need touch either directory.
	publicSource string
	// landed becomes true only after a whole Rebuild succeeds. Until then every
	// attempt retains initial-build behavior, including a full public sync.
	landed bool
	warned bool
	// A confirmed CSS link stays valid until the public tree changes.
	cssLinked bool
	// bundleInputs is the last successful esbuild graph. A public asset normally
	// needs only mirroring, but public/ is still ordinary source on disk and an
	// app may import from it. Only skip esbuild when none of the changed public
	// paths participated in that graph.
	bundleInputs     map[string]bool
	haveBundleInputs bool
	// pendingBundleCommit keeps the public-only shortcut closed when esbuild
	// succeeded but a later public sync failed. The candidate CSS from that pass
	// still needs a complete retry before it can become committed.
	pendingBundleCommit bool

	// splitting is WatchOptions.Splitting, held because it decides both how the
	// esbuild context is configured and whether rebuild writes and prunes the
	// outputs itself.
	splitting bool
	env       map[string]json.RawMessage
	// prevOutputs is the set of dist-relative paths THIS builder wrote on the
	// previous rebuild (splitting only). A one-shot build prunes for free — it
	// stages a fresh tree and swaps it in — but dev keeps dist warm, so every
	// content edit to a lazily imported module re-hashes its chunk and would
	// leave the old file behind forever. Diffing the output set is the dev
	// equivalent of that wipe, and it is deliberately narrow: only paths esbuild
	// reported are candidates, so public-mirrored assets stay prevPublic's job.
	// nil before the first rebuild — nothing is ever pruned on the first pass.
	prevOutputs map[string]bool

	// outputHashes maps each bundle output (source maps aside) of the last
	// successful pass to its content hash, so a rebuild that changed no script
	// does not reload the page (D209).
	outputHashes map[string]string
	// heldOutputs are chunks a rebuild replaced without a page reload: an open
	// page still names them, so they are pruned once one reloads (splitting only).
	heldOutputs map[string]bool
	// hotSent is set by HotUpdate for the Rebuild that follows it. pendingReload
	// records that the page has to reload once a rebuild lands: an earlier one
	// changed the bundle, or was sent ahead of it, and then failed. afterHot is
	// true from a hot landing to the next reload.
	hotSent bool
	// hotModulesSent: that update carried templates, not styles alone.
	hotModulesSent bool
	// inputBytes is the size of every bundle input at the last pass.
	inputBytes    map[string]int
	pendingReload bool
	afterHot      bool

	// scanner memoizes the project usage walk per file so an unchanged .pzl is
	// not re-parsed on every rebuild.
	scanner *plugin.UsageScanner
	// usage is the most recent scan, kept for the translation warnings.
	usage plugin.Usage

	// i18n is the session's translation config (D175), nil without i18n. locales
	// is the last successful locale load; a rebuild reloads it on the first pass,
	// whenever the batch touches app/locales/, and on every pass after a failed
	// load (localesFailed) — a later unrelated save must keep failing until the
	// broken file is fixed, not land on the last good tables. localeFiles is the
	// set of dist-relative locale files the last successful rebuild served, so a
	// string edit's superseded hashed file is pruned once the bundle naming its
	// replacement has landed. lastI18nWarnings de-duplicates the warning print.
	i18n             *config.I18n
	locales          *locales.Result
	nextLocales      *locales.Result
	localesFailed    bool
	localeFiles      map[string]bool
	lastI18nWarnings string

	// Esbuild contexts freeze Define values when they are created. Track the
	// usage bits baked into ctx so refreshUsage can replace the context only when a
	// source edit changes one of the feature defines.
	defined plugin.Features

	// The plugin collector is candidate state: esbuild can successfully run one
	// .pzl onLoad (and mutate that map) before another input fails the rebuild.
	// Tailwind composition must only observe the snapshot promoted after the
	// entire builder rebuild succeeds.
	cssMu                    sync.RWMutex
	committedCSS             string
	committedCSSRevision     uint64
	haveCommittedCSSSnapshot bool
}

// RebuildResult describes the expensive work an incremental pass actually
// performed. Besides driving stylesheet composition, the metadata gives tests
// and opt-in profiling deterministic evidence that unrelated walks were
// skipped without relying on wall-clock thresholds.
type RebuildResult struct {
	CSSChanged   bool
	UsageScanned bool
	PublicSynced bool
	BundleBuilt  bool
	// NeedsReload reports that something other than a stylesheet the page can
	// swap changed: a script, a chunk, an imported asset or a public file.
	NeedsReload bool
	// Stylesheets are the changed stylesheets under dist/ this builder wrote, as
	// URL paths. dist/styles.css is the dev loop's own.
	Stylesheets []string
}

// WatchOptions configure the incremental dev builder.
type WatchOptions struct {
	Env map[string]json.RawMessage

	// Splitting mirrors build.splitting (puzzle.config.js) into the dev loop, so
	// a developer sees the same lazy chunks the production build will emit. It
	// also switches this builder off esbuild's own writer — see the prevOutputs
	// field for why.
	Splitting bool
	// Fixtures bundles the generated `--fixtures` wrapper entry instead of
	// the app entry (D98), installing the fixtures/mock module before the app boots.
	// The wrapper is generated ONCE here, at construction, and left in place for
	// the process lifetime — it lives under <root>/.puzzle/, which is outside every
	// watched directory and pruned from the usage scan, so writing it can never
	// trigger a rebuild.
	Fixtures bool
	// I18n is the config's translation block (D175), nil without i18n. It turns
	// __PUZZLE_HAS_I18N__ on for the session and makes app/locales/ edits
	// re-emit the locale files before the rebuild that serves them.
	I18n *config.I18n
}

// NewWatchBuilder creates the incremental builder for the app rooted at root
// (the directory containing the app/app.ts or app/app.js entry). It validates the entry point and
// constructs (but does not yet run) the esbuild context. Always development
// mode: readable, unminified output.
func NewWatchBuilder(root string, opts WatchOptions) (*WatchBuilder, error) {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return nil, fmt.Errorf("resolving app root: %w", err)
	}
	entry, err := ResolveEntry(absRoot)
	if err != nil {
		return nil, err
	}
	appEntry := entry
	var fixtures fixturesWrapper
	if opts.Fixtures {
		// `puzzle dev` has no prerender mode, so the only --fixtures precondition
		// left to check is the config file itself.
		fixtures, err = prepareFixtures(absRoot, appEntry, "")
		if err != nil {
			return nil, err
		}
		entry = fixtures.Entry
	}
	outdir := filepath.Join(absRoot, "dist")
	if err := os.MkdirAll(outdir, 0o755); err != nil {
		return nil, fmt.Errorf("creating dist: %w", err)
	}

	// Once per session, like the static dev builder: a translated route title
	// in an app without i18n renders nothing.
	warnUntranslatedRouteMeta(absRoot, opts.I18n, os.Stderr)

	pl := plugin.New(absRoot)
	// The define is frozen into the context below, so the i18n bit is set now;
	// the manifest itself arrives with the first rebuild's locale load.
	pl.SetI18n(opts.I18n != nil, "")
	pl.SetLocaleRouting(opts.I18n.PrefixRouting())
	// One scanner for the session: the usage walk parses every .pzl in the
	// project, and a dev rebuild changes one of them (plugin.UsageScanner).
	scanner := plugin.NewUsageScanner()
	usage, err := scanUsage(absRoot, pl, scanner)
	if err != nil {
		return nil, err
	}

	// The watch builder is always development (§27, D57): __PUZZLE_DEV__ = true, so
	// the HMR snapshot/restore hooks are live for `puzzle dev`. __PUZZLE_TAKEOVER__
	// is true too — `puzzle dev` has no resolved output mode, and a dev bundle must
	// never be the thing that silently drops a code path.
	ctx, ctxErr := api.Context(watchBundleOptions(absRoot, entry, outdir, pl, opts.Splitting, opts.Fixtures, fixtures, opts.Env))
	if ctxErr != nil {
		return nil, fmt.Errorf("puzzle dev: creating esbuild context: %s", ctxErr.Error())
	}

	return &WatchBuilder{
		root:        absRoot,
		outdir:      outdir,
		entry:       entry,
		appEntry:    appEntry,
		pl:          pl,
		ctx:         ctx,
		defined:     pl.Features(),
		scanner:     scanner,
		usage:       usage,
		i18n:        opts.I18n,
		fixtures:    fixtures,
		useFixtures: opts.Fixtures,
		splitting:   opts.Splitting,
		env:         opts.Env,
	}, nil
}

// watchBundleOptions assembles the dev context's BuildOptions. Shared by
// construction and refreshUsage's context replacement so a rebuilt context can
// never drift from the original one.
func watchBundleOptions(absRoot, entry, outdir string, pl *plugin.Plugin, splitting, useFixtures bool, fixtures fixturesWrapper, env map[string]json.RawMessage) api.BuildOptions {
	buildOpts := newBundleOptions(absRoot, entry, outdir, pl, bundleFlags{Env: env, Dev: true, Takeover: true, Splitting: splitting})
	// Hot swaps need the runtime half, which an older checkout named by
	// PUZZLE_RUNTIME does not have (D209).
	pl.SetHot(fsutil.FileExists(filepath.Join(pl.RuntimeDir(), "hot.js")))
	// Metafile carries the module graph's Inputs, used after each rebuild to prune
	// CSS from files no longer imported (see Rebuild → plugin.PruneCSS). It is
	// produced regardless of Write.
	buildOpts.Metafile = true
	if splitting {
		// Take over the writing (the same move StaticWatchBuilder.bundlePages
		// makes): esbuild's own writer only ever adds files to the warm dist, and
		// the pruning diff in rebuild needs the output set to compare against.
		buildOpts.Write = false
	}
	if useFixtures {
		buildOpts.Plugins = append(buildOpts.Plugins, fixtures.Plugin())
	}
	return buildOpts
}

// Rebuild runs one incremental esbuild pass (reusing caches). changed is the
// debounced watcher batch: it decides whether project usage and public assets
// can have changed, while esbuild remains responsible for graph invalidation.
//
// The JS bundle is written directly by esbuild (Write: true). Component CSS is
// promoted to the snapshot returned by CSS only after every required step
// succeeds; a failed pass can mutate the plugin's candidate collector, but can
// never expose those bytes to the Tailwind composition path.
func (b *WatchBuilder) Rebuild(changed []string) (RebuildResult, error) {
	return b.rebuild(changed, nil)
}

// RebuildProfile is Rebuild with timings folded into the caller's profile.
// The dev server uses it so startup has one table and each later save has one.
func (b *WatchBuilder) RebuildProfile(changed []string, prof *PhaseProfile) (RebuildResult, error) {
	return b.rebuild(changed, prof)
}

func (b *WatchBuilder) rebuild(changed []string, prof *PhaseProfile) (RebuildResult, error) {
	var out RebuildResult
	// A failed batch is carried into the next rebuild rather than dropped: the
	// usage scan, locale reload and public sync below all key off `changed`, and
	// the rebuild after the fix must still see those paths.
	changed = append(b.refused, changed...)
	b.refused = changed
	hot, sentModules := b.hotSent, b.hotModulesSent
	b.hotSent, b.hotModulesSent = false, false
	b.pendingReload = b.pendingReload || hot
	if err := entryUnchanged(b.root, b.appEntry); err != nil {
		return out, err
	}
	currentPublic := PublicDir(b.root)
	syncPublic := !b.landed || currentPublic != b.publicSource ||
		pathsTouchDir(changed, currentPublic) || pathsTouchDir(changed, b.publicSource)
	publicOnly := b.landed && !b.pendingBundleCommit && b.haveBundleInputs && len(changed) > 0 &&
		pathsOnlyTouchPublic(changed, currentPublic, b.publicSource) &&
		!pathsTouchInputs(changed, b.bundleInputs)

	if !publicOnly && pathsHaveScanInput(changed) {
		endScan := prof.Phase("usage scan")
		out.UsageScanned = true
		if err := b.refreshUsage(); err != nil {
			endScan()
			return out, err
		}
		endScan()
	}

	// Translations (D175): on the first pass and on any app/locales/ edit, reload
	// and re-emit the locale files, then point the manifest at them — BEFORE the
	// bundle below, which bakes the manifest's hashed names into app.js. A broken
	// locale file fails the rebuild with the last good files still served.
	if b.i18n != nil && ((b.locales == nil && b.nextLocales == nil) || b.localesFailed || localesChanged(b.root, changed)) {
		endLocales := prof.Phase("locales")
		res, err := locales.Load(b.root, b.i18n)
		if err == nil {
			err = res.WriteTo(b.outdir, true)
		}
		endLocales()
		if err != nil {
			b.localesFailed = true
			return out, err
		}
		b.localesFailed = false
		b.pl.SetI18n(true, res.Manifest.JS())
		// Committed (and the superseded files pruned) only once a bundle naming
		// these files has landed — see commitLocales. A still-uncommitted earlier
		// load is superseded now, and its files are already in the live dist.
		b.dropNextLocales(res)
		b.nextLocales = res
		// A locale edit is not a scan input, and a public-only shortcut would skip
		// the bundle that has to pick up the new manifest.
		publicOnly = false
	}
	b.printI18nWarnings()

	var result api.BuildResult
	if !publicOnly {
		endBundle := prof.Phase("browser bundle")
		result = b.ctx.Rebuild()
		endBundle()
		out.BundleBuilt = true
	}
	if len(result.Errors) > 0 {
		// onLoad callbacks for otherwise-valid files may already have changed the
		// plugin's candidate CSS. Do not prune or promote it: CSS() continues to
		// return the last fully successful snapshot.
		return out, formatBuildErrors("puzzle build failed", result.Errors)
	}
	needsReload := false
	if !publicOnly {
		needsReload, out.Stylesheets = b.compareOutputs(result.OutputFiles)
		// A file saved while the bundle behind a hot update was running is already
		// in that bundle, so its own rebuild changes no output; the page still runs
		// the older one.
		if b.afterHot && !hot && pathsTouchInputs(changed, b.bundleInputs) {
			needsReload = true
		}
		// And a module outside the watched folders can change under a hot update.
		if b.otherInputsChanged(result.Metafile, changed) && sentModules {
			needsReload, sentModules = true, false
		}
		b.pendingReload = b.pendingReload || needsReload
	}
	if !publicOnly && b.splitting {
		// Write:false is on, so nothing has reached dist yet. Materialize this
		// pass's outputs, then delete whatever the previous pass wrote that this
		// one did not — the re-hashed chunk of an edited lazy module.
		if err := b.writeSplitOutputs(result, hot || !b.pendingReload); err != nil {
			return out, err
		}
	}
	if !publicOnly {
		b.pendingBundleCommit = true
		inputs, err := metafileAllInputs(result.Metafile)
		if err != nil {
			b.bundleInputs = nil
			b.haveBundleInputs = false
		} else {
			b.bundleInputs = inputs
			b.haveBundleInputs = true
		}
	}
	// Prune CSS by the current module graph BEFORE the caller composes
	// dist/styles.css: a since-un-imported (but still on-disk) .pzl's onLoad never
	// re-runs, so only the metafile reveals that its <style> must be dropped. A
	// malformed/absent metafile is non-fatal — fall back to the os.Stat prune in
	// CSS() rather than fail the rebuild.
	metafilePruned := false
	if !publicOnly && result.Metafile != "" {
		if keep, err := metafileInputs(result.Metafile); err == nil {
			b.pl.PruneCSS(keep)
			metafilePruned = true
		}
	}
	if syncPublic {
		endPublic := prof.Phase("public sync")
		copied, err := copyPublic(b.root, b.outdir, copyIntoLiveDist)
		if err != nil {
			endPublic()
			return out, fmt.Errorf("copying public assets: %w", err)
		}
		// Mirror deletions: remove from dist any public file this builder copied on a
		// previous pass but did not copy this pass (deleted or renamed). Only paths
		// copyPublic itself produced are ever candidates, so compiler outputs
		// (app.js, app.js.map, styles.css — never in the copied set) are untouched.
		for rel := range b.prevPublic {
			if copied[rel] {
				continue
			}
			_ = os.Remove(filepath.Join(b.outdir, filepath.FromSlash(rel)))
		}
		b.prevPublic = copied
		b.cssLinked = false
		b.publicSource = PublicDir(b.root)
		out.PublicSynced = true
		sheets, only := changedStylesheets(changed, b.publicSource)
		if only {
			out.Stylesheets = append(out.Stylesheets, sheets...)
		} else {
			b.pendingReload = true
		}
		endPublic()
	}

	if !publicOnly {
		endCSS := prof.Phase("component css commit")
		out.CSSChanged = b.commitCSS(!metafilePruned)
		endCSS()
		b.pendingBundleCommit = false
		b.commitLocales()
		if !b.warned && !b.cssLinked {
			b.warned = warnUnlinkedCSS(result.Metafile, b.outdir, b.entry, func() bool {
				b.cssLinked = shellHashSupport(b.root).appCSS
				return b.cssLinked
			})
		}
	}
	b.refused = nil
	b.landed = true
	switch {
	case hot && (sentModules || !needsReload):
		// The page already has this edit.
		b.afterHot = b.afterHot || sentModules
	case b.pendingReload:
		out.NeedsReload = true
		b.afterHot = false
		b.pl.CommitPage()
	}
	b.pendingReload = false
	return out, nil
}

// commitLocales adopts the locale load the bundle that just landed was built
// against, and deletes the locale files the previous one served but this one
// does not — the old hash of an edited locale. Only paths this builder wrote
// are ever candidates, so a public asset can never be touched.
func (b *WatchBuilder) commitLocales() {
	if b.nextLocales == nil {
		return
	}
	if b.localeFiles == nil {
		// The first landing: dist/ is warm from whatever built it last (a one-shot
		// build, an earlier session), and dist/locales/ is compiler-owned while
		// i18n is on (ValidatePublic reserves it), so every file there that this
		// load did not produce is a stale hash.
		b.localeFiles = map[string]bool{}
		if entries, err := os.ReadDir(filepath.Join(b.outdir, locales.OutDirName)); err == nil {
			for _, e := range entries {
				if !e.IsDir() {
					b.localeFiles[locales.OutDirName+"/"+e.Name()] = true
				}
			}
		}
	}
	for rel := range b.localeFiles {
		if _, keep := b.nextLocales.Files[rel]; !keep {
			_ = os.Remove(filepath.Join(b.outdir, filepath.FromSlash(rel)))
		}
	}
	b.localeFiles = make(map[string]bool, len(b.nextLocales.Files))
	for rel := range b.nextLocales.Files {
		b.localeFiles[rel] = true
	}
	b.locales = b.nextLocales
	b.nextLocales = nil
}

// dropNextLocales deletes the files of an uncommitted locale load that res
// replaces: no landed bundle names them, and commitLocales only prunes what
// the last COMMITTED load served. A file the served bundle (localeFiles) or res
// itself names stays. Before the first landing localeFiles is nil and nothing
// is dropped here — commitLocales' directory sweep catches it then.
func (b *WatchBuilder) dropNextLocales(res *locales.Result) {
	if b.nextLocales == nil || b.localeFiles == nil {
		return
	}
	for rel := range b.nextLocales.Files {
		if _, keep := res.Files[rel]; keep || b.localeFiles[rel] {
			continue
		}
		_ = os.Remove(filepath.Join(b.outdir, filepath.FromSlash(rel)))
	}
}

// printI18nWarnings prints the translation warnings when they differ from the
// last set printed, so a dev session repeats nothing on an unrelated save.
func (b *WatchBuilder) printI18nWarnings() {
	res := b.nextLocales
	if res == nil {
		res = b.locales
	}
	warnings := i18nWarnings(b.root, config.Config{I18n: b.i18n}, b.usage, res)
	joined := strings.Join(warnings, "\n")
	if joined == b.lastI18nWarnings {
		return
	}
	b.lastI18nWarnings = joined
	printI18nWarnings(os.Stderr, warnings)
}

// writeSplitOutputs materializes a splitting rebuild's outputs into the warm
// dist and prunes the outputs the previous rebuild wrote that this one did not.
// It clones StaticWatchBuilder.bundlePages' write loop, including its refusal to
// write outside the configured outdir.
//
// The prune only ever considers paths THIS builder wrote (prevOutputs), so
// dist/app.js — rewritten every pass — and the public mirror are both safe by
// construction; the only files that can disappear are stale chunks.
//
// hold keeps those stale chunks on disk instead, for a rebuild that does not
// reload the page: a page that is open still imports them by name.
func (b *WatchBuilder) writeSplitOutputs(result api.BuildResult, hold bool) error {
	written := make(map[string]bool, len(result.OutputFiles))
	for _, out := range result.OutputFiles {
		rel, err := filepath.Rel(b.outdir, out.Path)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return fmt.Errorf("puzzle dev: unexpected bundle output path %s", out.Path)
		}
		target := filepath.Join(b.outdir, rel)
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return fmt.Errorf("puzzle dev: creating %s: %w", filepath.Dir(rel), err)
		}
		// dist/ is being served: a lazy import() landing mid-rebuild must never
		// see os.WriteFile's truncate-then-write window.
		if err := fsutil.WriteFileAtomic(target, out.Contents, 0o644); err != nil {
			return fmt.Errorf("puzzle dev: writing %s: %w", rel, err)
		}
		written[filepath.ToSlash(rel)] = true
	}
	for rel := range b.heldOutputs {
		b.prevOutputs[rel] = true
	}
	b.heldOutputs = nil
	for rel := range b.prevOutputs {
		if written[rel] {
			continue
		}
		if hold {
			if b.heldOutputs == nil {
				b.heldOutputs = map[string]bool{}
			}
			b.heldOutputs[rel] = true
			continue
		}
		_ = os.Remove(filepath.Join(b.outdir, filepath.FromSlash(rel)))
	}
	b.prevOutputs = written
	return nil
}

// pathsHaveScanInput reports whether this rebuild's changed set contains a file
// the usage walk READS, which is exactly when a usage bit can have moved and the
// frozen Define set may need replacing.
//
// The predicate is `plugin.IsScanInput`, never a local extension list. It used
// to test for `.pzl` alone, which was correct while every usage bit was a
// template fact; D163's lazy bit is sourced from `routes.js`, so a `.pzl`-only
// gate meant a developer adding their FIRST `lazy()` mid-session rebuilt against
// `__PUZZLE_HAS_LAZY__ = false` and hit the compiled-out route-view throw until
// they touched an unrelated template or restarted `puzzle dev`. Anything that
// widens what the scanner reads must widen this with it, which is why both sides
// call the same function.
func pathsHaveScanInput(changed []string) bool {
	for _, path := range changed {
		if plugin.IsScanInput(path) {
			return true
		}
	}
	return false
}

func pathsTouchDir(changed []string, dir string) bool {
	for _, path := range changed {
		if pathTouchesDir(path, dir) {
			return true
		}
	}
	return false
}

func pathsOnlyTouchPublic(changed []string, current, previous string) bool {
	for _, path := range changed {
		if !pathTouchesDir(path, current) && !pathTouchesDir(path, previous) {
			return false
		}
	}
	return true
}

func pathTouchesDir(path, dir string) bool {
	if dir == "" {
		return false
	}
	rel, err := filepath.Rel(dir, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func pathsTouchInputs(changed []string, inputs map[string]bool) bool {
	// Both sides go through resolvePath: inputs carry esbuild's spelling of a
	// path (symlinks resolved) and changed carries the watcher's, so a bare
	// filepath.Abs comparison misses under a symlinked root and wrongly skips
	// esbuild for an imported public file.
	for _, path := range changed {
		resolved := resolvePath(path)
		if inputs[resolved] {
			return true
		}
		for input := range inputs {
			if pathTouchesDir(input, resolved) {
				return true
			}
		}
	}
	return false
}

// commitCSS promotes the plugin's candidate CSS to the snapshot safe for
// concurrent Tailwind composition. force covers the malformed/absent metafile
// fallback: CSSSnapshot performs the collector's missing-file prune itself.
func (b *WatchBuilder) commitCSS(force bool) bool {
	revision := b.pl.CSSRevision()
	b.cssMu.RLock()
	have := b.haveCommittedCSSSnapshot
	previousRevision := b.committedCSSRevision
	b.cssMu.RUnlock()
	if have && !force && revision == previousRevision {
		return false
	}

	css, revision := b.pl.CSSSnapshot()
	b.cssMu.Lock()
	changed := !b.haveCommittedCSSSnapshot || css != b.committedCSS
	b.committedCSS = css
	b.committedCSSRevision = revision
	b.haveCommittedCSSSnapshot = true
	b.cssMu.Unlock()
	return changed
}

// metafileInputs parses an esbuild metafile and returns the set of absolute .pzl
// source paths in the module graph, normalized to match the plugin's css map
// keys (esbuild's resolved args.Path). Metafile input keys are working-directory
// relative; namespaced virtual inputs (the formatter manifest) never end in
// .pzl, so filtering on that suffix drops them. metafileAllInputs resolves the
// cwd-relative key against the same working directory esbuild used and
// normalizes symlinks; PruneCSS's own normalization is idempotent over that.
func metafileInputs(metafileJSON string) (map[string]bool, error) {
	all, err := metafileAllInputs(metafileJSON)
	if err != nil {
		return nil, err
	}
	out := make(map[string]bool, len(all))
	for path := range all {
		if strings.HasSuffix(path, ".pzl") {
			out[path] = true
		}
	}
	return out, nil
}

func metafileAllInputs(metafileJSON string) (map[string]bool, error) {
	var mf struct {
		Inputs map[string]json.RawMessage `json:"inputs"`
	}
	if err := json.Unmarshal([]byte(metafileJSON), &mf); err != nil {
		return nil, err
	}
	out := make(map[string]bool, len(mf.Inputs))
	for key := range mf.Inputs {
		out[resolvePath(key)] = true
	}
	return out, nil
}

// refreshUsage refreshes the virtual formatter manifest and feature defines. The
// formatter manifest reads plugin state during each Rebuild. Defines are frozen
// into an esbuild context, so replace that context only when one of the booleans
// changes; ordinary rebuilds keep the incremental graph warm.
func (b *WatchBuilder) refreshUsage() error {
	usage, err := scanUsage(b.root, b.pl, b.scanner)
	if err != nil {
		return err
	}
	b.usage = usage
	features := b.pl.Features()
	if features == b.defined {
		return nil
	}

	next, ctxErr := api.Context(watchBundleOptions(b.root, b.entry, b.outdir, b.pl, b.splitting, b.useFixtures, b.fixtures, b.env))
	if ctxErr != nil {
		return fmt.Errorf("puzzle dev: refreshing esbuild context: %s", ctxErr.Error())
	}
	if b.ctx != nil {
		b.ctx.Dispose()
	}
	b.ctx = next
	b.defined = features
	return nil
}

// CSS returns the collected <style> blocks from the most recent fully
// successful rebuild. It is safe to call concurrently with Rebuild from the
// Tailwind output poll; candidate CSS from a failed pass is never observable.
func (b *WatchBuilder) CSS() string {
	b.cssMu.RLock()
	defer b.cssMu.RUnlock()
	return b.committedCSS
}

// Dispose releases the esbuild context. After Dispose the builder must not be
// used.
func (b *WatchBuilder) Dispose() {
	if b.ctx != nil {
		b.ctx.Dispose()
	}
}
