// Hybrid (SSG) output for `puzzle build --hybrid` (or `output: 'hybrid'` in
// puzzle.config.js) — the prerender + SPA-takeover mode formerly spelled
// 'static'. The Go compiler needs no new parser/codegen work — compiled .pzl
// output is already pure ViewNode-tree data — so this is entirely a downstream
// step: bundle a SECOND, node-platform esbuild pass whose entry imports the
// app's default export plus the SSG runtime, run it under node to emit one
// index.html per static route into the staging dir, then hand back a summary. It
// slots into Build() after copyPublic and before the staging→dist swap, so a
// prerender failure discards staging and leaves the last good dist/ exactly as
// it was (the same atomic-swap guarantee compile failures already get).
//
// The true static-pages mode (`--static` / `output: 'static'`, D81) lives in
// prerender_pages.go and reuses the shared bundle/exec helpers here.
package build

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/evanw/esbuild/pkg/api"
	"github.com/magic-spells/puzzle/compiler/internal/fsutil"
	"github.com/magic-spells/puzzle/compiler/internal/plugin"
	"github.com/magic-spells/puzzle/compiler/internal/ui"
	"github.com/magic-spells/puzzle/packages/puzzle-lang/textutil"
)

// prerenderSentinel prefixes the JSON summary the prerender entry writes to
// stdout as its LAST output. As with the config loader (config.go), user code
// (models, data()) may console.log freely, so the payload cannot be the whole of
// stdout — Go reads only the text after the sentinel's LAST occurrence.
const prerenderSentinel = "__PUZZLE_SSG_JSON__"

// prerenderTimeout bounds the node prerender run. It is generous relative to the
// config load: prerendering awaits each route's data(), which may hit the network
// or seed a store, so a hung route past this deadline is killed and reported.
const prerenderTimeout = 120 * time.Second

// prerenderDir is the staging subdirectory that holds the generated prerender
// bundle. It is deleted before the staging→dist swap so it never ships in dist/.
const prerenderDir = ".puzzle-prerender"

// checkPrerenderScratchCollision rejects a public/ asset that copyPublic already
// materialized at staging/.puzzle-prerender. Both prerender modes use that path
// as scratch and os.RemoveAll it before the swap, so without this guard a
// public/.puzzle-prerender/ subtree would be silently consumed and deleted while
// the build reported success. ValidatePublic cannot catch it: it only compares
// ROOT-LEVEL FILE names against the compiler's own output names and skips
// directories outright.
//
// The check reads the post-copyPublic STAGING state rather than the app tree, so
// neither the app/public vs flat public/ resolution nor a file-instead-of-dir
// spelling can dodge it. label names the mode in the error, as elsewhere in this
// file.
func checkPrerenderScratchCollision(absRoot, staging, label string) error {
	scratch := filepath.Join(staging, prerenderDir)
	if !dirExists(scratch) && !fsutil.FileExists(scratch) {
		return nil
	}
	// Name the user's file where it can be resolved; the staging copy is a temp
	// path that is gone by the time the error is read.
	source := prerenderDir
	if pub := PublicDir(absRoot); pub != "" {
		if rel, err := filepath.Rel(absRoot, filepath.Join(pub, prerenderDir)); err == nil {
			source = filepath.ToSlash(rel)
		}
	}
	return fmt.Errorf(
		"puzzle build %s: public asset %s would be consumed by the prerender step "+
			"(%s is a reserved output name); rename or remove it",
		label, source, prerenderDir,
	)
}

// checkStaticReserved runs static mode's reserved-output guards against the
// post-copyPublic staging tree: a public asset at _puzzle would be clobbered by
// the per-page bundles, and one at .puzzle-prerender consumed by the prerender
// step.
func checkStaticReserved(absRoot, staging string) error {
	if pagesOut := filepath.Join(staging, staticPagesDir); dirExists(pagesOut) || fsutil.FileExists(pagesOut) {
		return fmt.Errorf(
			"public asset would overwrite compiler output dist/%s (a reserved output name in static mode); rename or remove it",
			staticPagesDir,
		)
	}
	return checkPrerenderScratchCollision(absRoot, staging, "--static")
}

// ssgSummary mirrors the JSON the SSG runtime's prerenderToDir prints after the
// sentinel: the files written and any advisory warnings (a skipped route is
// one). The output file path lets the build compare each route output with the
// public assets copied into staging before the prerender pass.
type ssgSummary struct {
	Written []struct {
		Path string `json:"path"`
		File string `json:"file"`
		// false for a `prerender: false` route — the plain SPA shell was written
		// at its path instead of rendered markup (an SPA island, SPEC §36).
		Prerender bool `json:"prerender"`
	} `json:"written"`
	Warnings []string `json:"warnings"`
}

// prerenderHybrid bundles and runs the hybrid prerender step against the app
// rooted at absRoot, writing per-route index.html files into staging (the temp
// build dir before the atomic swap). staging/index.html is the SPA shell
// copyPublic just produced — it is the injection template. On any failure the
// returned error surfaces node's stderr/stdout and staging is discarded by
// Build's defer, so the previous dist/ is untouched. appEntry is the entry
// Build resolved (ResolveEntry); the generated module imports it by path.
//
// site is the config's `site` origin (D177), handed to prerenderToDir as its
// `site` option when set (prerenderSiteOption).
func prerenderHybrid(absRoot, appEntry, staging, site string, publicFiles map[string]bool, quiet bool, pc *passContext) error {
	// A public/ asset copied to staging/.puzzle-prerender would be overwritten by
	// the prerender bundle and then deleted with it — reject it before any of that
	// happens. copyPublic has already run, so the collision is observable here.
	if err := checkPrerenderScratchCollision(absRoot, staging, "--hybrid"); err != nil {
		return err
	}

	stdin, err := hybridPrerenderStdin(appEntry, site)
	if err != nil {
		return err
	}

	outfile := filepath.Join(staging, prerenderDir, "prerender.mjs")
	if err := bundlePrerenderEntry(absRoot, stdin, outfile, "--hybrid", pc); err != nil {
		return err
	}

	payload, err := runPrerender(context.Background(), outfile, staging, filepath.Join(staging, "index.html"), "--hybrid")
	if err != nil {
		return err
	}
	var summary ssgSummary
	if err := json.Unmarshal([]byte(payload), &summary); err != nil {
		return fmt.Errorf("puzzle build --hybrid: prerender summary was not readable JSON: %w", err)
	}
	owners := publicOwnership(publicFiles)
	for _, page := range summary.Written {
		if err := checkPrerenderCollision(absRoot, staging, owners, page.Path, page.File); err != nil {
			return err
		}
	}

	printPrerenderSummary(summary, quiet)

	// Drop the prerender bundle before the swap so it never ships in dist/.
	if err := os.RemoveAll(filepath.Join(staging, prerenderDir)); err != nil {
		return fmt.Errorf("puzzle build --hybrid: cleaning %s: %w", prerenderDir, err)
	}
	return nil
}

// hybridPrerenderStdin is the generated prerender entry (the SSG contract):
// import the app's default export + prerenderToDir, run it against the
// outDir/shellPath passed on argv in the 'hybrid' mode (passed explicitly so the
// JS side is unambiguous — it is also the JS default), and print the JSON
// summary behind the sentinel. The app entry path is JSON-encoded so a root with
// spaces/quotes stays a valid JS string literal. site rides along as in
// staticPrerenderStdin.
func hybridPrerenderStdin(appEntry, site string) (string, error) {
	entry, err := json.Marshal(filepath.ToSlash(appEntry))
	if err != nil {
		return "", fmt.Errorf("encoding prerender entry path: %w", err)
	}
	siteOption, err := prerenderSiteOption(site)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf(
		"import app from %s;\n"+
			"import { prerenderToDir } from '@magic-spells/puzzle/ssg';\n"+
			"const summary = await prerenderToDir(app?.config ?? app, { outDir: process.argv[2], shellPath: process.argv[3], mode: 'hybrid'%s });\n"+
			// created() may leave a live handle (SSG never runs destroyed(), SPEC
			// §36), so exit rather than wait for the loop to drain — in the write
			// callback, because exiting before the pipe flushes truncates the JSON.
			"process.stdout.write('\\n%s' + JSON.stringify(summary), () => process.exit(0));\n",
		string(entry), siteOption, prerenderSentinel,
	), nil
}

// publicOwnership folds copyPublic's result into the lookup the collision check
// needs: folded dist-relative path → the asset's ORIGINAL spelling. Output
// ownership is case-insensitive — on the case-insensitive filesystems macOS and
// Windows default to, public/404.HTML and a catch-all route's generated 404.html
// are the same dist file — while the error must still name the file the user
// wrote. copyPublic's own map keeps original case; the watch path mirrors
// deletions from it.
func publicOwnership(publicFiles map[string]bool) map[string]string {
	owners := make(map[string]string, len(publicFiles))
	for rel := range publicFiles {
		fold := strings.ToLower(rel)
		// Two spellings of one folded path can coexist only on a case-SENSITIVE
		// filesystem; pick deterministically so the error text is stable.
		if prev, ok := owners[fold]; !ok || rel < prev {
			owners[fold] = rel
		}
	}
	return owners
}

// checkPrerenderCollision rejects a route output owned by public/. The root
// route is the one intentional overlap: it consumes the copied index.html as
// its shell and writes the rendered page back to that same path.
func checkPrerenderCollision(absRoot, staging string, publicOwners map[string]string, routePath, outputFile string) error {
	rel, err := filepath.Rel(staging, outputFile)
	if err != nil {
		return fmt.Errorf("checking prerender output %s: %w", outputFile, err)
	}
	rel = filepath.ToSlash(rel)
	if routePath == "/" && rel == "index.html" {
		return nil
	}
	owner, ok := publicOwners[strings.ToLower(rel)]
	if !ok {
		return nil
	}

	publicPath, err := filepath.Rel(absRoot, filepath.Join(PublicDir(absRoot), filepath.FromSlash(owner)))
	if err != nil {
		return fmt.Errorf("resolving public asset for prerender output %s: %w", outputFile, err)
	}
	return fmt.Errorf(
		"[puzzle] prerendered route %q would overwrite public asset %s\n"+
			"at dist/%s; rename the public asset or remove the route output",
		routePath, filepath.ToSlash(publicPath), rel,
	)
}

// bundlePrerenderEntry runs the node-platform esbuild pass over the generated
// stdin entry, writing the runnable bundle to outfile. It mirrors the main
// bundle's .pzl plugin + runtime aliasing (the '@' app alias plus the in-repo
// @magic-spells/puzzle + /ssg + /static aliases) so views/layouts compile the
// same way. label names the mode in a bundle-failure error. The CSS the fresh
// plugin collects is discarded — styles.css was already composed by the main
// pass; this pass exists only to run the app under node.
func bundlePrerenderEntry(absRoot, stdin, outfile, label string, pc *passContext) error {
	buildOpts := prerenderBundleOptions(absRoot, stdin, outfile, pc.plugin(absRoot), pc.env)

	result := api.Build(buildOpts)
	if len(result.Errors) > 0 {
		return formatBuildErrors("puzzle build "+label+": prerender bundle failed", result.Errors)
	}
	return nil
}

// prerenderBundleOptions assembles the node-platform pass's BuildOptions. It is
// split out from bundlePrerenderEntry so the static dev builder can hold the
// same pass open as a persistent api.Context and never risk drifting from what
// a one-shot build compiles.
func prerenderBundleOptions(absRoot, stdin, outfile string, pl *plugin.Plugin, env map[string]json.RawMessage) api.BuildOptions {
	buildOpts := api.BuildOptions{
		Stdin: &api.StdinOptions{
			Contents:   stdin,
			ResolveDir: absRoot,
			Loader:     api.LoaderJS,
			Sourcefile: "puzzle-prerender-entry.js",
		},
		Bundle:   true,
		Outfile:  outfile,
		Write:    true,
		Platform: api.PlatformNode, // runs under node, not the browser
		Format:   api.FormatESModule,
		Target:   api.ES2022,
		// Linked sourcemap so `node --enable-source-maps` maps a data()/model
		// throw back to the user's .pzl/.js. The .map sits beside the bundle in
		// .puzzle-prerender/ and goes with it; an inline map would make node
		// parse tens of MB of base64 on every render run.
		Sourcemap: api.SourceMapLinked,
		// Build-time render: the runtime's dev-only HMR machinery folds away, and
		// so does the router's takeover path — this bundle GENERATES the
		// prerendered markup under node and never adopts it. It pulls in
		// router.js only for route-shape validation and segment-regex compilation
		// (ssg/index.js constructs an unstarted memory Router); nothing here
		// navigates into a container.
		Define:   bundleDefines(pl, bundleFlags{Env: env, Dev: false, Takeover: false}),
		Plugins:  []api.Plugin{pl.ESBuild()},
		LogLevel: api.LogLevelSilent,
	}
	configureRuntime(absRoot, &buildOpts, pl)
	return buildOpts
}

// runPrerender executes the bundled prerender entry under node, passing the
// staging dir (outDir) and the SPA shell (shellPath) on argv, and
// returns the raw JSON summary that rides the stdout sentinel (the caller
// unmarshals it into the mode's summary shape). A non-zero exit or a missing
// sentinel fails the build with node's stderr/stdout surfaced. label names the
// mode in error text. It follows the node-execution + sentinel-parsing pattern
// of config.readConfigViaNode.
//
// extra carries any further argv the generated entry understands — today only
// the static dev builder's D155 route filter, a JSON array of route paths at
// argv[4]. A one-shot build passes none.
func runPrerender(ctx context.Context, entryFile, staging, shellPath, label string, extra ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, prerenderTimeout)
	defer cancel()

	args := append([]string{"--enable-source-maps", entryFile, staging, shellPath}, extra...)
	cmd := exec.CommandContext(ctx, "node", args...)

	var stdout, stderr strings.Builder
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		if errors.Is(err, exec.ErrNotFound) {
			return "", fmt.Errorf(
				"puzzle build %s requires Node.js but `node` was not found on PATH", label,
			)
		}
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return "", fmt.Errorf(
				"puzzle build %s: prerendering timed out after %s — check for a data() that never resolves in a route",
				label, prerenderTimeout,
			)
		}
		return "", fmt.Errorf(
			"puzzle build %s: prerender failed:\n%s",
			label, prerenderDetail(stderr.String(), stdout.String(), err),
		)
	}

	out := stdout.String()
	idx := strings.LastIndex(out, prerenderSentinel)
	if idx < 0 {
		return "", fmt.Errorf(
			"puzzle build %s: prerender produced no summary (missing %s sentinel)\n%s",
			label, prerenderSentinel, prerenderDetail(stderr.String(), out, nil),
		)
	}
	return strings.TrimSpace(out[idx+len(prerenderSentinel):]), nil
}

// prerenderDetail picks the most useful diagnostic to surface: node's stderr,
// else its stdout, else the raw exec error.
func prerenderDetail(stderr, stdout string, err error) string {
	if msg := strings.TrimSpace(stderr); msg != "" {
		return msg
	}
	if msg := strings.TrimSpace(stdout); msg != "" {
		return msg
	}
	if err != nil {
		return err.Error()
	}
	return "(no output)"
}

// printPrerenderSummary reports the prerender result to stdout in the style of
// the build summary: a header with the page count, then each warning as a
// yellow line — every skipped route carries one. It degrades cleanly on a
// non-TTY (the ui.Printer no-ops color). quiet (`puzzle build -q`) drops the
// header; the warning lines always print.
func printPrerenderSummary(s ssgSummary, quiet bool) {
	prerendered := 0
	for _, w := range s.Written {
		if w.Prerender {
			prerendered++
		}
	}
	shells := len(s.Written) - prerendered

	out := ui.New(os.Stdout)
	if !quiet {
		detail := fmt.Sprintf("· %d page%s prerendered", prerendered, textutil.Plural(prerendered))
		if shells > 0 {
			// `prerender: false` islands get the plain SPA shell — written, not rendered.
			detail += fmt.Sprintf(" (+%d SPA shell%s)", shells, textutil.Plural(shells))
		}
		fmt.Fprintln(os.Stdout)
		fmt.Fprintf(os.Stdout, "  %s %s\n",
			out.Cyan(out.Bold("puzzle build · hybrid")),
			out.Dim(detail),
		)
	}
	for _, w := range s.Warnings {
		fmt.Fprintf(os.Stdout, "  %s %s\n", out.Yellow("!"), w)
	}
}
