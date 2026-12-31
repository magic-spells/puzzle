// Package dev implements `puzzle dev`: an initial development build, a
// recursive fsnotify watch of the app's source tree, a rebuild loop, a static
// file server for dist/ with history-API fallback, and SSE-based live updates
// (updates.go, D209). It replaces the Phase 1 prototype watcher (compiler/internal/watcher,
// deleted), fixing each of its failures:
//
//   - notifyReload() was an empty placeholder and the SSE endpoint only pinged;
//     here every change a page must take is broadcast.
//   - nothing injected an EventSource client; here index.html gets the client
//     injected at serve time (dist/index.html on disk stays clean for prod).
//   - new subdirectories were never watched; here Create events on directories
//     re-add them to the watcher recursively.
//   - log.Fatal in the server goroutine and select{} for lifetime; here the
//     server error returns through a channel and shutdown is graceful
//     (SIGINT/SIGTERM → http.Server.Shutdown, SSE handlers released via context).
//
// Styles/rebuild speed (D27, amending D26): dev drives an incremental esbuild
// api.Context (build.WatchBuilder) and a single long-lived `tailwindcss --watch`
// child (styles.TailwindWatcher) instead of a cold full build + one-shot Tailwind
// per change. dist/styles.css is recomposed whenever either the watcher rewrites
// its private output or a save changes the collected <style>. Production `puzzle build`
// keeps D26's one-shot path.
package dev

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/magic-spells/puzzle/compiler/internal/build"
	"github.com/magic-spells/puzzle/compiler/internal/codegen"
	"github.com/magic-spells/puzzle/compiler/internal/config"
	"github.com/magic-spells/puzzle/compiler/internal/fsutil"
	"github.com/magic-spells/puzzle/compiler/internal/serve"
	"github.com/magic-spells/puzzle/compiler/internal/styles"
	"github.com/magic-spells/puzzle/compiler/internal/ui"
	"github.com/magic-spells/puzzle/compiler/internal/version"
	"github.com/magic-spells/puzzle/packages/puzzle-lang/textutil"
)

// debounceInterval coalesces a burst over several files (a formatter, a branch
// switch) into a single rebuild.
const debounceInterval = 150 * time.Millisecond

// saveInterval is the wait after an ordinary save, which touches one or two
// paths within a few milliseconds. It only has to outlast those events: a save
// that is caught half-written waits the full debounceInterval (see runWatcher).
const saveInterval = 15 * time.Millisecond

// saveBurst is the most paths that still count as an ordinary save.
const saveBurst = 2

// buildErrorStyle is shared by the client-drawn overlay and the first-build
// fallback shell so SSE connection timing never changes what the error looks
// like (D92).
const buildErrorStyle = "position:fixed;inset:0;z-index:2147483647;background:#111;color:#fff;padding:24px;box-sizing:border-box;overflow:auto;font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap"

// reloadLockName names both the Web Lock that elects the one tab holding the
// SSE stream and the BroadcastChannel that relays its events. The browser
// scopes both to the page's origin, port included, so it needs no server part.
const reloadLockName = "puzzle-dev-reload"

// reloadPath is the SSE endpoint the injected client subscribes to.
const reloadPath = "/__puzzle/reload"

const (
	reloadEvent     = "reload"
	hotEvent        = "hot"
	buildErrorEvent = "builderror"
	clearEvent      = "clear"
)

// Options configure Serve.
type Options struct {
	// Port is the TCP port the static/SSE server listens on. A busy port is not
	// fatal: Serve scans upward for the next free one (see portScanLimit) unless
	// StrictPort is set.
	Port int
	// StrictPort, when true, binds Port or fails. Pinned ports exist on purpose
	// — container mappings, OAuth redirect URIs, proxy configs — and silently
	// moving to a neighbour breaks whatever depends on the number.
	StrictPort bool
	// Host is the address to bind (`--host`). Empty or "localhost" keeps the
	// server on loopback; "0.0.0.0" exposes it on every interface and the
	// banner adds the LAN URLs. See serve.ListenHost.
	Host string
	// Open, when true, best-effort opens the app in the default browser once
	// the server is listening.
	Open bool
	// Fixtures wires the app's app/fixtures.js (or .ts) through the detachable
	// fixtures/mock runtime module (`--fixtures`, D98). The wrapper entry is
	// generated once, at builder construction, and lives under <root>/.puzzle/ —
	// outside every watched directory, so it cannot feed a rebuild loop.
	Fixtures bool
	// Profile prints phase timings for startup and each rebuild. The environment
	// form is resolved inside Serve so programmatic callers get the same behavior
	// as `puzzle dev --profile-build`.
	Profile bool
	// OnReady, when set, runs after the server's ready banner is printed.
	OnReady func()

	// onRebuild, when set, is called after every rebuild (initial and each
	// watch-triggered one) with the build error (nil on success). Test hook;
	// unexported so it is not part of the public API.
	onRebuild func(error)
}

// Serve runs the dev loop for the app rooted at root (the directory holding
// the app/app.ts or app/app.js entry). It performs an initial development
// build, serves root/dist, watches root/app, and blocks until SIGINT/SIGTERM or
// a fatal server error.
//
// A failing build — at startup or on any change — is printed (with esbuild's
// positioned diagnostics) but never terminates the process: whatever dist/
// already holds keeps being served and the next change retries.
//
// A saved puzzle.json starts the loop over with the new settings. The listener
// outlives that (host.go), so the address and the open pages stay.
func Serve(root string, opts Options) error {
	return newHost(opts).run(root)
}

// run repeats serveSession until one ends without asking for another.
func (h *host) run(root string) error {
	defer h.close()
	opts := h.opts
	for {
		restart, err := serveSession(root, opts, h)
		if err != nil || !restart {
			return err
		}
		opts.Open, opts.OnReady = false, nil
	}
}

// serveSession runs the dev loop with one reading of puzzle.json. It reports true
// when the file changed and the loop should start again.
func serveSession(root string, opts Options, h *host) (restart bool, err error) {
	serveStart := time.Now()
	stdout := ui.New(os.Stdout)
	stderr := ui.New(os.Stderr)
	profileEnabled := build.ProfileEnabled(opts.Profile)
	startupProfile := build.NewPhaseProfile(profileEnabled, "puzzle dev · startup")
	startupReported := false
	defer func() {
		if !startupReported {
			startupProfile.Report(os.Stderr)
		}
	}()

	absRoot, err := filepath.Abs(root)
	if err != nil {
		return false, fmt.Errorf("resolving app root: %w", err)
	}
	// Spell the root the way the disk does before anything derives from it: on
	// a case-insensitive volume a server started from ~/code/app (folder: Code)
	// hands the Tailwind child paths that never equal its file events, so edits
	// to an @imported stylesheet never rebuild.
	absRoot = fsutil.CanonicalCase(absRoot)
	if err := build.PreflightRuntime(absRoot); err != nil {
		return false, err
	}
	dist := filepath.Join(absRoot, "dist")
	appDir := filepath.Join(absRoot, "app")

	// Clear out any transient build directories a previous, interrupted run left
	// behind. The static rebuild path reaches this through build.Build, but the
	// SPA path never calls it — and either way a dev session is where a build is
	// most likely to be killed mid-flight, so the sweep belongs at startup.
	endSweep := startupProfile.Phase("workdir sweep")
	build.SweepWorkDirs(absRoot)
	endSweep()

	// Recursive watch roots: app/ always, plus a root-level public/ fallback when
	// it resolves OUTSIDE app/ (app/public is already inside appDir, so it never
	// needs a second watcher). Using build.PublicDir keeps the watched dir in
	// lockstep with the dir the copier actually reads.
	watchDirs := []string{appDir}
	if pub := build.PublicDir(absRoot); pub != "" && !serve.WithinDir(appDir, pub) {
		watchDirs = append(watchDirs, pub)
	}
	// puzzle.json is watched too, but NOT to rebuild: everything below is built
	// from it, so an edit ends this session (see configEdited).
	configPath := filepath.Join(absRoot, "puzzle.json")

	ctx, stop := context.WithCancelCause(context.Background())
	cancel := func() { stop(nil) }
	defer cancel()

	endConfig := startupProfile.Phase("config load")
	var cfg config.Config
	var cfgErr error
	configText := h.nextText
	if h.next != nil {
		cfg = *h.next
	} else {
		configText, _ = os.ReadFile(configPath)
		cfg, cfgErr = config.LoadConfig(absRoot)
	}
	endConfig()
	if cfgErr != nil {
		logWarning(stderr, "%s", configFallbackWarning(cfgErr))
	}
	// Hand the config we just loaded to every build.Build this session runs, so a
	// rebuild does not re-read it. The builds therefore see exactly the config
	// the rest of the dev loop is using —
	// previously the static rebuild silently picked up mid-session config edits
	// that dev itself was ignoring. A config that FAILED to load is not passed
	// along: dev degrades to the zero Config for its own decisions, but the build
	// keeps its own hard failure on a malformed config file.
	var buildCfg *config.Config
	if cfgErr == nil {
		buildCfg = &cfg
	}

	// Serving mode (D81). `output: 'static'` projects get the REAL static build in
	// dev — prerendered pages, clean URLs, full page loads, per-page mountStatic
	// modules — because that is what ships; serving them through the SPA runtime
	// would make dev a different application from the build. `hybrid` deliberately
	// stays on the SPA dev loop: its shipped runtime IS the SPA bundle after
	// takeover, so the SPA loop already shows what ships (and dev never prerenders
	// for it, so there would be no pages to serve).
	staticMode := cfg.Output == "static"
	serveMode := serve.ModeSPA
	if staticMode {
		serveMode = serve.ModeStatic
		// --fixtures is rejected alongside an output mode (D98); fail here rather
		// than let every rebuild fail with the same message.
		if opts.Fixtures {
			return false, errStaticFixtures
		}
	}

	// Code splitting is an SPA-bundle capability (build.splitting): a static
	// project's pages are bundled by their own already-splitting pass, and its
	// app.js is never shipped. Held here because it decides both how the dev
	// builder bundles and whether dist/chunks is a reserved output name.
	splitting := cfg.Splitting() && !staticMode

	srv := newServer(dist, serveMode, ctx, cfg.Dev.Proxy)

	// Styles / Tailwind (D27, amending D26). In dev we no longer re-spawn the
	// Tailwind CLI per rebuild. Instead:
	//   - an incremental esbuild api.Context (build.WatchBuilder) rebuilds the JS
	//     bundle reusing caches, and exposes the collected <style>;
	//   - a single `tailwindcss --watch` child (styles.TailwindWatcher) runs for
	//     the whole session, continuously rewriting a PRIVATE output file;
	//   - dist/styles.css is (re)composed from that file + the collected <style>
	//     whenever EITHER side changes.
	// Production `puzzle build` keeps D26's one-shot path. Every fast-path failure
	// degrades gracefully — we never leave dev without CSS updates.
	pl := &pipeline{dist: dist}
	stylesStatus := ""

	// Both serving modes now drive an incremental builder and, when the project
	// declares Tailwind, the warm --watch child: static output gets
	// build.StaticWatchBuilder (persistent esbuild contexts + a staging swap per
	// rebuild) rather than a cold one-shot build per save.
	tailwindEnabled := cfgErr == nil && cfg.TailwindEnabled()

	endBuilderSetup := startupProfile.Phase("builder setup")
	var builder *build.WatchBuilder
	var staticBuilder *build.StaticWatchBuilder
	if staticMode {
		var builderErr error
		// The Tailwind accessor is installed below (SetTailwind), once the warm
		// child's fate is known. In static mode a REBUILD's styles.css only ever
		// arrives through the atomic swap, alongside the pages it was composed
		// with; the builder rewrites the served copy on its own only for a
		// styles-only change, which touches no page (RecomposeStyles).
		staticBuilder, builderErr = build.NewStaticWatchBuilder(absRoot, build.StaticWatchOptions{Config: cfg, Profile: opts.Profile, RenderLater: true, Hot: true})
		if builderErr != nil {
			// No persistent contexts: degrade to the one-shot build.Build per change
			// (slower, but identical output — including its own Tailwind run).
			logWarning(stderr, "%v (falling back to non-incremental rebuilds)", builderErr)
		} else {
			defer staticBuilder.Dispose()
			srv.ensurePage = staticBuilder.EnsurePage
		}
	} else {
		var builderErr error
		builder, builderErr = build.NewWatchBuilder(absRoot, build.WatchOptions{Env: cfg.Env, Fixtures: opts.Fixtures, Splitting: splitting, I18n: cfg.I18n})
		if builderErr != nil {
			// No incremental context: degrade fully to the non-incremental one-shot
			// build.Build per change (slower, but correct — including its own Tailwind).
			logWarning(stderr, "%v (falling back to non-incremental rebuilds)", builderErr)
			if tailwindEnabled {
				stylesStatus = tailwindStatus(resolveTailwindName(absRoot), false)
			}
		} else {
			defer builder.Dispose()
			pl.collectedCSS = builder.CSS
		}
	}
	endBuilderSetup()
	// The one-shot fallback for static mode runs Tailwind itself; a warm child
	// alongside it would double-compose.
	warmTailwind := tailwindEnabled && (builder != nil || staticBuilder != nil)
	if tailwindEnabled && !warmTailwind {
		stylesStatus = tailwindStatus(resolveTailwindName(absRoot), false)
	}

	// The warm Tailwind watcher's child process must be reaped on EVERY exit
	// path. StartWatch's ctx-cancel goroutine handles the graceful shutdown, but
	// on a fatal server error Serve returns and main os.Exit(1)s before that async
	// goroutine can run — orphaning the child. A synchronous defer here guarantees
	// the kill (Stop is sync.Once-guarded, so the goroutine also firing is a no-op).
	var tw *styles.TailwindWatcher
	defer func() {
		if tw != nil {
			tw.Stop()
		}
	}()

	// stylesChanged is what the Tailwind side calls when the warm child has
	// rewritten its output. Both serving modes answer it by rewriting
	// dist/styles.css in place — the stylesheet is served straight off disk and no
	// page's HTML embeds it, so the atomic write IS the whole update — but they
	// compose it from different collectors, so it is a forward-declared hook
	// rather than a direct call.
	//
	// It is assigned below, before any goroutine that can call it is started; the
	// watchOutput and death-watch goroutines read it with no synchronization of their
	// own and rely on that ordering.
	var stylesChanged func()

	// The warm child's output file and stderr sink, held at Serve scope (with tw
	// itself, above) so the goroutines that watch them can be started further
	// down, once stylesChanged exists and the child has compiled once.
	var twOutput string
	var tailwindErr io.WriteCloser

	// The goroutines that write to dist/ have to be done before another session
	// builds into it; a quitting one does not wait. Deferred here, the wait comes
	// before the builders are disposed of.
	var workers sync.WaitGroup
	work := func(run func()) {
		workers.Add(1)
		go func() {
			defer workers.Done()
			run()
		}()
	}
	defer func() {
		cancel()
		if restart {
			workers.Wait()
		}
	}()

	// Warm Tailwind watcher — only alongside an incremental builder. (In the
	// full-fallback path build.Build already runs Tailwind one-shot, so a warm
	// child would double-compose.)
	endTailwindStart := startupProfile.Phase("tailwind watcher start")
	if warmTailwind {
		// A directory of its own, so its events are only about this file.
		tmp, err := os.MkdirTemp("", "puzzle-tailwind-dev-*")
		if err != nil {
			logWarning(stderr, "could not create Tailwind output file: %v (styles: one-shot per rebuild)", err)
			stylesStatus = tailwindStatus(resolveTailwindName(absRoot), false)
			pl.enableOneShot(absRoot)
		} else {
			twOutput = filepath.Join(tmp, "styles.css")
			defer os.RemoveAll(tmp) // private: cleaned up on shutdown, never served
			tailwindErr = newTailwindStderr(stderr)

			w, werr := styles.StartWatch(ctx, styles.WatchOptions{
				AppRoot: absRoot,
				Input:   styles.DefaultInput(absRoot),
				Output:  twOutput,
				Stderr:  tailwindErr,
			})
			if werr != nil {
				tailwindErr.Close()
				tailwindErr = nil
				logWarning(stderr, "%v (styles: one-shot Tailwind per rebuild)", werr)
				twOutput = ""
				stylesStatus = tailwindStatus(resolveTailwindName(absRoot), false)
				pl.enableOneShot(absRoot)
			} else {
				tw = w // reachable at Serve scope so the deferred Stop can reap it
				pl.twOutputPath = twOutput
				stylesStatus = tailwindStatus(w.Name, true)
				// The goroutines that watch this child are started below, once
				// stylesChanged is assigned — see the wait for its first output.
			}
		}
	}
	endTailwindStart()

	// hotUpdate is the builder's answer to which edits need no reload.
	hotUpdate := func(changed []string) ([]codegen.HotModule, bool) {
		if staticBuilder != nil {
			return staticBuilder.HotUpdate(changed)
		}
		return builder.HotUpdate(changed)
	}

	// sendHot sends the open pages whatever part of a batch they can take
	// without a reload, before the bundle is rebuilt.
	sendHot := func(changed []string) (bool, error) {
		modules, ok := hotUpdate(changed)
		if !ok {
			return false, nil
		}
		if staticBuilder != nil {
			// Its stylesheet arrives with the pages it is composed for.
			if len(modules) > 0 {
				srv.updates.hot(modules, nil)
			}
			return len(modules) > 0, nil
		}
		composed, err := pl.recompose()
		if err != nil {
			return false, err
		}
		var stylesheets []string
		if composed {
			stylesheets = []string{stylesheetPath}
		}
		if len(modules) == 0 && len(stylesheets) == 0 {
			return false, nil
		}
		srv.updates.hot(modules, stylesheets)
		return true, nil
	}

	// rebuild runs a development build and, on success, tells every connected
	// browser to reload. It swallows the error (after printing) so neither the
	// initial build nor a later one can kill the loop. The rebuild duration
	// reflects the esbuild pass + styles composition only — Tailwind runs in its
	// own warm child, off this path (D27).
	// It returns the failure it printed (nil on success) so the watcher loop can
	// tell the change filter that the bytes it accepted were NOT successfully
	// built from — a re-save of the same bytes has to be able to retry.
	rebuild := func(changed []string, logSuccess bool, prof *build.PhaseProfile) error {
		if prof == nil {
			prof = build.NewPhaseProfile(profileEnabled, "puzzle dev · rebuild")
			defer prof.Report(os.Stderr)
		}
		start := time.Now()
		// Revalidate the public tree every rebuild: adding a file that collides
		// with a reserved output (app.js/app.js.map/styles.css) while the server
		// runs must surface as a visible build error, not a silent clobber.
		endPublicValidation := prof.Phase("public validation")
		err := build.ValidatePublic(absRoot, splitting, cfg.I18n)
		endPublicValidation()
		// What the open pages have to do once this rebuild lands. Only the
		// incremental SPA builder knows; every other path reloads.
		reload, stylesheets := true, []string(nil)
		switch {
		case err != nil:
			// Reported below, like any build failure.
		case staticBuilder != nil:
			// The real static pipeline, incrementally: persistent esbuild contexts
			// for the app, prerender, and per-page passes, composed into a fresh
			// staging dir that is atomically swapped in. A failed compile OR a failed
			// prerender discards staging, so the last good pages keep serving and the
			// browser gets the diagnostic through the D92 channel below.
			//
			// The open pages get their templates first here too (D209).
			if hot, _ := sendHot(changed); hot {
				logRebuild(stdout, "updated", absRoot, changed, time.Since(start))
				logSuccess = false
			}
			if err = staticBuilder.RebuildProfile(changed, prof); err == nil {
				reload, stylesheets = staticBuilder.Landed()
			}
		case staticMode:
			// No persistent contexts (construction failed): the cold one-shot build,
			// which produces the same output more slowly and runs Tailwind itself.
			err = build.Build(absRoot, build.Options{Development: true, Output: "static", Config: buildCfg, Profiler: prof})
		case builder != nil:
			// Templates and styles first, from the edited files alone (D209): the
			// bundle that follows takes longer the larger the app is, and the open
			// page does not need it.
			hot := false
			if err == nil && len(changed) > 0 {
				endHot := prof.Phase("hot update")
				hot, err = sendHot(changed)
				endHot()
				if hot {
					logRebuild(stdout, "updated", absRoot, changed, time.Since(start))
					logSuccess = false
				}
			}
			var result build.RebuildResult
			if err == nil {
				result, err = builder.RebuildProfile(changed, prof)
			}
			if err == nil {
				pl.commitBuild()
				endStyles := prof.Phase("styles compose")
				var composed bool
				composed, err = pl.recompose()
				endStyles()
				reload, stylesheets = result.NeedsReload, result.Stylesheets
				if composed {
					stylesheets = append(stylesheets, stylesheetPath)
				}
			}
		default:
			err = build.Build(absRoot, build.Options{Development: true, Fixtures: opts.Fixtures, Config: buildCfg, Profiler: prof})
		}
		if err != nil {
			logBuildFailure(stderr, err)
			message := err.Error()
			srv.rememberBuildError(message)
			srv.updates.buildFailed()
			srv.hub.broadcast(hubMessage{event: buildErrorEvent, payload: message})
			if opts.onRebuild != nil {
				opts.onRebuild(err)
			}
			return err
		}
		if logSuccess {
			logRebuild(stdout, "rebuilt", absRoot, changed, time.Since(start))
		}
		if srv.currentBuildError() != "" {
			srv.rememberBuildError("")
			srv.hub.broadcast(hubMessage{event: clearEvent})
		}
		switch {
		case reload:
			srv.updates.reload()
		case len(stylesheets) > 0:
			srv.updates.landedNow()
			srv.updates.stylesheets(stylesheets)
		default:
			srv.updates.landedNow()
		}
		if opts.onRebuild != nil {
			opts.onRebuild(nil)
		}
		return nil
	}

	// With the rebuild closure in hand, wire the Tailwind hook described above.
	if staticBuilder != nil {
		// A styles-only change renders ZERO routes. The stylesheet is recomposed
		// straight into the served dist/ — it is the one static output no page's
		// HTML embeds, so it needs no staging swap — and a Rebuild would be far
		// worse than redundant: it carries no changed paths, so the classifier can
		// only answer "render everything", and the warm Tailwind child rewrites its
		// output after every single save.
		//
		// Coalesced all the same: the CLI rewrites its output several times while a
		// burst of class-name edits settles.
		var mu sync.Mutex
		var timer *time.Timer
		recompose := func() {
			changed, err := staticBuilder.RecomposeStyles()
			if err != nil {
				logWarning(stderr, "recompose styles: %v", err)
				return
			}
			if changed {
				srv.updates.stylesheets([]string{stylesheetPath})
			}
		}
		stylesChanged = func() {
			mu.Lock()
			defer mu.Unlock()
			if timer == nil {
				timer = time.AfterFunc(saveInterval, recompose)
				return
			}
			timer.Reset(saveInterval)
		}
	} else {
		stylesChanged = func() {
			composed, err := pl.recompose()
			if err != nil {
				logWarning(stderr, "recompose styles: %v", err)
				return
			}
			if composed {
				srv.updates.stylesheets([]string{stylesheetPath})
			}
		}
	}

	// A static rebuild composes styles.css itself, into staging (and recomposes it
	// alone for a styles-only change). The pipeline is still the thing that knows
	// where the Tailwind layer comes from (the warm child's output file, or the
	// one-shot fallback when that child is gone), so the builder reads it through
	// the same accessor the SPA path composes from.
	//
	// The warm child returns from StartWatch before it has compiled anything, so
	// its output file is still the empty temp file we created. A static build
	// bakes that stylesheet into a full prerender, so composing the empty file
	// would ship an unstyled site as the FIRST thing the developer sees. The
	// first read waits for the first output instead (bounded — a child that
	// never writes must not hold the server hostage). Waiting at the read, not
	// before the initial build, lets everything that build does before it
	// composes styles overlap Tailwind's startup. SPA mode does NOT wait:
	// styles.css is served straight off disk and the poll recomposes it in place
	// the moment the first output lands, so a wait would only inflate startup.
	if staticBuilder != nil {
		var firstOutput sync.Once
		staticBuilder.SetTailwind(func() (string, error) {
			firstOutput.Do(func() {
				if tw != nil {
					endTailwindOutput := startupProfile.Phase("tailwind first output")
					waitForTailwindOutput(ctx, twOutput, tw.Done(), tailwindFirstOutputWait)
					endTailwindOutput()
				}
			})
			return pl.tailwindCSS()
		})
	}

	// Only now, with stylesChanged assigned, do the watchers on the warm child
	// start: they read it with no synchronization of their own, and starting them
	// here — rather than in the block that created the child, where the hook was
	// still nil — is what orders the assignment above before those reads.
	// watchOutput seeds from the file as it stands, which may not exist yet: the
	// first real write then triggers a recompose. In SPA mode that
	// styles the served CSS; in static mode the recompose waits for the
	// initial build to finish and then finds those bytes already on disk.
	if tw != nil {
		// (a) Update styles whenever the child rewrites its output file.
		work(func() { watchOutput(ctx, twOutput, stylesChanged) })

		// If the child dies unexpectedly, fall back to one-shot so CSS keeps
		// updating rather than silently freezing.
		work(func() {
			<-tw.Done()
			tailwindErr.Close()
			select {
			case <-ctx.Done():
				return // dying because we're shutting down: expected.
			default:
			}
			logWarning(stderr, "tailwind --watch exited (%v); falling back to one-shot rebuilds", tw.Err())
			pl.enableOneShot(absRoot)
			stylesChanged()
		})
	}

	// reportPageError is a page that failed to render after its build landed: the
	// same terminal message and browser overlay a failed build gets. A request and
	// the background render can both hit it, so a repeat is dropped.
	reportPageError := func(err error) {
		message := err.Error()
		if message == srv.currentBuildError() {
			return
		}
		logBuildFailure(stderr, err)
		srv.rememberBuildError(message)
		srv.hub.broadcast(hubMessage{event: buildErrorEvent, payload: message})
	}
	srv.onPageError = reportPageError
	// renderRest finishes the pages the last build left for later (D208).
	renderRest := func() {
		if staticBuilder == nil {
			return
		}
		go func() {
			start := time.Now()
			n, err := staticBuilder.RenderRest()
			if err != nil {
				reportPageError(err)
			} else if n > 0 {
				logInfo(stdout, "rendered the other %d page%s in %s", n, textutil.Plural(n), formatCompactMillis(time.Since(start)))
			}
		}()
	}

	// Initial build: keep serving even if it fails (retry on next change).
	if staticMode {
		logInfo(stdout, "static output — pages render on request, then in the background (no router, plain page loads)")
	}
	built := rebuild(nil, false, startupProfile) == nil

	// Bind synchronously BEFORE the ready banner: a failed bind must surface as a
	// clean error, with no false "ready" line printed and no browser opened on a
	// dead port. A port already in use is not a failure — serve.ListenHost scans upward
	// for a free one — but an exhausted scan still lands here. A session after a
	// config edit takes over the listener that is already open.
	restarted := h.ln != nil
	endServerBind := startupProfile.Phase("server bind")
	err = h.serve(srv.handler(), stderr)
	endServerBind()
	if err != nil {
		return false, fmt.Errorf("dev server: %w", err)
	}

	// Drops bursts that are a metadata-only echo of a rebuild that already ran —
	// the trailing CHTIMES an editor save delivers after a slow rebuild finishes
	// draining events (see changes.go). Genuine successive saves carry different
	// bytes and pass straight through.
	filter := newChangeFilter()

	// configEdited answers a save of puzzle.json: it reports whether the session
	// has to start over. A file that cannot be used leaves the session running on
	// the settings it has, and so does a save that changes none of them.
	configEdited := func() bool {
		text, _ := os.ReadFile(configPath)
		next, err := config.LoadConfig(absRoot)
		if err == nil && opts.Fixtures && next.Output == "static" {
			err = errStaticFixtures
		}
		if err != nil {
			logWarning(stderr, "%v — still running with the settings from before this edit", err)
			return false
		}
		if cfgErr == nil && reflect.DeepEqual(next, cfg) {
			return false
		}
		h.next, h.nextText = &next, text
		return true
	}

	types := newTypeChecker(absRoot, cfg, stdout, stderr)
	defer types.stop()

	watchErr := make(chan error, 1)
	configChanged := make(chan struct{})
	work(func() {
		w, err := newTreeWatcher(watchDirs, configPath)
		if err != nil {
			watchErr <- err
			return
		}
		defer w.Close()
		// A save that landed while this session was starting had no watcher.
		if text, _ := os.ReadFile(configPath); !bytes.Equal(text, configText) && configEdited() {
			close(configChanged)
			return
		}
		watchCtx, endWatch := context.WithCancel(ctx)
		defer endWatch()
		watchErr <- watchLoop(watchCtx, w, watchDirs, configPath, debounceInterval, func(changed []string) {
			rebuildPaths, edited := partitionChanges(changed, configPath)
			if edited && configEdited() {
				// The next session builds everything, these paths included.
				close(configChanged)
				endWatch()
				return
			}
			rebuildPaths = filter.pending(rebuildPaths)
			if len(rebuildPaths) > 0 {
				types.interrupt()
				// settled both arms the echo window (measured from the moment this
				// rebuild stopped draining events) and, on failure, drops what the
				// filter had accepted so re-saving the same bytes retries.
				ok := rebuild(rebuildPaths, true, nil) == nil
				filter.settled(ok)
				if ok {
					types.start(ctx)
					renderRest()
				}
			}
		})
	})

	url, network := serve.Banner(opts.Host, h.port)
	outputStatus := ""
	if staticMode {
		outputStatus = "static (prerendered pages, no router)"
	}
	startupProfile.Report(os.Stderr)
	startupReported = true
	if restarted {
		logRebuild(stdout, "restarted", absRoot, []string{configPath}, time.Since(serveStart))
	} else {
		printReady(stdout, url, network, watchLabel(absRoot, appDir), stylesStatus, outputStatus, time.Since(serveStart), h.quit != nil)
	}
	if built {
		types.start(ctx)
	}
	renderRest()
	if opts.OnReady != nil {
		opts.OnReady()
	}
	if opts.Open {
		openBrowser(url)
	}

	for {
		select {
		case <-h.signals:
			// Leading "\n" moves past the terminal's echoed "^C".
			logShutdown(stdout, true)
			return false, nil
		case <-h.quit:
			// ECHO is off in cbreak mode, so the typed 'q' printed nothing — no
			// leading newline needed here.
			logShutdown(stdout, false)
			return false, nil
		case <-configChanged:
			// Requests wait from here until the next session can answer them.
			h.hold()
			stop(errRestarting)
			return true, nil
		case err := <-h.failed:
			return false, fmt.Errorf("dev server: %w", err)
		case err := <-watchErr:
			if err != nil {
				return false, fmt.Errorf("watcher: %w", err)
			}
			watchErr = nil // ended by a config edit
		}
	}
}

// errStaticFixtures rejects --fixtures alongside a prerendered output (D98).
var errStaticFixtures = fmt.Errorf(
	"puzzle dev --fixtures cannot be combined with output: 'static' in %s — prerender + fixtures interplay is not supported",
	config.ConfigFileName,
)

// server holds the static-server + SSE state. It is constructed by newServer so
// its handler can be driven directly by httptest without a real listener,
// watcher, or build.
type server struct {
	dist string
	// mode is the serving mode from serve: ModeSPA for a default or hybrid
	// project, ModeStatic for `output: 'static'`. It decides both URL resolution
	// and where the live-reload client is injected — a static site has no shell,
	// so every page it serves carries the client.
	mode     string
	hub      *hub
	updates  *updateLog
	proxies  map[string]config.Proxy
	proxyLog io.Writer
	// Unlike the fan-out hub, this is retained state for clients that connect
	// after a failed build or refresh while it remains broken (D92).
	buildErrorMu sync.Mutex
	lastError    string
	// ensurePage renders a static page the build left for later (D208) and
	// returns once it is on disk; nil when nothing is ever left. onPageError
	// hears about one that failed.
	ensurePage  func(ctx context.Context, urlPath string) error
	onPageError func(error)
	// ctx is cancelled on shutdown; SSE handlers watch it so http.Server.Shutdown
	// does not hang on their long-lived streams.
	ctx context.Context
}

func newServer(dist, mode string, ctx context.Context, proxies map[string]config.Proxy) *server {
	h := newHub()
	return &server{dist: dist, mode: mode, hub: h, updates: newUpdateLog(h.broadcast), proxies: proxies, proxyLog: os.Stderr, ctx: ctx}
}

// restarting reports that the session ended for a config edit, not to quit.
func (s *server) restarting() bool {
	return errors.Is(context.Cause(s.ctx), errRestarting)
}

func (s *server) rememberBuildError(message string) {
	s.buildErrorMu.Lock()
	s.lastError = message
	s.buildErrorMu.Unlock()
}

func (s *server) currentBuildError() string {
	s.buildErrorMu.Lock()
	defer s.buildErrorMu.Unlock()
	return s.lastError
}

func (s *server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc(reloadPath, s.serveSSE)
	mux.HandleFunc(updatesPath, s.serveUpdates)

	// Proxy patterns must be registered before the static catch-all so matching
	// backend requests never reach the SPA history fallback. ServeMux treats an
	// exact pattern and its subtree form separately, hence both registrations.
	prefixes := make([]string, 0, len(s.proxies))
	for prefix := range s.proxies {
		prefixes = append(prefixes, prefix)
	}
	sort.Strings(prefixes)
	rootProxied := false
	registered := make(map[string]bool, len(prefixes))
	for _, configuredPrefix := range prefixes {
		prefix := strings.TrimRight(configuredPrefix, "/")
		if prefix == "" {
			prefix = "/"
		}
		// config.LoadConfig rejects both a root proxy and two prefixes that
		// normalize to the same route, so neither shape reaches a real dev run. The
		// guards stay because ServeMux PANICS on an empty or already-registered
		// pattern and nothing on the Serve path recovers: a config the loader never
		// saw must not be able to kill the server with a Go stack trace.
		if registered[prefix] {
			continue
		}
		registered[prefix] = true
		proxy := s.reverseProxy(prefix, s.proxies[configuredPrefix])
		mux.Handle(prefix, proxy)
		if prefix == "/" {
			rootProxied = true
			continue
		}
		mux.Handle(prefix+"/", proxy)
	}
	if !rootProxied {
		mux.HandleFunc("/", s.serveStatic)
	}
	return mux
}

func (s *server) reverseProxy(prefix string, p config.Proxy) http.Handler {
	target, _ := url.Parse(p.Target) // validated by config.LoadConfig
	proxy := httputil.NewSingleHostReverseProxy(target)

	// NewSingleHostReverseProxy normally prepends a path carried by the target
	// URL. dev.proxy has no rewrite semantics, so keep the browser's path and
	// query byte-for-byte while still letting the standard director set the
	// backend scheme, host, and forwarding headers. The Host header stays the
	// browser's unless the entry sets changeOrigin. WebSocket upgrades take this
	// director too.
	director := proxy.Director
	proxy.Director = func(r *http.Request) {
		requestPath, requestRawPath, requestQuery := r.URL.Path, r.URL.RawPath, r.URL.RawQuery
		director(r)
		r.URL.Path, r.URL.RawPath, r.URL.RawQuery = requestPath, requestRawPath, requestQuery
		if p.ChangeOrigin {
			r.Host = target.Host
		}
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, _ error) {
		fmt.Fprintf(s.proxyLog, "proxy %s → %s refused — is the backend running?\n", prefix, p.Target)
		http.Error(w, "puzzle dev: backend unavailable", http.StatusBadGateway)
	}
	return proxy
}

// devCacheControl is sent on every response the dev server builds or serves
// from dist/. http.ServeFile validates with a one-second Last-Modified, so with
// a cache the browser could revalidate app.js as 304 Not Modified after two
// rebuilds inside one second and the reload would run the older bundle. A dev
// server never wants a cached copy, so nothing is stored and nothing is
// revalidated.
const devCacheControl = "no-store"

// serveStatic answers a request against dist/ per the serving mode. serve.Resolve
// owns the URL→file mapping (SPA history fallback vs static clean URLs + a real
// 404); this method only decides how the chosen file is written:
//
//   - the root SPA shell goes through serveIndex, which injects the live-reload
//     client and degrades to the D92 build-error page when the file is missing;
//   - an HTML page is written out directly — verbatim in SPA mode (a nested
//     dist/docs/index.html is a real page, not the shell), with the reload client
//     injected in static mode, where every page is a real page and there is no
//     shell to carry the client;
//   - anything else is streamed by http.ServeFile.
//
// http.ServeFile cannot serve the HTML pages: it 301-redirects any
// ".../index.html" request to ".../" (its documented index-page special case).
func (s *server) serveStatic(w http.ResponseWriter, r *http.Request) {
	res := serve.Resolve(s.dist, s.mode, r.URL.Path)
	if s.mode == serve.ModeStatic && (res.HTML || res.File == "") {
		ctx, cancel := context.WithCancel(r.Context())
		detach := context.AfterFunc(s.ctx, cancel)
		s.updates.waitLanded(ctx)
		detach()
		cancel()
		res = serve.Resolve(s.dist, s.mode, r.URL.Path)
	}
	if res.Status == http.StatusNotFound && s.ensurePage != nil {
		// The session's end stops the render this waits for.
		ctx, cancel := context.WithCancel(r.Context())
		detach := context.AfterFunc(s.ctx, cancel)
		err := s.ensurePage(ctx, r.URL.Path)
		detach()
		cancel()
		if err != nil {
			if s.restarting() {
				// Ask again: the next session answers.
				http.Redirect(w, r, r.URL.RequestURI(), http.StatusTemporaryRedirect)
				return
			}
			s.servePageError(w, r, err)
			return
		}
		res = serve.Resolve(s.dist, s.mode, r.URL.Path)
	}
	switch {
	case res.Shell:
		s.serveIndex(w, r)
	case res.File == "":
		// Static-mode miss with no built 404.html.
		s.serveStaticMiss(w)
	case res.HTML:
		s.serveHTMLFile(w, res.File, res.Status)
	default:
		w.Header().Set("Cache-Control", devCacheControl)
		http.ServeFile(w, r, res.File)
	}
}

// servePageError answers a request for a page that could not be rendered. A page
// with no copy on disk has nothing to fall back to, so the diagnostic is the
// response; its reload client brings the page back after the fix.
func (s *server) servePageError(w http.ResponseWriter, r *http.Request, err error) {
	if r.Context().Err() != nil {
		return // the browser left
	}
	message := err.Error()
	if errors.Is(err, build.ErrPageStale) {
		if current := s.currentBuildError(); current != "" {
			message = current
		}
	} else if s.onPageError != nil {
		s.onPageError(err)
	}
	s.serveBuildErrorShell(w, message)
}

// serveStaticMiss answers a static-mode URL that resolves to no file. A broken
// build is reported the same way the SPA path reports it (D92); otherwise the
// answer is a real 404 — that is what the host would do — but the reload client
// rides along so the page self-heals once the route exists.
func (s *server) serveStaticMiss(w http.ResponseWriter) {
	if message := s.currentBuildError(); message != "" {
		s.serveBuildErrorShell(w, message)
		return
	}
	page := `<!doctype html>
<html>
<head><meta charset="utf-8"><title>404 — not found</title></head>
<body>
<h1>404</h1>
<p>No page was prerendered for this URL. In static output every URL is a file, so
this is what a static host would answer too.</p>
</body>
</html>`
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", devCacheControl)
	w.WriteHeader(http.StatusNotFound)
	_, _ = w.Write(injectReload([]byte(page), s.updates.served()))
}

// serveIndex reads dist/index.html, injects the live-reload client, and writes
// the result. The on-disk file is never modified (keeps dist/ production-clean).
func (s *server) serveIndex(w http.ResponseWriter, r *http.Request) {
	rev := s.updates.served() // before the read: too old only repeats an update
	data, err := os.ReadFile(filepath.Join(s.dist, "index.html"))
	if err != nil {
		if message := s.currentBuildError(); message != "" {
			s.serveBuildErrorShell(w, message)
			return
		}
		// Keep the no-build-error response byte-for-byte identical: callers that
		// genuinely requested a missing dev path still get the existing 404.
		http.Error(w, "puzzle dev: dist/index.html not found (build may have failed)", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", devCacheControl)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(injectReload(data, rev))
}

// serveBuildErrorShell replaces an otherwise-unhelpful missing-index 404 only
// while a build is known to be broken. The injected client makes the 503 page
// self-heal as soon as the next successful rebuild broadcasts reload (D92).
func (s *server) serveBuildErrorShell(w http.ResponseWriter, message string) {
	page := `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Puzzle build error</title>
</head>
<body>
<div id="__puzzle-build-error" style="` + buildErrorStyle + `"><strong>Puzzle build error</strong>

` + html.EscapeString(message) + `</div>
</body>
</html>`
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", devCacheControl)
	w.WriteHeader(http.StatusServiceUnavailable)
	_, _ = w.Write(injectReload([]byte(page), errorPageRev))
}

// serveHTMLFile writes an on-disk .html file with the given status. In SPA mode
// it is verbatim — a nested dist/docs/index.html is a real page and injecting
// into it would be a surprise. In static mode the live-reload client is injected
// (serve-time only; dist/ on disk stays production-clean), because every static
// page is served this way and none of them would otherwise reach the SSE channel
// that drives reload and the D92 error overlay.
func (s *server) serveHTMLFile(w http.ResponseWriter, path string, status int) {
	rev := s.updates.served()
	data, err := os.ReadFile(path)
	if err != nil {
		if s.mode == serve.ModeStatic {
			s.serveStaticMiss(w)
			return
		}
		http.Error(w, "puzzle dev: file not found", http.StatusNotFound)
		return
	}
	if s.mode == serve.ModeStatic {
		data = injectReload(data, rev)
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", devCacheControl)
	w.WriteHeader(status)
	_, _ = w.Write(data)
}

// serveSSE streams typed dev events. It registers a client with the hub and
// blocks until either the client disconnects (r.Context) or the server shuts
// down (s.ctx), so shutdown never hangs on the open stream.
func (s *server) serveSSE(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)

	// Register before reading retained state: a concurrent build transition must
	// reach this client through either replay or the hub, never fall between them
	// (D92). A duplicate is harmless because the later event self-corrects.
	ch := s.hub.add()
	defer s.hub.remove(ch)

	// Flush headers so the EventSource opens immediately.
	fmt.Fprint(w, ": connected\n\n")
	flusher.Flush()

	if message := s.currentBuildError(); message != "" {
		if err := writeSSEFrame(w, hubMessage{event: buildErrorEvent, payload: message}); err != nil {
			return
		}
		flusher.Flush()
	}

	for {
		select {
		case <-s.ctx.Done():
			if s.restarting() {
				// The browser's own wait before it reconnects is seconds long.
				fmt.Fprint(w, "retry: 50\n\n")
				flusher.Flush()
			}
			return
		case <-r.Context().Done():
			return
		case msg := <-ch:
			if err := writeSSEFrame(w, msg); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

// writeSSEFrame is shared by retained-state replay and live hub delivery so a
// multi-line compiler diagnostic always uses identical JSON-safe framing (D92).
func writeSSEFrame(w io.Writer, msg hubMessage) error {
	payload, err := json.Marshal(msg.payload)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", msg.event, payload)
	return err
}

// hub is the dev-event broadcaster: a registry of connected SSE clients. Each
// client owns a buffered (size 1) channel; broadcast stays non-blocking, but a
// newer message replaces any stale pending one so the browser sees the latest
// build state (D92).
type hubMessage struct {
	event   string
	payload string
}

type hub struct {
	mu      sync.Mutex
	clients map[chan hubMessage]struct{}
}

func newHub() *hub {
	return &hub{clients: make(map[chan hubMessage]struct{})}
}

func (h *hub) add() chan hubMessage {
	ch := make(chan hubMessage, 1)
	h.mu.Lock()
	h.clients[ch] = struct{}{}
	h.mu.Unlock()
	return ch
}

func (h *hub) remove(ch chan hubMessage) {
	h.mu.Lock()
	delete(h.clients, ch)
	h.mu.Unlock()
}

func (h *hub) broadcast(msg hubMessage) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.clients {
		select {
		case ch <- msg:
		default:
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- msg:
			default:
			}
		}
	}
}

func (h *hub) clientCount() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

// runWatcher watches every dir in dirs recursively, plus the single configPath
// (via its parent directory, non-recursively), and calls onChange once per
// debounced burst of filesystem events, until ctx is cancelled. File events
// collected during the burst are passed as sorted absolute paths. Only paths
// that fall inside a recursive root OR equal configPath are surfaced — sibling
// root-level noise (package.json, dotfiles, the dist/ tree) is dropped, so an
// unrelated edit never triggers a rebuild. Directories created after startup are
// added to the watch on their Create event, but only when they fall within a
// recursive root — fsnotify does not recurse on its own, and the root's
// non-recursive config watch must not pull the whole project tree in.
// configPath may be "" to disable the config watch entirely.
func runWatcher(ctx context.Context, dirs []string, configPath string, debounce time.Duration, onChange func(changed []string)) error {
	w, err := newTreeWatcher(dirs, configPath)
	if err != nil {
		return err
	}
	defer w.Close()
	return watchLoop(ctx, w, dirs, configPath, debounce, onChange)
}

// newTreeWatcher starts watching what runWatcher describes. Changes made from
// here on are delivered once watchLoop runs.
func newTreeWatcher(dirs []string, configPath string) (*fsnotify.Watcher, error) {
	w, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	for _, d := range dirs {
		if err := addTree(w, d); err != nil {
			w.Close()
			return nil, err
		}
	}
	if configPath != "" {
		// Watch the config file's directory (the project root) NON-recursively so
		// edits and atomic saves to puzzle.json surface; sibling subtrees
		// (dist/, node_modules/) are not pulled in. Non-fatal on failure — the
		// worst case is that a config edit needs a manual restart.
		if err := w.Add(filepath.Dir(configPath)); err != nil {
			logWarning(ui.New(os.Stderr), "watch config dir: %v", err)
		}
	}
	return w, nil
}

func watchLoop(ctx context.Context, w *fsnotify.Watcher, dirs []string, configPath string, debounce time.Duration, onChange func(changed []string)) error {
	// A stopped timer we Reset on each event; it fires once the burst settles.
	timer := time.NewTimer(time.Hour)
	if !timer.Stop() {
		<-timer.C
	}
	changed := make(map[string]struct{})
	extended := false // this burst already waited the full interval

	for {
		select {
		case <-ctx.Done():
			return nil
		case event, ok := <-w.Events:
			if !ok {
				return nil
			}
			// Watch newly-created subdirectories so their contents are seen too —
			// but only under a recursive root, never a bare root-level dir reached
			// via the config watch (that would recursively watch dist/, etc.).
			if event.Op&fsnotify.Create != 0 && withinAnyDir(dirs, event.Name) {
				if info, err := os.Stat(event.Name); err == nil && info.IsDir() {
					_ = addTree(w, event.Name)
				}
			}
			// Any op is a change worth rebuilding on — Chmod included, since a
			// bare `touch` (and some editors' atomic saves) surface only as an
			// attribute change. The debounce coalesces the resulting bursts. Drop
			// events outside every recursive root that are not the config file:
			// they are root-level noise the config watch also delivers.
			if event.Op != 0 && (withinAnyDir(dirs, event.Name) || event.Name == configPath) {
				if !eventIsDir(event.Name) {
					changed[event.Name] = struct{}{}
				}
				if !timer.Stop() {
					select {
					case <-timer.C:
					default:
					}
				}
				wait := debounce
				if len(changed) <= saveBurst && !extended {
					wait = min(wait, saveInterval)
				}
				timer.Reset(wait)
			}
		case err, ok := <-w.Errors:
			if !ok {
				return nil
			}
			logWarning(ui.New(os.Stderr), "watch error: %v", err)
		case <-timer.C:
			paths := make([]string, 0, len(changed))
			for p := range changed {
				paths = append(paths, p)
			}
			sort.Strings(paths)
			// A file that is missing or empty this soon is most likely between the
			// two halves of a save (truncate then write, or rename then create).
			if !extended && slices.ContainsFunc(paths, missingOrEmpty) {
				extended = true
				timer.Reset(debounce)
				continue
			}
			extended = false
			changed = make(map[string]struct{})
			onChange(paths)
		}
	}
}

func missingOrEmpty(path string) bool {
	info, err := os.Stat(path)
	return err != nil || info.Size() == 0
}

func eventIsDir(name string) bool {
	info, err := os.Stat(name)
	return err == nil && info.IsDir()
}

// addTree adds dir and every directory beneath it to the watcher.
func addTree(w *fsnotify.Watcher, dir string) error {
	return filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return w.Add(p)
		}
		return nil
	})
}

// injectReload inserts the live-reload client before the last </body> (or
// appends it when there is no body tag). rev is the revision of the bundle the
// page will load.
func injectReload(html []byte, rev int64) []byte {
	s := string(html)
	script := strings.Replace(reloadScript, revMarker, strconv.FormatInt(rev, 10), 1)
	if i := strings.LastIndex(strings.ToLower(s), "</body>"); i >= 0 {
		return []byte(s[:i] + script + "\n" + s[i:])
	}
	return append(html, []byte("\n"+script+"\n")...)
}

// withinAnyDir reports whether target lies inside any of dirs.
func withinAnyDir(dirs []string, target string) bool {
	for _, d := range dirs {
		if serve.WithinDir(d, target) {
			return true
		}
	}
	return false
}

// partitionChanges splits a debounced change burst into the paths that warrant a
// rebuild and whether puzzle.json itself changed. A config change is not a
// rebuild — a session is built from one reading of the config — so it is reported
// separately (the dev loop starts a new session) and kept out of the rebuild
// set. Known editor/OS junk files are dropped entirely; a burst consisting only of junk schedules no rebuild at all.
func partitionChanges(changed []string, configPath string) (rebuildPaths []string, configChanged bool) {
	for _, p := range changed {
		if configPath != "" && p == configPath {
			configChanged = true
			continue
		}
		if isJunkChange(p) {
			continue
		}
		rebuildPaths = append(rebuildPaths, p)
	}
	return rebuildPaths, configChanged
}

// isJunkChange reports whether a watched path is a file no build could ever
// consume: Finder metadata, or an editor's swap/backup/lock scratch file. Saving
// once in vim produces several of these under app/, and each one used to
// schedule a full rebuild.
//
// This is a DENYLIST of specific known names and patterns, never an allowlist of
// interesting extensions. public/ may contain literally anything — `.htaccess`,
// `_headers`, `_redirects`, `.nojekyll`, `.well-known/*` are all real,
// meaningful inputs — so anything unrecognized must rebuild.
func isJunkChange(path string) bool {
	name := filepath.Base(path)
	switch name {
	case ".DS_Store", "Thumbs.db", "desktop.ini":
		return true
	case "4913":
		// vim writes (and immediately removes) a probe file named 4913 to test
		// whether a directory is writable before saving into it.
		return true
	}
	switch {
	case strings.HasSuffix(name, "~"):
		// vim/emacs/gedit backup copy.
		return true
	case strings.HasPrefix(name, ".#"):
		// emacs lock symlink (.#file.pzl).
		return true
	case strings.HasPrefix(name, "#") && strings.HasSuffix(name, "#"):
		// emacs auto-save (#file.pzl#).
		return true
	case strings.HasSuffix(name, "___jb_tmp___"), strings.HasSuffix(name, "___jb_old___"):
		// JetBrains safe-write scratch files.
		return true
	}
	// vim swap files: file.pzl.swp / .file.pzl.swp and the .swo/.swn/.swx
	// siblings it rolls onto when several are open.
	//
	// The extension alone is not enough to condemn a name — `.swf` and `.swb` are
	// real asset extensions, and public/ may ship anything — so the rest of the
	// name has to look like a swap file too: vim builds one from the WHOLE file
	// name, so what precedes the swap extension still carries the original's own
	// extension (Home.pzl.swp), usually hidden behind a leading dot. A plain
	// player.swf has neither and rebuilds like any other asset.
	if ext := filepath.Ext(name); len(ext) == 4 && strings.HasPrefix(ext, ".sw") {
		if c := ext[3]; c >= 'a' && c <= 'z' {
			stem := strings.TrimSuffix(name, ext)
			return strings.HasPrefix(name, ".") || strings.Contains(stem, ".")
		}
	}
	return false
}

// outputSettle is the quiet time after an event on Tailwind's output before it
// is read: the CLI truncates the file and then writes it.
const outputSettle = 5 * time.Millisecond

// outputPollInterval backs the output events up, for a filesystem that delivers
// none.
const outputPollInterval = time.Second

// stylesheetPath is the URL path of the composed stylesheet.
const stylesheetPath = "/styles.css"

// tailwindFirstOutputWait bounds how long the initial static build waits for the warm
// child's first compile. It is generous because it is only ever paid in full by
// a Tailwind that produces nothing at all — a working one lands in a few hundred
// milliseconds and the wait ends the moment it does.
const tailwindFirstOutputWait = 5 * time.Second

// tailwindFirstOutputPoll is fine-grained: this wait
// is on the startup path, so the cost of noticing late is a delayed banner.
const tailwindFirstOutputPoll = 25 * time.Millisecond

// waitForTailwindOutput blocks until path has content, the child exits, the
// context is cancelled, or limit elapses — whichever comes first. StartWatch
// returns before the CLI has compiled anything, so without this the first build
// composes the empty file we created for it.
func waitForTailwindOutput(ctx context.Context, path string, done <-chan struct{}, limit time.Duration) {
	if path == "" {
		return
	}
	deadline := time.NewTimer(limit)
	defer deadline.Stop()
	ticker := time.NewTicker(tailwindFirstOutputPoll)
	defer ticker.Stop()
	for {
		if info, err := os.Stat(path); err == nil && info.Size() > 0 {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-done:
			// The child died without ever writing; the death watcher installs the
			// one-shot fallback, and there is nothing to wait for.
			return
		case <-deadline.C:
			return
		case <-ticker.C:
		}
	}
}

// pipeline (re)composes dist/styles.css from the Tailwind layer and the
// collected <style> blocks. The Tailwind layer comes from the warm watcher's
// private output file; if that path is unavailable (watcher failed to start or
// died) it falls back to running the CLI one-shot, so styles never silently
// freeze (D27). Composition may be invoked concurrently (rebuild, the output
// poll, the death fallback); writeMu serializes the file write.
type pipeline struct {
	dist         string
	twOutputPath string        // private Tailwind output file; "" when no warm watcher
	collectedCSS func() string // WatchBuilder.CSS; nil only in the full-fallback path

	mu      sync.Mutex
	oneShot func() (string, error) // set when the warm watcher is unavailable/dead
	writeMu sync.Mutex
	// ready prevents a Tailwind callback from publishing CSS before the first
	// successful browser bundle.
	ready bool
	// lastWritten is the sha256 of the bytes recompose last put on disk, guarded
	// by writeMu. One .pzl edit reaches recompose TWICE — once from the rebuild
	// and once from the Tailwind output poll a moment later — and in the common
	// case (a template edit with no new utility classes) both compose the same
	// stylesheet. Comparing before writing collapses the pair into a single
	// atomic write + rename against the file the dev server is serving, with no
	// timer to tune and no window in which styles.css is momentarily stale.
	lastWritten [32]byte
	haveWritten bool
}

func (p *pipeline) commitBuild() {
	p.writeMu.Lock()
	defer p.writeMu.Unlock()
	p.ready = true
}

// enableOneShot switches the pipeline to run the Tailwind CLI once per
// composition (the D26 path) — used when the warm watcher can't be started or
// has died.
func (p *pipeline) enableOneShot(appRoot string) {
	input := styles.DefaultInput(appRoot)
	p.mu.Lock()
	defer p.mu.Unlock()
	p.oneShot = func() (string, error) {
		return styles.NpxRunner{}.Run(styles.RunOptions{AppRoot: appRoot, Input: input, Production: false})
	}
}

// tailwindCSS returns the current Tailwind layer: the one-shot output when in
// fallback mode, else the warm watcher's private file (empty until it first
// writes), else "" when Tailwind is not enabled.
func (p *pipeline) tailwindCSS() (string, error) {
	p.mu.Lock()
	oneShot := p.oneShot
	p.mu.Unlock()
	if oneShot != nil {
		return oneShot()
	}
	if p.twOutputPath == "" {
		return "", nil
	}
	data, err := os.ReadFile(p.twOutputPath)
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil // not generated yet; the poll recomposes once it lands.
		}
		return "", err
	}
	return string(data), nil
}

// recompose writes dist/styles.css = Tailwind layer + collected <style>, unless
// that is byte-for-byte what it already wrote, and reports whether it did.
func (p *pipeline) recompose() (bool, error) {
	p.writeMu.Lock()
	defer p.writeMu.Unlock()
	if !p.ready {
		return false, nil
	}
	tw, err := p.tailwindCSS()
	if err != nil {
		return false, fmt.Errorf("tailwind styles: %w", err)
	}
	var collected string
	if p.collectedCSS != nil {
		collected = p.collectedCSS()
	}
	final := styles.Compose(tw, collected)
	sum := sha256.Sum256([]byte(final))
	target := filepath.Join(p.dist, "styles.css")
	// The dedupe is a claim about the FILE, not about the bytes we last handed to
	// the filesystem: something outside the dev loop (a `git clean`, a stray rm)
	// can remove it, and then skipping the write would 404 every reload until the
	// session is restarted. Confirm it is still there before honoring the memo.
	if p.haveWritten && p.lastWritten == sum && fsutil.FileExists(target) {
		return false, nil
	}
	// Atomic write: the dev server may be serving dist/styles.css concurrently, so
	// an in-place truncate-then-write could hand a client a truncated file.
	if err := fsutil.WriteFileAtomic(target, []byte(final), 0o644); err != nil {
		return false, err
	}
	p.lastWritten, p.haveWritten = sum, true
	return true, nil
}

// watchOutput calls onChange whenever the file at path has new content, until ctx
// is done. It watches the file's directory rather than the file, so replacing
// the file atomically does not end the watch, and it waits for the writes to
// settle. An empty file is a write in progress and is never reported. It seeds
// from the file's state at start, so only the child's own writes fire.
func watchOutput(ctx context.Context, path string, onChange func()) {
	var lastMod time.Time
	var lastSize int64
	stat := func() (changed bool) {
		info, err := os.Stat(path)
		if err != nil || info.Size() == 0 {
			return false
		}
		changed = !info.ModTime().Equal(lastMod) || info.Size() != lastSize
		lastMod, lastSize = info.ModTime(), info.Size()
		return changed
	}

	// Nil channels when the watch cannot be set up: the poll still delivers.
	var events chan fsnotify.Event
	var watchErrors chan error
	if w, err := fsnotify.NewWatcher(); err == nil {
		defer w.Close()
		if w.Add(filepath.Dir(path)) == nil {
			events, watchErrors = w.Events, w.Errors
		}
	}
	stat()

	ticker := time.NewTicker(outputPollInterval)
	defer ticker.Stop()
	settle := time.NewTimer(time.Hour)
	defer settle.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-events:
			settle.Reset(outputSettle)
		case <-watchErrors:
			settle.Reset(outputSettle)
		case <-settle.C:
			if stat() {
				onChange()
			}
		case <-ticker.C:
			if stat() {
				onChange()
			}
		}
	}
}

func printReady(p *ui.Printer, url string, network []string, watching, stylesText, outputText string, elapsed time.Duration, showQuitHint bool) {
	fmt.Fprintln(os.Stdout)
	fmt.Fprintf(
		os.Stdout,
		"  %s %s  ready in %s\n\n",
		p.Bold(p.Magenta("⬢ Puzzle")),
		p.Dim("v"+version.Version),
		p.Bold(formatReadyMillis(elapsed)),
	)
	printInfoLine(p, "Local:", p.Cyan(url))
	for _, u := range network {
		printInfoLine(p, "Network:", p.Cyan(u))
	}
	printInfoLine(p, "Watching:", p.Dim(watching))
	if stylesText != "" {
		printInfoLine(p, "Styles:", p.Dim(stylesText))
	}
	if outputText != "" {
		printInfoLine(p, "Output:", p.Dim(outputText))
	}
	// Only advertise 'q' when the key listener is actually active (a real TTY).
	if showQuitHint {
		fmt.Fprintf(os.Stdout, "\n  %s\n", p.Dim("press q to quit"))
	}
	fmt.Fprintln(os.Stdout)
}

// logShutdown prints the "shutting down…" line. leadingNewline is true for the
// signal path (moves past the terminal's echoed "^C") and false for the 'q'
// path (nothing was echoed in cbreak mode).
func logShutdown(p *ui.Printer, leadingNewline bool) {
	prefix := ""
	if leadingNewline {
		prefix = "\n"
	}
	fmt.Fprintf(os.Stdout, "%s%s %s %s\n", prefix, p.Dim(ui.Clock()), p.Bold(p.Cyan("[puzzle]")), p.Dim("shutting down…"))
}

func printInfoLine(p *ui.Printer, label, value string) {
	spacing := 11 - len(label)
	if spacing < 1 {
		spacing = 1
	}
	fmt.Fprintf(os.Stdout, "  %s  %s%s%s\n", p.Green("➜"), p.Bold(label), strings.Repeat(" ", spacing), value)
}

func logRebuild(p *ui.Printer, verb, root string, changed []string, elapsed time.Duration) {
	msg := p.Green(verb + " in " + formatCompactMillis(elapsed))
	if summary := changedSummary(root, changed); summary != "" {
		msg += "  " + p.Dim(summary)
	}
	fmt.Fprintf(os.Stdout, "%s %s %s\n", p.Dim(ui.Clock()), p.Bold(p.Cyan("[puzzle]")), msg)
}

func logBuildFailure(p *ui.Printer, err error) {
	fmt.Fprintf(
		os.Stderr,
		"%s %s %s\n%v\n",
		p.Dim(ui.Clock()),
		p.Bold(p.Cyan("[puzzle]")),
		p.Bold(p.Red("✘ build failed")),
		err,
	)
}

// configFallbackWarning is the message printed when puzzle.json is present
// but fails to load. Dev keeps serving from the zero Config — a broken config
// must never stop the loop — but that Config drops EVERY key the file would have
// carried, not just styles. dev.proxy is the one that misleads: with no proxy
// registered the SPA history fallback answers /api/* with index.html, so the app
// reports a JSON parse error on "<!doctype html>" with nothing tying it back to
// the config. The losses are named so cause and effect connect.
//
// LoadConfig returns no error when there is no config file at all, so a
// zero-config app never sees this warning.
func configFallbackWarning(err error) string {
	return fmt.Sprintf(
		"%v — continuing with defaults: no Tailwind pipeline, no env values and no dev.proxy (proxied paths will fall through to the SPA shell); fix the config and save it",
		err,
	)
}

// logInfo prints a dimmed status line in the rebuild-line style — used for facts
// about the loop itself (the static-output notice), not for build results.
func logInfo(p *ui.Printer, format string, args ...any) {
	fmt.Fprintf(
		os.Stdout,
		"%s %s %s\n",
		p.Dim(ui.Clock()),
		p.Bold(p.Cyan("[puzzle]")),
		p.Dim(fmt.Sprintf(format, args...)),
	)
}

func logWarning(p *ui.Printer, format string, args ...any) {
	fmt.Fprintf(
		os.Stderr,
		"%s %s %s\n",
		p.Dim(ui.Clock()),
		p.Bold(p.Cyan("[puzzle]")),
		p.Yellow(fmt.Sprintf(format, args...)),
	)
}

func newTailwindStderr(p *ui.Printer) io.WriteCloser {
	return ui.NewLineWriter(os.Stderr, func(line string) (string, bool) {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" ||
			strings.HasPrefix(trimmed, "≈ tailwindcss") ||
			strings.HasPrefix(trimmed, "Done in") ||
			strings.HasPrefix(trimmed, "Rebuilding") {
			return "", false
		}
		return fmt.Sprintf("%s %s %s", p.Dim(ui.Clock()), p.Bold(p.Yellow("[tailwind]")), strings.TrimRight(line, "\r")), true
	})
}

func watchLabel(root, appDir string) string {
	rel, err := filepath.Rel(root, appDir)
	if err != nil || rel == "." {
		rel = filepath.Base(appDir)
	}
	rel = filepath.ToSlash(rel)
	if !strings.HasSuffix(rel, "/") {
		rel += "/"
	}
	return rel
}

func changedSummary(root string, changed []string) string {
	if len(changed) == 0 {
		return ""
	}
	if len(changed) >= 3 {
		return fmt.Sprintf("%d files changed", len(changed))
	}
	rel := make([]string, 0, len(changed))
	for _, name := range changed {
		p, err := filepath.Rel(root, name)
		if err != nil {
			p = name
		}
		rel = append(rel, filepath.ToSlash(p))
	}
	return strings.Join(rel, ", ")
}

func resolveTailwindName(root string) string {
	if cli, ok := styles.ResolveCLI(root); ok {
		return cli.Name
	}
	return "Tailwind"
}

func tailwindStatus(name string, watch bool) string {
	base := name
	lower := strings.ToLower(name)
	switch {
	case strings.Contains(lower, "tailwind v4"):
		base = "Tailwind v4"
	case strings.Contains(lower, "tailwind v3"):
		base = "Tailwind v3"
	}
	if watch {
		if base == name {
			return name
		}
		return base + " --watch"
	}
	return base + " (one-shot per rebuild)"
}

func formatReadyMillis(d time.Duration) string {
	return fmt.Sprintf("%d ms", d.Round(time.Millisecond).Milliseconds())
}

func formatCompactMillis(d time.Duration) string {
	return fmt.Sprintf("%dms", d.Round(time.Millisecond).Milliseconds())
}

// openBrowser best-effort launches url in the default browser. Failures are
// silent — opening a browser is a convenience, never required.
func openBrowser(url string) {
	var cmd string
	var args []string
	switch runtime.GOOS {
	case "darwin":
		cmd = "open"
	case "windows":
		cmd = "rundll32"
		args = []string{"url.dll,FileProtocolHandler"}
	default:
		cmd = "xdg-open"
	}
	_ = exec.Command(cmd, append(args, url)...).Start()
}
