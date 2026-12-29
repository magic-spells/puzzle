// Package codegen turns a parsed .pzl template (constellation/doc/DOC-COMPILER-DESIGN.md, "The lane" step 1) into
// the generated JS module — the user's <script> emitted VERBATIM plus an
// injected runtime import and an appended `Name.prototype.render = function
// () {…}` (constellation/doc/DOC-COMPILER-DESIGN.md, "The lane" step 2). The correctness
// anchor is the Phase 1 hand-written fixture
// tests/fixtures/todos/Home.compiled.js (FILE-TESTS-FIXTURES-TODOS-HOME-COMPILED): this codegen reproduces its
// render function mechanically.
//
// Formatting is byte-exact against the fixture; the golden-file harness
// (golden_test.go) is a byte-compare. The idioms are documented inline where
// they are emitted.
//
// # Whitespace / text policy (D168, the core rule of D173 V10)
//
// Applied to template Text nodes only (never to attribute values, which keep
// their bytes). For each Text node:
//   - collapse every run of ASCII whitespace to a single space;
//   - strip the leading space if the original leading whitespace run contained
//     a newline (i.e. it was source indentation); strip the trailing space
//     likewise;
//   - if the result is empty, drop the node.
//
// Consecutive Text/Interpolation siblings coalesce into ONE text vnode whose
// value is the `+`-concatenation of quoted literals and shared display-coercion
// calls.
//
// Stripping is a PARENT-EDGE rule. A stripped edge gets exactly one space back
// whenever it borders anything other than the parent's edge:
//   - another member of the same run (an interpolation, or a text segment
//     across a dropped whitespace-only node): `{ first }\n{ last }` renders
//     "John Doe";
//   - a sibling element, component, marker, portal, snippet or {#svg}:
//     `tokens —\n<code>a</code>,\n<code>b</code>\nand more` renders
//     "tokens — a, b and more", as a browser renders the same markup;
//   - a sibling control-flow block ({#if}, {#for}, {#case}): the space lands
//     outside the block, so it renders whether or not the branch does.
//
// A run edge that is the first or last child of its parent (an element, a
// component's children, a marker fallback, a snippet body, or a control
// block's own body) keeps the strip: it is indentation. Whitespace-only text
// with a newline between two non-text siblings drops entirely, so stacked
// buttons and stacked conditionals get no gap. Nothing is invented where the
// source had no whitespace: `{ a }{ b }` and `<b>x</b>{ y }` stay adjacent.
//
// A <pre> or <textarea> body is preserved exactly: every Text node in its
// subtree is emitted byte for byte, whitespace-only nodes included, except the
// one newline directly after the start tag, which HTML's parser drops too. A
// {#for} body's own children still drop their whitespace there, because a loop
// body is a single root element and cannot hold text.
package codegen

import (
	"fmt"
	"hash/fnv"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/magic-spells/puzzle/packages/puzzle-lang/expr"
	"github.com/magic-spells/puzzle/packages/puzzle-lang/parser"
)

// ScopeID derives the stable per-file scope id for <style scoped> (v1.27, D59):
// `pzl-` + 8 lowercase hex chars of FNV-1a-32 over the compiler-relative,
// forward-slash-normalized source path. It is the SINGLE source of the id — both
// the codegen root stamp (data-<id>) and the esbuild plugin's @scope CSS wrapper
// call this so the attribute and the rule always agree. Path-derived, so it is
// byte-stable across machines (golden reproducibility) and only changes when the
// .pzl is renamed (the stamp and CSS move together in the same build, D59).
func ScopeID(filename string) string {
	// Normalize separators explicitly (not just filepath.ToSlash, which is a
	// no-op off Windows) so a path is hashed identically regardless of the build
	// OS — the id must be byte-stable across machines.
	norm := strings.ReplaceAll(filepath.ToSlash(filename), "\\", "/")
	h := fnv.New32a()
	h.Write([]byte(norm))
	return fmt.Sprintf("pzl-%08x", h.Sum32())
}

// ScopedCSS wraps a <style scoped> body in the native @scope rule keyed by
// ScopeID(filename) — the same id the root stamp uses, so the rule and the
// data-<scopeId> attribute always agree. It is the SINGLE source of the wrapper
// text: the esbuild plugin emits it during a real build, and cmd/pzl-wasm emits
// it for the playground, which has no build pipeline to run.
func ScopedCSS(filename, styles string) string {
	return "@scope ([data-" + ScopeID(filename) + "]) {\n" + styles + "\n}"
}

// EmissionMode selects the render root shape (D20).
type EmissionMode int

const (
	// ModeView emits a real <puzzle-view> root element carrying the template's
	// attributes — for files under app/views/** and app/layouts/**.
	ModeView EmissionMode = iota
	// ModeComponent renders inline: the render() returns the template's single
	// root element with no wrapper, and attributes on <puzzle-view> are an error.
	ModeComponent
)

// Options configure a compile.
type Options struct {
	Filename string
	Mode     EmissionMode

	// ModulePath is the app-root-relative, forward-slashed path of the source
	// .pzl (e.g. "app/views/Home.pzl"), stamped onto the compiled class as
	// `Class.__pzlModule = "<path>"` so the static-pages build (D81) can map a
	// route's view/layout classes back to their source modules for per-page entry
	// generation, and dev diagnostics can name the file. The esbuild plugin
	// threads its app-relative `name` in here except in a production SPA build,
	// where nothing reads the stamp. Empty means no stamp (also the standalone
	// pzlc path and the codegen goldens).
	ModulePath string
	// AssetsDir is the absolute (or test-relative) path of the app's assets dir
	// ({#svg} paths resolve from here, v1.14 D46). Empty means "not configured":
	// any {#svg} then fails with a "this project has no app/assets/ directory"
	// error.
	AssetsDir string
	// AssetReadsUnavailable, when non-empty, rejects every filesystem-backed
	// asset reference before path resolution or reading. The value is the
	// environment-specific explanation appended to the positioned diagnostic.
	// Browser compilation sets this because its source is intentionally
	// filesystem-free; ordinary CLI/plugin builds leave it empty.
	AssetReadsUnavailable string

	// SVGDedup selects the dedup emission for {#svg} (v1.14 D46 amendment): each
	// use site becomes a call to a per-asset shared factory imported from a
	// virtual module (`@magic-spells/puzzle/svg-asset/<src>`) that the esbuild
	// plugin resolves + serves, so esbuild stores each unique icon ONCE across the
	// bundle. The plugin sets this true. Left false (pzlc standalone, no bundler),
	// codegen inlines the markup at every use site as before — a self-contained
	// module with no unresolved virtual imports.
	SVGDedup bool

	// SVGCache memoizes {#svg} asset reads + scans across every file compiled in
	// one build (svgcache.go). The esbuild plugin creates one per build and shares
	// it with its shared-asset module loader; left nil, every use site reads and
	// scans its file exactly as before.
	SVGCache *SVGCache

	// Hot registers the compiled class with the dev hot-swap runtime and fills
	// Result.Hot (D209). Only the SPA dev builder sets it; it needs ModulePath.
	Hot bool
}

// Result is the output of Compile: the generated module JS and the absolute (or
// as-joined) paths of every file inlined via {#svg} (deduped + sorted, v1.14
// D46). InlinedFiles is populated even when Compile returns an error — a missing
// svg's attempted path is recorded so the plugin can hand it to esbuild as a
// WatchFile, invalidating the cached failure once the file appears.
type Result struct {
	JS           string
	InlinedFiles []string
	// Warnings are non-fatal codegen diagnostics (v0.1 hardening): a template
	// expression that references a <script> import, which the lowering compiles to
	// __d.<name> → undefined at render (SPEC §6). Out-of-band — the generated JS is
	// unaffected, so goldens never move. The plugin/pzlc print them to stderr.
	Warnings []Warning
	// ClassName is the class the render tail is attached to; puzzle check
	// names the view type with it.
	ClassName string
	// Hot is the template-only patch for this file under Options.Hot, nil when
	// the file cannot take one.
	Hot *HotModule

	// sites are the lowered {#for} sites in source order, each with the list of
	// what its row shows or why it is not described (rowinputs.go). Its tests
	// read them here. snippets are the same for each <Snippet>.
	sites, snippets []*loopSite
}

// Warning is a positioned, non-fatal codegen diagnostic. See Result.Warnings.
type Warning struct {
	File    string
	Line    int
	Col     int
	Message string
}

// ModeForPath applies the D20 directory convention: app/views/** and
// app/layouts/** compile as views; everything else is a reusable component.
func ModeForPath(path string) EmissionMode {
	p := strings.ReplaceAll(path, "\\", "/")
	if strings.HasPrefix(p, "app/views/") || strings.Contains(p, "/app/views/") ||
		strings.HasPrefix(p, "app/layouts/") || strings.Contains(p, "/app/layouts/") {
		return ModeView
	}
	return ModeComponent
}

// Compile splits are already done by the caller: it takes the Sections
// (scripts + template attrs) and produces the full generated module string plus
// the list of {#svg}-inlined files (Result). The template is parsed here so
// parse and codegen share one entry point. The returned *Result is always
// non-nil — even on error, so InlinedFiles (the {#svg} paths seen so far) is
// available to the caller for esbuild WatchFiles.
func Compile(sec *parser.Sections, opts Options) (*Result, error) {
	var inlined []string
	res := &Result{}
	js, err := compile(sec, opts, &inlined, res)
	res.JS, res.InlinedFiles = js, uniqueSorted(inlined)
	return res, err
}

// AlignScript pads js, the module Compile emitted for sec, so its <script>
// (kept first and verbatim) sits at its .pzl line and column: native JS/TS
// diagnostics and stack traces then name the .pzl position. Both the bundled
// build and the standalone compile run it.
func AlignScript(sec *parser.Sections, js string) string {
	if sec.Scripts == "" {
		return js
	}
	return strings.Repeat("\n", sec.ScriptsPos.Line-1) + strings.Repeat(" ", sec.ScriptsPos.Col-1) + js
}

// compile is Compile's body; it appends every {#svg} file path to *inlined (even
// on failure), collects out-of-band diagnostics and the class name into res, and
// returns the generated JS (empty on error).
func compile(sec *parser.Sections, opts Options, inlined *[]string, res *Result) (string, error) {
	warnings := &res.Warnings
	root, err := parser.ParseTemplate(sec, opts.Filename)
	if err != nil {
		return "", err
	}
	// Accessibility warnings (v1.48, D82): a read-only walk over the fresh AST,
	// BEFORE resolveInlineSVG splices never-parsed raw markup in. Out-of-band
	// like every Warning — the generated JS is byte-identical.
	collectA11yWarnings(root.Children, opts.Filename, warnings)
	// D199: the router fills <Outlet/> in a layout or a parent view; a component
	// is never routed, so an outlet in one is almost certainly a <Children/>.
	if opts.Mode == ModeComponent {
		warnOutletInComponent(root.Children, opts.Filename, warnings)
	}
	// <script> is optional (DOC-SPEC.md §4). With no user class to bind the
	// render tail to, synthesize a minimal module — the runtime import plus an
	// empty PuzzleView subclass named from the filename — and drive the rest of
	// codegen from it exactly as if the user had written it.
	scripts := sec.Scripts
	// ONE tokenization of the <script> body per compile. Three consumers used to
	// lex these same bytes independently: the class-name extraction, the
	// import-collision warning scan, and the reserved-binding check.
	scriptToks := tokenizeJS(sec.Scripts)
	moduleBindings, mutableModuleBindings := scriptSelectorBindingInfo(scriptToks)
	if filepath.Base(strings.ReplaceAll(opts.Filename, "\\", "/")) == "Component.pzl" {
		return "", &parser.ParseError{File: opts.Filename, Line: 1, Col: 1, Message: "Component is a reserved built-in tag — rename Component.pzl (for example, Card.pzl) and its imports"}
	}
	// Outlet is a reserved marker since 0.10 (D199), so a component named
	// Outlet could never be written as a tag.
	if filepath.Base(strings.ReplaceAll(opts.Filename, "\\", "/")) == "Outlet.pzl" {
		return "", &parser.ParseError{File: opts.Filename, Line: 1, Col: 1, Message: "Outlet is a reserved built-in tag (the router outlet, D199) — rename Outlet.pzl (for example, PageOutlet.pzl) and its imports"}
	}
	var className string
	namePos := parser.Position{Line: 1, Col: 1}
	if strings.TrimSpace(scripts) == "" {
		className = classNameFromFilename(opts.Filename)
		scripts = "import { PuzzleView } from '@magic-spells/puzzle';\n" +
			"export default class " + className + " extends PuzzleView {}\n"
	} else {
		className, namePos, err = extractClassName(scripts, scriptToks, opts.Filename, sec.ScriptsPos)
		if err != nil {
			return "", err
		}
	}
	// D197: a component named Params, Props or Shared draws a warning, at the
	// class name (or the file start, for a class named from the filename).
	warnReservedComponentName(className, opts.Filename, namePos, warnings)
	// D197: data() and share() take one object; the old positional
	// `data(params, props)` still parses but reads the wrong values. The first
	// such declaration draws the warning.
	if decls := positionalDataDecls(scriptToks); len(decls) > 0 {
		warnPositionalData(decls[0].Method, opts.Filename, sec.ScriptsPos.Advance(sec.Scripts[:decls[0].NameOff]), warnings)
	}

	c := &compiler{
		src:                   sec.Source,
		file:                  opts.Filename,
		svgDedup:              opts.SVGDedup,
		svgCache:              opts.SVGCache,
		assetReadsUnavailable: opts.AssetReadsUnavailable,
		warnings:              warnings,
		moduleBindings:        moduleBindings,
		mutableModuleBindings: mutableModuleBindings,
		scriptImports:         scriptImportBindings(scriptToks),
	}
	scope := scopeMap{}

	// The markup functions (D174) may only be the outermost call of a text
	// interpolation; every other placement is a positioned error before
	// anything is emitted, as is a `this` the parser let through. The root
	// itself goes through the check so its <puzzle-view> attributes are covered.
	if err := c.checkTemplateExprs([]parser.Node{root}, ""); err != nil {
		return "", err
	}

	// Resolve {#svg} nodes (v1.14, D46): read each referenced file and splice an
	// <svg> element carrying its attrs + raw inner markup, BEFORE emit. Run on the
	// template AST here and on the skeleton AST below.
	if err := c.resolveInlineSVG(root.Children, opts.AssetsDir, inlined); err != nil {
		return "", err
	}

	// Scoped styles (v1.27, D59): a bare `scoped` on <style> stamps ONE static
	// data-<scopeId> attribute on the template ROOT vnode so the plugin's
	// @scope ([data-<scopeId>]) { … } CSS matches this component's subtree only.
	// Root-only — @scope's cascade covers descendants (no Vue-style per-node
	// stamping). Absent → nil, and every render below emits byte-identically to
	// pre-v1.27. View-mode skeletons reuse the stamped root attrs for free (D39).
	var scopeStamp *parser.StaticAttr
	if sec.StylesScoped {
		scopeStamp = &parser.StaticAttr{Name: "data-" + ScopeID(opts.Filename), Value: "", Valueless: true}
	}
	// View/layout root attrs are the <puzzle-view> attrs plus the stamp (copied so
	// the source AST is untouched); the skeleton's view branch reuses this same
	// slice, so a scoped view's skeleton is covered without extra work.
	viewAttrs := root.Attrs
	if scopeStamp != nil && opts.Mode == ModeView {
		viewAttrs = append(append([]parser.Attr{}, root.Attrs...), scopeStamp)
	}

	// The render root is written after "  return " (2 indent + 7), so its first
	// line starts at column 9 for the print-width test.
	const rootStartCol = 2 + len("return ")
	var rootExpr string
	switch opts.Mode {
	case ModeView:
		rootExpr, err = c.emitElement("'puzzle-view'", viewAttrs, root.Children, 2, rootStartCol, false, scope)
	case ModeComponent:
		rootExpr, err = c.emitComponentRoot(root, rootStartCol, scope, scopeStamp)
	}
	if err != nil {
		return "", err
	}

	// Optional <puzzle-skeleton> (v1.8, D39): compiled with the same emitter to
	// a second prototype method, renderSkeleton, that the runtime renders while
	// the first data() is pending. Only created()-seeded state exists then.
	skel, err := parser.ParseSkeleton(sec, opts.Filename)
	if err != nil {
		return "", err
	}
	if skel != nil {
		if err := c.checkTemplateExprs(skel.Children, ""); err != nil {
			return "", err
		}
		collectA11yWarnings(skel.Children, opts.Filename, warnings)
		if err := c.resolveInlineSVG(skel.Children, opts.AssetsDir, inlined); err != nil {
			return "", err
		}
	}
	var skelExpr string
	if skel != nil {
		skelExpr, err = c.emitSkeletonRoot(skel, viewAttrs, opts.Mode, rootStartCol, scopeStamp)
		if err != nil {
			return "", err
		}
	}

	if err := c.checkEventUses(); err != nil {
		return "", err
	}

	imports := []string{"ViewNode"}
	if c.usesSlot {
		imports = append(imports, "SLOT_TAG")
	}
	if c.usesSnippet {
		imports = append(imports, "SNIPPET_TAG")
	}
	if c.usesPortal {
		imports = append(imports, "PORTAL_TAG")
	}
	if c.usesDisplayValue {
		imports = append(imports, "displayValue as __s")
	}
	// The list block is imported ONLY by a module that lowered at least one
	// item-form {#for} (D170), exactly as displayValue is imported only by a
	// module that emits a display coercion: a loop-free app must not pay for
	// views/listBlock.js in its bundle.
	if len(c.listSites) > 0 {
		imports = append(imports, "listRows as __l")
	}
	// The loop guards (D173 V12) follow the same rule: a `.map` loop imports
	// loopItems, a range loop loopRange, and a file with neither imports nothing.
	if c.usesLoopItems {
		imports = append(imports, "loopItems as __e")
	}
	if c.usesLoopRange {
		imports = append(imports, "loopRange as __r")
	}
	if c.usesURL {
		imports = append(imports, "urlValue as __u")
	}
	if c.usesDynamicComponent {
		imports = append(imports, "dynamicComponent as __dc")
	}
	importLine := "import { " + strings.Join(imports, ", ") + " } from '@magic-spells/puzzle';"

	// Reserved module-scope names: everything the import line above binds locally,
	// plus one `__svg_N` per unique {#svg} asset in dedup mode. A <script> that
	// binds one of these at module scope is a duplicate declaration in the emitted
	// module, so it is a positioned compile error here rather than an esbuild error
	// against the injected line (see checkReservedScriptBindings). The list is
	// built from what THIS file emits — nothing is reserved unconditionally.
	emitted := make([]string, 0, len(imports)+len(c.svgOrder)+len(c.listSites))
	for _, spec := range imports {
		emitted = append(emitted, importLocalName(spec))
	}
	for _, src := range c.svgOrder {
		emitted = append(emitted, c.svgIdent[src])
	}
	// One `const __L<n>` per lowered {#for} site (D170) and one `const __P<n>`
	// per <Snippet> — module-scope declarations exactly like the import locals,
	// so the same collision rule applies and only the names THIS file emits are
	// reserved.
	emitted = append(emitted, c.listMetaNames()...)
	if opts.Hot {
		emitted = append(emitted, hotRegister)
	}
	if err := checkReservedScriptBindings(sec.Scripts, scriptToks, emitted, opts.Filename, sec.ScriptsPos); err != nil {
		return "", err
	}

	var b strings.Builder
	// 1. user's <script>, byte-for-byte verbatim (or the synthesized module for
	//    a scriptless .pzl).
	b.WriteString(scripts)
	// 2. injected runtime import (after the scripts, before the render tail —
	//    exactly where the fixture places it, constellation/doc/DOC-COMPILER-DESIGN.md, "The lane" step 2).
	b.WriteString("\n")
	b.WriteString(importLine)
	b.WriteString("\n")
	// 2b. per-asset {#svg} shared-module imports (dedup mode only, D46). Emitted
	//     after the ViewNode import, in first-seen order; empty in inline mode.
	b.WriteString(c.emitSVGImports())
	b.WriteString("\n")
	// The module text around the render functions is built apart from the script
	// and imports, because a hot patch (hot.go) carries exactly these two parts.
	var consts, tail strings.Builder
	for _, getter := range c.componentSelectorGetters {
		consts.WriteString("const " + getter.alias + " = () => " + getter.name + ";\n")
	}
	if len(c.componentSelectorGetters) > 0 {
		consts.WriteString("\n")
	}
	// 2c. per-site list-block meta consts (D170), one per lowered item-form
	//     {#for} in source order, set off by a blank line on each side. The
	//     facts in them are compile-time static, so they are hoisted out of
	//     render() and shared by every instance of the class.
	if metas := c.emitListMetaConsts(); metas != "" {
		consts.WriteString(metas)
		consts.WriteString("\n")
	}
	// 3. render tail, attached by prototype assignment (D10).
	tail.WriteString(className)
	tail.WriteString(".prototype.render = function () {\n")
	tail.WriteString("  const __d = this.getData();\n")
	// The function registry is read only by a library call, so the binding is
	// emitted only when one was compiled
	// (usesFormatters, set by absorbFlags). rootExpr and skelExpr are both fully
	// built above, so the flag is final here.
	if c.usesFormatters {
		tail.WriteString("  const __f = this.ctx.formatters;\n")
	}
	tail.WriteString("\n")
	tail.WriteString("  return ")
	tail.WriteString(rootExpr)
	tail.WriteString(";\n};\n")
	// 3b. module stamp (v1.45, D81): the app-relative source path, stamped as a
	//     static class field immediately after the render tail. The static-pages
	//     build reads Class.__pzlModule off each route's view/layout classes to
	//     emit per-page entry imports, and dev diagnostics name the file with it.
	//     No ModulePath (a production SPA build, pzlc, goldens), no stamp.
	if opts.ModulePath != "" {
		tail.WriteString(className + ".__pzlModule = " + jsString(opts.ModulePath) + ";\n")
	}
	// 3c. share() key (D197): the camelcase name nested views find this view's
	//     shared values under. A minified build renames the class, so the name
	//     the runtime would derive from it is lost; stamped only when the script
	//     declares share().
	if declaresShare(scriptToks) {
		tail.WriteString(className + ".__share = " + jsString(shareKey(className)) + ";\n")
	}
	// 4. skeleton tail (v1.8, D39), same prototype-assignment idiom as render().
	if skel != nil {
		tail.WriteString("\n")
		tail.WriteString(className)
		tail.WriteString(".prototype.renderSkeleton = function () {\n")
		tail.WriteString("  const __d = this.getData();\n")
		if c.usesFormatters {
			tail.WriteString("  const __f = this.ctx.formatters;\n")
		}
		tail.WriteString("\n")
		tail.WriteString("  return ")
		tail.WriteString(skelExpr)
		tail.WriteString(";\n};\n")
		// 5. anti-flash hold knob (v1.20, D52): one extra prototype assignment
		//    beside renderSkeleton, emitted ONLY when min-duration was given and
		//    non-zero. Absent/0 → no emission, so v1.8 skeletons stay byte-identical.
		//    The runtime reads this.skeletonMinDuration ?? 0.
		if sec.SkeletonMinDuration > 0 {
			tail.WriteString("\n")
			tail.WriteString(className)
			tail.WriteString(".prototype.skeletonMinDuration = ")
			tail.WriteString(strconv.Itoa(sec.SkeletonMinDuration))
			tail.WriteString(";\n")
		}
	}
	b.WriteString(consts.String())
	b.WriteString(tail.String())
	if opts.Hot && opts.ModulePath != "" {
		var registration string
		hash := hotHash(sec, scripts, className, opts.Mode, skel != nil)
		res.Hot, registration = c.hotModule(opts.ModulePath, hash, className, imports, consts.String(), tail.String())
		b.WriteString(registration)
	}
	res.ClassName = className
	res.sites, res.snippets = c.listSites, c.snippets
	return b.String(), nil
}

type compiler struct {
	file string
	// hotRefs and hotDeclined back the hot patch (hot.go).
	hotRefs     map[string]bool
	hotDeclined bool
	// assetReadsUnavailable is non-empty in source-only environments such as
	// the browser playground. resolveOneSVG checks it before touching filepath
	// or SVGCache, so an asset reference can never reach os.ReadFile there.
	assetReadsUnavailable string

	// svgCache memoizes {#svg} asset reads + scans for the whole build. Nil is
	// valid and means "read and scan every time" (pzlc standalone, goldens).
	svgCache *SVGCache

	// Per-file @event handler-cache site counter (v1.29, D62 / SPEC §31). Each
	// CACHEABLE (data-independent) @event value is emitted as
	// `((this.__h ??= {})[N] ??= <arrow>)`, where N is this counter, advanced once
	// per wrapped site. render() and renderSkeleton() are emitted by the SAME
	// compiler instance (see compile()), so indices are unique across both and the
	// numbering is deterministic — recompiling an unchanged file is byte-stable.
	// Non-cacheable sites consume no index and emit byte-identically to v1.28.
	handlerSites int

	// Set when an emitted text or quoted-attribute interpolation calls the
	// package-root display helper. Static-only modules and modules whose dynamic
	// values remain raw vnode attrs do not pay for an unused import.
	usesDisplayValue bool

	// eventData and eventDOM are the first places the template reads `event`
	// as data and uses it as a handler's DOM event (noteEvent); a template
	// with both is an error (checkEventUses). Line 0 means none.
	eventData, eventDOM expr.Pos

	// src is the whole .pzl file (parser.Sections.Source), which every node
	// Position.Offset indexes. Empty when the Sections did not come from
	// SplitSections.
	src string
	// warnings collects out-of-band diagnostics (Result.Warnings).
	warnings *[]Warning
	// scriptImports holds the <script> import bindings a template read has not
	// yet warned about (noteImport).
	scriptImports map[string]bool

	// Set where the code that needs each import is emitted, so the import line
	// carries exactly what this file uses: a `.map` item loop or a range loop
	// (the D173 V12 loop guards), a composition marker, a <Snippet>, a <Portal>.
	usesSlot                 bool
	usesSnippet              bool
	usesPortal               bool
	usesLoopItems            bool
	usesLoopRange            bool
	usesDynamicComponent     bool
	usesURL                  bool
	moduleBindings           map[string]int
	mutableModuleBindings    map[string]bool
	componentSelectorGetters []componentSelectorGetter

	// Set when an emitted expression calls a library function, which is the
	// only thing that reads __f. It gates
	// the `const __f = this.ctx.formatters` line in BOTH render() and
	// renderSkeleton() — module-wide, so a call in either body emits the line in
	// both. A third tracker of the same signal is internal/plugin/scan.go
	// collectUsage (the built-in tree-shaking allow-list); the two are kept in
	// sync by plugin_test.go's built-in sync tests.
	usesFormatters bool

	// SVG-dedup emission state (v1.14 D46 amendment). svgDedup selects the
	// import-a-shared-module strategy over inline; svgOrder/svgIdent accumulate the
	// per-module unique asset srcs (first-seen order) → local import identifiers so
	// compile() emits exactly one import per unique asset.
	svgDedup bool
	svgOrder []string
	svgIdent map[string]string

	// --- persistent list blocks + static subtree caches (D170 emission contract) ---

	// loops is the stack of sites being emitted, innermost last: the LOWERED
	// {#for} sites and the <Snippet> around the position. Range loops and loops
	// inside a <Snippet> body never push.
	loops []*loopSite
	// listSites holds every lowered site in source order; compile() emits one
	// `const __L<id> = {…};` per entry after the injected import line.
	listSites []*loopSite
	// snippets holds every <Snippet> in source order; compile() emits one
	// `const __P<id> = […];` per entry after the list metas.
	snippets []*loopSite
	// viewCacheSites is the per-file `this.__c[n]` counter for view-level static
	// subtree caches. render() and renderSkeleton() share it, like `__h`.
	viewCacheSites int
	// analyzing > 0 during a look-ahead pass (conditional arity, {#for} body
	// root extraction). Those passes resolve expressions in a scope that is not
	// the one they will be emitted in and throw the text away, so their facts
	// must never reach a site.
	analyzing int
	// preserveWS > 0 inside a <pre> or <textarea> body, where every Text node is
	// emitted byte for byte (D168 rule 6). Every walker that descends into an
	// element's children and calls processChildren — emitElement and the static
	// subtree analysis — raises it for those two tags, so the look-ahead passes
	// count the same text vnodes emission produces.
	preserveWS int
	// snippetDepth > 0 inside a <Snippet> body, where loops keep `.map` (emitFor).
	snippetDepth int
	// staticCacheDepth > 0 while emitting inside an already-wrapped static
	// subtree, so only the MAXIMAL qualifying subtree gets a wrapper.
	staticCacheDepth int
	// mapDepth > 0 inside a NON-LOWERED loop body — a range {#for}, or an
	// item-form loop that fell back to `.map` because its explicit key reads
	// render scope. Such a body owns no row scope, and it is emitted ONCE but
	// evaluated per iteration, so anything inside it that keys off a site id or
	// a cache slot would be shared by every iteration: one static vnode mounted
	// at N DOM positions, or one list block serving N lists. Nothing inside one
	// is cached, and no loop inside one is lowered, at any nesting depth.
	mapDepth int
	// guard is the conditions the position being emitted sits under inside the
	// innermost row, written as the prefix a listed value takes:
	// `(a) && !(b) && ` (rowinputs.go).
	guard string
	// fallbackDepth > 0 inside a marker's fallback body within the innermost row.
	fallbackDepth int
}

// item is a processed child: either a coalesced text run (textOK), a structural
// node kept for indent-aware emission, or a synthetic placeholder (`placeholder`)
// injected by the conditional-arity padding to keep `{#if}`/`{#case}` branches the
// same static length (see branches / condStaticLen).
type item struct {
	text        string // JS value expression when textOK
	textOK      bool
	node        parser.Node
	placeholder bool // emit a `new ViewNode('#')` arity filler
}

func (c *compiler) cgErr(pos parser.Position, msg string) error {
	return &parser.ParseError{File: c.file, Line: pos.Line, Col: pos.Col, Message: msg}
}

// noteImport warns, once per name, at the first template read of a <script>
// import: the read compiles to __d.<name>, which is undefined at render (SPEC §6).
func (c *compiler) noteImport(id *expr.Identifier) {
	if !c.scriptImports[id.Name] {
		return
	}
	delete(c.scriptImports, id.Name)
	*c.warnings = append(*c.warnings, Warning{
		File: c.file, Line: id.Start.Line, Col: id.Start.Col,
		Message: fmt.Sprintf(
			"template expression references %q, which is imported in <script> — template expressions can only read data() fields; %q will be undefined",
			id.Name, id.Name),
	})
}

// noteEvent records the first place the template reads `event` as data (a
// field or prop) and the first place a handler uses it as the DOM event. A
// template binding or an arrow parameter named `event` is neither.
func (c *compiler) noteEvent(kind refKind, p expr.Pos) {
	at := &c.eventData
	switch kind {
	case refData:
	case refEvent:
		at = &c.eventDOM
	default:
		return
	}
	if at.Line == 0 || p.Offset < at.Offset {
		*at = p
	}
}

// checkEventUses rejects a template that reads a field or prop named `event`
// and also uses `event` inside an @event handler, where it is always the DOM
// event: the handler would silently get the event, not the data.
func (c *compiler) checkEventUses() error {
	if c.eventData.Line == 0 || c.eventDOM.Line == 0 {
		return nil
	}
	return c.cgErr(exprPos(c.eventDOM), fmt.Sprintf(
		"`event` here is the DOM event, but this template also reads `event` as data at %d:%d — rename the field or prop (inside @event handlers `event` is always the DOM event)",
		c.eventData.Line, c.eventData.Col))
}

// emitComponentRoot enforces the D20 component-mode rules and emits the single
// inline root element. scopeStamp (v1.27, D59), when non-nil, is appended to that
// root element's attrs so a scoped component's rendered root carries the
// data-<scopeId> attribute the plugin's @scope rule targets.
func (c *compiler) emitComponentRoot(root *parser.Element, startCol int, scope scopeMap, scopeStamp *parser.StaticAttr) (string, error) {
	if len(root.Attrs) > 0 {
		return "", c.cgErr(root.Pos, "components render inline — put attributes on your root element")
	}
	items, err := c.processChildren(root.Children, scope)
	if err != nil {
		return "", err
	}
	only, why := singleRoot(items)
	if why != "" {
		return "", c.cgErr(root.Pos, "a component template must have a single root element (found "+why+")")
	}
	switch n := only.(type) {
	case *parser.Element:
		if n.RawInner != nil { // resolved {#svg} as the single component root
			return c.emitRawSVG(n, 2, startCol, scope)
		}
		if scopeStamp != nil {
			n.Attrs = append(n.Attrs, scopeStamp)
		}
		return c.emitElement("'"+n.Tag+"'", n.Attrs, n.Children, 2, startCol, false, scope)
	case *parser.Component:
		if scopeStamp != nil {
			n.Props = append(n.Props, scopeStamp)
		}
		if n.Name == "Component" {
			return c.emitComponentSlot(n, 2, scope)
		}
		return c.emitElement(n.Name, n.Props, n.Children, 2, startCol, true, scope)
	case *parser.Portal:
		// The root is where call-site attributes merge and where the D59 scope
		// stamp lands; a portal teleports its children away and keeps only a
		// comment placeholder locally, so there is no element to do either job.
		return "", c.cgErr(root.Pos, `a component template's root cannot be <Portal> — wrap it in a root element (e.g. <div style="display: contents">), which stays local while the portal's children teleport`)
	default:
		return "", c.cgErr(root.Pos, "a component template's root must be an element or component")
	}
}

// singleRoot returns the one node in items, or why there is not exactly one:
// "stray text", "more than one" or "none".
func singleRoot(items []item) (parser.Node, string) {
	var only parser.Node
	for _, it := range items {
		if it.textOK {
			return nil, "stray text"
		}
		if only != nil {
			return nil, "more than one"
		}
		only = it.node
	}
	if only == nil {
		return nil, "none"
	}
	return only, ""
}

// emitSkeletonRoot emits the skeleton render's root expression (v1.8, D39).
// View mode re-parents the skeleton children under the SAME <puzzle-view> root
// and attributes as the real template, so the loaded swap patches children
// only. Component mode mirrors the D20 single-root rule but requires a PLAIN
// element root — a component root would swap the whole root node instead of
// patching in place; keep the skeleton's root tag equal to the template's for
// the smoothest swap.
func (c *compiler) emitSkeletonRoot(skel *parser.Element, viewAttrs []parser.Attr, mode EmissionMode, startCol int, scopeStamp *parser.StaticAttr) (string, error) {
	scope := scopeMap{}
	if mode == ModeView {
		// viewAttrs already carries the scoped stamp (D59) — the skeleton's
		// <puzzle-view> root matches the same @scope selector as the loaded render.
		return c.emitElement("'puzzle-view'", viewAttrs, skel.Children, 2, startCol, false, scope)
	}
	items, err := c.processChildren(skel.Children, scope)
	if err != nil {
		return "", err
	}
	only, why := singleRoot(items)
	if why != "" {
		return "", c.cgErr(skel.Pos, "a component skeleton must have a single root element (found "+why+")")
	}
	el, ok := only.(*parser.Element)
	if !ok {
		return "", c.cgErr(skel.Pos, "a component skeleton's root must be a plain element, not a component")
	}
	if el.RawInner != nil { // resolved {#svg} as the single skeleton root
		return c.emitRawSVG(el, 2, startCol, scope)
	}
	if scopeStamp != nil {
		el.Attrs = append(el.Attrs, scopeStamp)
	}
	return c.emitElement("'"+el.Tag+"'", el.Attrs, el.Children, 2, startCol, false, scope)
}

// emitElement emits `new ViewNode(<tag>, <attrs>, <children>)`. tagStr is a
// quoted tag for elements or the bare imported identifier for components. ind
// is the layout indent (children align at ind+2, closers at ind); startCol is
// the column the first line actually starts at, used only for the print-width
// decision (the root sits after "return ", so startCol > ind there).
func (c *compiler) emitElement(tagStr string, attrs []parser.Attr, children []parser.Node, ind, startCol int, isComponent bool, scope scopeMap) (string, error) {
	tag := ""
	if isComponent {
		head, _, _ := strings.Cut(tagStr, ".")
		c.hotRef(head)
	}
	if !isComponent && len(tagStr) >= 2 && tagStr[0] == '\'' && tagStr[len(tagStr)-1] == '\'' {
		tag = tagStr[1 : len(tagStr)-1]
	}
	if preservesWhitespace(tag) {
		// The whole subtree, descendants included, keeps its bytes (D168).
		children = preservedBody(children)
		c.preserveWS++
		defer func() { c.preserveWS-- }()
	}
	processed, err := c.processChildren(children, scope)
	if err != nil {
		return "", err
	}
	attrsSeg, err := c.emitAttrs(tag, tagStr, attrs, ind, startCol, len(processed) == 0, scope, isComponent)
	if err != nil {
		return "", err
	}

	// A STATIC island children array is cached as a unit at any size (D44 +
	// D170): the element's own attrs and listeners still patch, but a seed that
	// is identical on every mount need only be allocated once.
	islandCache := c.islandChildrenCache(attrs, children, isComponent, scope)
	if islandCache != "" {
		c.staticCacheDepth++
	}
	childrenArr, err := c.emitArray(processed, ind+2, scope)
	if islandCache != "" {
		c.staticCacheDepth--
	}
	if err != nil {
		return "", err
	}
	if islandCache != "" {
		childrenArr = islandCache + childrenArr + ")"
	}
	return "new ViewNode(" + tagStr + ", " + attrsSeg + ", " + childrenArr + ")", nil
}

// emitArray emits a children array `[…]` with each element at elemIndent and
// the closing bracket at elemIndent-2. Empty → "[]". A child that is a list
// (emitItem) is spread into the array, unless it is the only child: then it IS
// the array, written where the array would open.
func (c *compiler) emitArray(items []item, elemIndent int, scope scopeMap) (string, error) {
	if len(items) == 0 {
		return "[]", nil
	}
	if len(items) == 1 {
		_, _, one, err := c.condStaticLen(items, scope)
		if err != nil {
			return "", err
		}
		if !one {
			js, _, err := c.emitItem(items[0], elemIndent-2, scope)
			return js, err
		}
	}
	var b strings.Builder
	b.WriteString("[\n")
	for _, it := range items {
		s, list, err := c.emitItem(it, elemIndent, scope)
		if err != nil {
			return "", err
		}
		if list {
			s = "..." + s
		}
		b.WriteString(sp(elemIndent))
		b.WriteString(s)
		b.WriteString(",\n")
	}
	b.WriteString(sp(elemIndent - 2))
	b.WriteString("]")
	return b.String(), nil
}

// emitItem emits one processed child: one vnode, or a list of them (list) — a
// {#for}, or a conditional whose branches are not each one vnode — which the
// enclosing array spreads.
func (c *compiler) emitItem(it item, ind int, scope scopeMap) (js string, list bool, err error) {
	switch n := it.node.(type) {
	case *parser.If:
		return c.emitIf(n, ind, scope)
	case *parser.Case:
		return c.emitCase(n, ind, scope)
	case *parser.For:
		js, err = c.emitFor(n, ind, scope)
		return js, true, err
	}
	js, err = c.emitVnode(it, ind, scope)
	return js, false, err
}

// emitVnode emits a processed child that is exactly one vnode.
func (c *compiler) emitVnode(it item, ind int, scope scopeMap) (string, error) {
	if it.placeholder {
		// Arity-padding placeholder: an empty comment vnode holding a stable index
		// slot so a conditional's branches stay the same length (see branches).
		return "new ViewNode('#')", nil
	}
	if it.textOK {
		return "new ViewNode('text', { value: " + it.text + " })", nil
	}
	switch n := it.node.(type) {
	case *parser.Element:
		if n.RawInner != nil { // resolved {#svg} (D46): string children, island seed
			return c.emitRawSVG(n, ind, ind, scope)
		}
		// A maximal static subtree is built once per owner and returned by
		// reference afterwards (D170, static subtree caches). The wrapper is a prefix, so the
		// element's own layout is untouched apart from the width decision, which
		// sees the prefix through startCol.
		if prefix := c.staticCachePrefix(n, scope); prefix != "" {
			c.staticCacheDepth++
			out, err := c.emitElement("'"+n.Tag+"'", n.Attrs, n.Children, ind, ind+len(prefix), false, scope)
			c.staticCacheDepth--
			if err != nil {
				return "", err
			}
			return prefix + out + ")", nil
		}
		return c.emitElement("'"+n.Tag+"'", n.Attrs, n.Children, ind, ind, false, scope)
	case *parser.Component:
		if n.Name == "Component" {
			return c.emitComponentSlot(n, ind, scope)
		}
		return c.emitElement(n.Name, n.Props, n.Children, ind, ind, true, scope)
	case *parser.Slot:
		c.usesSlot = true
		return c.emitSlot(n, ind, scope)
	case *parser.Snippet:
		c.usesSnippet = true
		return c.emitSnippet(n, ind, scope)
	case *parser.Portal:
		// <Portal>…</Portal> (D144): one vnode carrying the teleported children;
		// the runtime mounts them into the shared portal outlet and leaves a comment
		// placeholder at this position. Attribute-free by grammar.
		c.usesPortal = true
		return c.emitElement("PORTAL_TAG", nil, n.Children, ind, ind, false, scope)
	case *parser.Interpolation:
		// Only a markup interpolation is kept as a node (processChildren).
		return c.emitMarkup(n, scope)
	case *parser.InlineSVG:
		// Every {#svg} is replaced by resolveInlineSVG before emit; one surviving
		// here is a compiler bug, not a user error.
		return "", c.cgErr(n.Pos, "internal error: unresolved {#svg} reached codegen")
	default:
		return "", c.cgErr(parser.Position{Line: 1, Col: 1}, "unsupported node in template")
	}
}

// emitSlot extends the existing marker shapes with a fresh args object while
// keeping every no-args spelling byte-identical to its pre-D166 output.
//
// A marker that hands over arguments also names a cell, `st`, on the row or
// the view around it: where the snippet that fills it keeps its last build
// from one render to the next. One compiled marker inside a loop that is not a
// list runs once per pass of the loop, so it has no cell (cachingAllowed).
func (c *compiler) emitSlot(n *parser.Slot, ind int, scope scopeMap) (string, error) {
	if n.Name == "" && len(n.Args) == 0 && len(n.Children) == 0 {
		return "new ViewNode(SLOT_TAG)", nil
	}

	var attrs []string
	if n.Name != "" {
		attrs = append(attrs, "name: "+jsString(n.Name))
	}
	if len(n.Args) > 0 {
		// The arguments are handed on, as a component's props are: the stamp
		// compares what its body shows of them (rowinputs.go).
		kvs, err := c.attrKVs("", n.Args, scope, true)
		if err != nil {
			return "", err
		}
		attrs = append(attrs, "args: "+attrObject(kvs, 0, true))
		if c.cachingAllowed() {
			attrs = append(attrs, "st: "+c.nextCacheSlot()+"{})")
		}
	}
	if len(n.Children) > 0 {
		// The fallback body (D141) is emitted as a thunk, never as the marker's
		// children: it renders only when nothing fills the position, so it must not
		// be evaluated or built otherwise. Built eagerly, a snippet-filled marker
		// still ran every fallback expression — one per row in a loop — and its
		// value-printing diagnostics (D173 V6) fired for content that never
		// renders. The runtime's fill() calls it at most once per marker vnode. The
		// body is compiled in the enclosing scope exactly as before (row scopes,
		// handler and static caches, list-block read tracking), only deferred.
		c.fallbackDepth++
		items, err := c.processChildren(n.Children, scope)
		if err != nil {
			c.fallbackDepth--
			return "", err
		}
		body, err := c.emitArray(items, ind+2, scope)
		c.fallbackDepth--
		if err != nil {
			return "", err
		}
		attrs = append(attrs, "fallback: () => "+body)
	}
	attrsExpr := "{}"
	if len(attrs) > 0 {
		attrsExpr = "{ " + strings.Join(attrs, ", ") + " }"
	}
	return "new ViewNode(SLOT_TAG, " + attrsExpr + ")", nil
}

// emitSnippet emits a <Snippet> as a one-row list (D166): a render function
// that takes the snippet's state, and the inputs function a row gets.
//
//	new ViewNode(SNIPPET_TAG, {
//	  fits: 'row',
//	  params: __P0,
//	  o: this,
//	  p: 1,
//	  in: (s, v) => (v[0] = s.a.row, v[1] = __d.mode),
//	  fn: (s) => ([ … ]),
//	})
//
// The marker's arguments are at `s.a`, so a parameter `row` is `s.a.row` in
// the body, where it shadows outer bindings. The body caches its handlers and
// static subtrees on the state, as a row's does. `p` counts the inputs the
// body hands on, and `ctrl` says it holds a controlled form value, as a list
// meta does.
//
// `o` is the snippet's owner: the state of the row it is declared in, or the
// view. The handlers the body caches are bound to it, so what a marker keeps
// of the snippet is kept for that owner only.
//
// A body that is not described has none of `o`, `p`, `ctrl` and `in`, and is
// stamped on a new state every time.
func (c *compiler) emitSnippet(n *parser.Snippet, ind int, scope scopeMap) (string, error) {
	owner := "this"
	if row := c.rowScope(); row != nil {
		owner = row.scope
	}
	c.decline(declineSnippet)
	// The state takes the next row scope name. An authored binding around the
	// snippet that is spelled the same way keeps its name, and the state takes
	// the mangled one.
	name := scopeName(len(c.loops))
	if js, bound := scope[name]; bound && js == "" {
		name = "__pzl" + name
	}
	params := make([]string, len(n.Params))
	bodyScope := scope
	for i, param := range n.Params {
		params[i] = jsString(param)
		bodyScope = scopeAddAs(bodyScope, param, name+".a."+param)
	}
	site := &loopSite{id: len(c.snippets), scope: name, params: "[" + strings.Join(params, ", ") + "]"}
	c.snippets = append(c.snippets, site)
	if c.mapDepth > 0 {
		site.decline(declineLoopVariable)
	}
	c.snippetDepth++
	defer func() { c.snippetDepth-- }()
	defer c.enter(site)()
	items, err := c.processChildren(n.Body, bodyScope)
	if err != nil {
		return "", err
	}
	body, err := c.emitArray(items, ind+6, bodyScope)
	if err != nil {
		return "", err
	}
	out := "new ViewNode(SNIPPET_TAG, {\n" +
		sp(ind+2) + "fits: " + jsString(n.Fits) + ",\n" +
		sp(ind+2) + "params: __P" + strconv.Itoa(site.id) + ",\n"
	if site.declined == "" {
		out += sp(ind+2) + "o: " + owner + ",\n"
		if len(site.handed) > 0 {
			out += sp(ind+2) + "p: " + strconv.Itoa(len(site.handed)) + ",\n"
		}
		if forBodyHasControl(n.Body) {
			out += sp(ind+2) + "ctrl: true,\n"
		}
		out += sp(ind+2) + "in: " + site.inputsJS() + ",\n"
	}
	return out +
		sp(ind+2) + "fn: (" + name + ") => (" + body + "),\n" +
		sp(ind) + "})", nil
}

// emitIf compiles `{#if}/{:else}` spanning siblings to a ternary. When both
// branches have provably fixed vnode occupancy, the shorter one is padded to the
// same static count so toggling `cond` cannot shift and remount trailing
// siblings, and when each is then exactly one vnode the ternary picks that vnode,
// `cond ? a : b`. Otherwise it is a list, `(cond ? [then] : [else|[]])`.
// Item-form loops (nullable ViewNode.keyOf rows) and slot markers (0..N
// expansion) make occupancy unstable; an unstable conditional emits both
// branches unpadded. Nested conditionals make this decision independently.
func (c *compiler) emitIf(n *parser.If, ind int, scope scopeMap) (string, bool, error) {
	// A condition is a value position for guarded access.
	f := c.factSink()
	cond := c.cond(n.CondAST, scope, f)
	c.absorb(f, scope)
	set, err := c.branches(condBodies(n), c.condGuards(n.CondAST, scope), scope)
	if err != nil {
		return "", false, err
	}
	then, err := c.emitBranch(set, 0, ind+4, scope)
	if err != nil {
		return "", false, err
	}
	els, err := c.emitBranch(set, 1, ind+4, scope)
	if err != nil {
		return "", false, err
	}
	out := cond + "\n" +
		sp(ind+2) + "? " + then + "\n" +
		sp(ind+2) + ": " + els
	if set.single {
		return out, false, nil
	}
	return "(" + out + ")", true, nil
}

// emitBranch emits branch i of a conditional starting at column ind, under
// that branch's guard: its one vnode when every branch is a single vnode, else
// its array.
func (c *compiler) emitBranch(set branchSet, i, ind int, scope scopeMap) (string, error) {
	outer := c.guard
	c.guard = set.guards[i]
	defer func() { c.guard = outer }()
	if set.single {
		js, _, err := c.emitItem(set.items[i][0], ind, scope)
		return js, err
	}
	return c.emitArray(set.items[i], ind+2, scope)
}

// condBodies lists an `{#if}`'s or `{#case}`'s branch bodies in emission order;
// a missing {:else} is an empty branch.
func condBodies(n parser.Node) [][]parser.Node {
	switch n := n.(type) {
	case *parser.If:
		return [][]parser.Node{n.Then, n.Else}
	case *parser.Case:
		bodies := make([][]parser.Node, 0, len(n.Clauses)+1)
		for _, cl := range n.Clauses {
			bodies = append(bodies, cl.Body)
		}
		return append(bodies, n.Else)
	}
	return nil
}

// branchSet is a conditional's processed branches (see branches).
type branchSet struct {
	items  [][]item // each branch, padded when stable
	guards []string // the guard each branch's values are listed under
	maxLen int      // the longest branch's static vnode count
	stable bool     // every branch has provably fixed occupancy
	single bool     // every branch is exactly one vnode
}

// branches processes a conditional's branch bodies and measures them
// (condStaticLen). When every branch has provably fixed occupancy, each shorter
// one is padded with placeholders to the longest one's static count, so
// toggling between branches cannot shift and remount trailing siblings.
// guards holds the guard each branch is listed under (rowinputs.go); it is nil
// for an arity look-ahead, which lists nothing.
func (c *compiler) branches(bodies [][]parser.Node, guards []string, scope scopeMap) (branchSet, error) {
	set := branchSet{items: make([][]item, len(bodies)), guards: guards, stable: true}
	lens := make([]int, len(bodies))
	// Padded to a longest branch of one vnode, a branch is one vnode when it
	// already was or when it was empty and becomes a lone placeholder.
	single := true
	for i, body := range bodies {
		outer := c.guard
		if guards != nil {
			c.guard = guards[i]
		}
		branch, err := c.processChildren(body, scope)
		c.guard = outer
		if err != nil {
			return branchSet{}, err
		}
		l, stable, one, err := c.condStaticLen(branch, scope)
		if err != nil {
			return branchSet{}, err
		}
		set.items[i], lens[i] = branch, l
		set.maxLen = max(set.maxLen, l)
		set.stable = set.stable && stable
		single = single && (one || len(branch) == 0)
	}
	if set.stable {
		for i := range set.items {
			for n := lens[i]; n < set.maxLen; n++ {
				set.items[i] = append(set.items[i], item{placeholder: true})
			}
		}
	}
	set.single = set.stable && set.maxLen == 1 && single
	return set, nil
}

// condStaticLen reports a processed child list's static vnode count, whether its
// runtime occupancy is provably fixed, and whether it is exactly one child that
// emits one vnode rather than a list (emitItem). Text runs, padding
// placeholders, elements, and components each occupy exactly one slot;
// element/component children are deliberately not inspected. Nested
// conditionals contribute their max branch length, are stable only when every
// branch is stable, and are one vnode only when every branch is. Loops are
// lists contributing zero static slots, and are stable only for range form
// without an explicit body-root key: generated range keys never resolve null,
// while item-form ViewNode.keyOf rows and author key expressions can. Slot
// markers are unstable because the runtime expands them to 0..N nodes.
func (c *compiler) condStaticLen(items []item, scope scopeMap) (n int, stable, one bool, err error) {
	stable, one = true, len(items) == 1
	for _, it := range items {
		if it.textOK || it.placeholder {
			n++
			continue
		}
		switch node := it.node.(type) {
		case *parser.For:
			one = false
			provablyKeyed, err := c.forRowsProvablyKeyed(node, scope)
			if err != nil {
				return 0, false, false, err
			}
			if !provablyKeyed {
				stable = false
			}
		case *parser.Slot:
			stable = false
		case *parser.Snippet:
			stable = false
		case *parser.If, *parser.Case:
			// Arity analysis only: emitIf/emitCase process these bodies again
			// when they emit them, so this pass's facts are suppressed (see
			// forBodyRoot).
			c.analyzing++
			set, err := c.branches(condBodies(node), nil, scope)
			c.analyzing--
			if err != nil {
				return 0, false, false, err
			}
			n += set.maxLen
			if !set.stable {
				stable = false
			}
			one = one && set.single
		default:
			// Element, component, and resolved {#svg} nodes occupy one slot.
			n++
		}
	}
	return n, stable, one, nil
}

// emitCase compiles a `{#case}/{:when}` block to an IIFE that binds the case
// expression to a temp (`__c`) ONCE, then chains strict-`===` ternaries — one
// per clause, its OR-matched values joined with `||` — falling through to the
// optional {:else} (or `[]`). Like emitIf, it picks a vnode when every branch
// is one, and an array otherwise. Binding once (vs. desugaring to nested
// {#if} that would re-emit the expression per clause) keeps evaluation to a
// single read, which matters if the data value is a getter. `__c` shadows
// cleanly in nested cases: user expressions never resolve to it, and each arm
// only ever compares its own `__c`.
func (c *compiler) emitCase(n *parser.Case, ind int, scope scopeMap) (string, bool, error) {
	caseExpr := c.value(n.ExprAST, scope)

	// Padding applies only when every branch has provably fixed occupancy; an
	// item-form loop, explicit-key range loop, or slot marker makes the whole case
	// emit unpadded. Nested conditionals still decide their own padding independently.
	whens, arms := c.caseGuards(n, scope)
	set, err := c.branches(condBodies(n), arms, scope)
	if err != nil {
		return "", false, err
	}

	var b strings.Builder
	b.WriteString("((__c) =>\n")
	for i, cl := range n.Clauses {
		conds := make([]string, len(cl.ValuesAST))
		outer := c.guard
		for k, v := range cl.ValuesAST {
			c.guard = whens[i][k]
			conds[k] = "__c === (" + c.value(v, scope) + ")"
		}
		c.guard = outer
		condStr := strings.Join(conds, " || ")
		arm, err := c.emitBranch(set, i, ind+6, scope)
		if err != nil {
			return "", false, err
		}
		if i == 0 {
			b.WriteString(sp(ind+2) + condStr + "\n")
		} else {
			b.WriteString(sp(ind+4) + ": " + condStr + "\n")
		}
		b.WriteString(sp(ind+4) + "? " + arm + "\n")
	}
	arm, err := c.emitBranch(set, len(n.Clauses), ind+6, scope)
	if err != nil {
		return "", false, err
	}
	b.WriteString(sp(ind+4) + ": " + arm + ")(" + caseExpr + ")")
	if set.single {
		return b.String(), false, nil
	}
	return "(" + b.String() + ")", true, nil
}

// emitFor compiles a {#for}. Named form → `__e(<coll>).map((item) => <body>)`
// with `key: ViewNode.keyOf(item)` prepended to the body's root element
// (pk-aware auto-key, D58) — or, far more often, a lowered list block (see
// emitListCall). `__e` (the runtime's loopItems) hands back the collection when
// it is an array and an empty list otherwise, so a missing collection loops
// zero times and any other non-list does too, with a development warning
// (D173 V12). Range form → `__r(<from>, <to>).map((__i) => <body>)`: `__r` (the
// runtime's loopRange) builds the whole numbers from..to with both bounds
// truncated toward zero, and a missing or non-finite bound runs the range zero
// times. Rows are keyed by the generated VALUE, never by its position: the range
// bounds are data, so sliding the window (`5...7` → `6...8`) must not re-hand
// keys 0,1,2 to different numbers and let the reconciler patch stale rows in
// place (D58 — range keys are the generated numbers, unique by construction).
// An explicit `key` attr on the body root suppresses the prepend (forBody).
// An optional trailing counter binds the 0-based index (item form) or the
// current number (range form): the item form adds the second .map parameter;
// the range form names the value parameter after the counter.
// literalRange constant-folds a range whose bounds are both integer literals
// (`{#for 1...3}`, `{#for -1...1}`): nothing can be missing or fractional, so
// the loop needs no `loopRange` guard or import. A short range emits its
// numbers as an array literal; a long one generates them. It reports false for
// any other bound.
func literalRange(from, to expr.Node) (string, bool) {
	lo, okLo := intLiteral(from)
	hi, okHi := intLiteral(to)
	if !okLo || !okHi {
		return "", false
	}
	n := hi - lo + 1
	switch {
	case n <= 0:
		return "[]", true
	case n <= 16:
		nums := make([]string, n)
		for i := range nums {
			nums[i] = strconv.Itoa(lo + i)
		}
		return "[" + strings.Join(nums, ", ") + "]", true
	default:
		return "Array.from({ length: " + strconv.Itoa(n) + " }, (_, __k) => __k + " + strconv.Itoa(lo) + ")", true
	}
}

// intLiteral reports the value of a range bound written as an integer literal
// of at most nine digits, optionally negated (`-1`) — and nothing else: `+1`,
// `1.5`, `1e3` and every non-literal are left to the loopRange guard.
func intLiteral(n expr.Node) (int, bool) {
	neg := false
	if u, ok := n.(*expr.Unary); ok && u.Op == "-" {
		neg, n = true, u.Operand
	}
	lit, ok := n.(*expr.Literal)
	if !ok || lit.Kind != expr.LitNumber || lit.Raw == "" || len(lit.Raw) > 9 {
		return 0, false
	}
	for i := 0; i < len(lit.Raw); i++ {
		if lit.Raw[i] < '0' || lit.Raw[i] > '9' {
			return 0, false
		}
	}
	v, _ := strconv.Atoi(lit.Raw) // ≤ 9 digits, all checked above
	if neg {
		v = -v
	}
	return v, true
}

func (c *compiler) emitFor(f *parser.For, ind int, scope scopeMap) (string, error) {
	if f.IsRange {
		gen, folded := literalRange(f.RangeFromAST, f.RangeToAST)
		if !folded {
			c.usesLoopRange = true
			gen = "__r(" + c.value(f.RangeFromAST, scope) + ", " + c.value(f.RangeToAST, scope) + ")"
		}
		// The generated value binds as the counter, or as the compiler-private
		// `__i` without one, and keys the row.
		bodyScope, counter := scope, "__i"
		if f.Counter != "" {
			bodyScope, counter = c.bareBinding(scope, f.Counter)
		}
		c.mapDepth++
		body, err := c.forBody(f, bodyScope, counter, ind+2, nil)
		c.mapDepth--
		if err != nil {
			return "", err
		}
		return gen + ".map((" + counter + ") =>\n" +
			sp(ind+2) + body + "\n" + sp(ind) + ")", nil
	}
	// Item form lowers to a persistent list block (D170, list blocks) unless the
	// site cannot own one: a <Snippet> body's state belongs to the component
	// that stamps it, which decides how long it lasts; a non-lowered loop body
	// is emitted once and evaluated per iteration (so one block would serve
	// every iteration's list); and an explicit key that reads render-scope
	// state cannot become a module-scope arrow. All three compile to
	// `.map(…)`.
	if c.snippetDepth == 0 && c.mapDepth == 0 {
		keyFn, lowerable, err := c.listKeyFn(f, scope)
		if err != nil {
			return "", err
		}
		if lowerable {
			return c.emitListCall(f, ind, scope, keyFn)
		}
	}

	coll := c.value(f.CollectionAST, scope)
	bodyScope, itemParam := c.bareBinding(scope, f.Item)
	params := itemParam
	if f.Counter != "" {
		var counterParam string
		bodyScope, counterParam = c.bareBinding(bodyScope, f.Counter)
		params += ", " + counterParam
	}
	// This body is NOT lowered: nothing inside it may take a site id or a cache
	// slot, because the one it took would be shared by every iteration.
	c.mapDepth++
	body, err := c.forBody(f, bodyScope, "ViewNode.keyOf("+itemParam+")", ind+2, nil)
	c.mapDepth--
	if err != nil {
		return "", err
	}
	c.usesLoopItems = true
	return "__e(" + coll + ").map((" + params + ") =>\n" +
		sp(ind+2) + body + "\n" + sp(ind) + ")", nil
}

// forBody extracts the single root element of a {#for} body and prepends the
// synthetic `key` attribute — UNLESS the root already carries an explicit `key`
// (static or dynamic), in which case the author's attribute stands and the
// synthetic prepend is skipped entirely (D58), in both item and range forms.
// Component row keys follow all spreads so a prop bag cannot override the key.
//
// A LOWERED site (site != nil) inverts that: the row's key is always the
// block's resolved `key: s.k`, because an explicit key has already moved into
// the site meta's key function, so the author's attribute is dropped from the
// root instead of suppressing the prepend (D170 emission contract).
func (c *compiler) forBody(f *parser.For, scope scopeMap, keyJS string, ind int, site *loopSite) (string, error) {
	only, explicitKey, err := c.forBodyRoot(f, scope)
	if err != nil {
		return "", err
	}
	if site != nil {
		explicitKey = false
	}
	// The synthetic key has a compiler-only binding that no authored identifier
	// can spell. Generated names must not enter the template's lexical scope.
	const keyIdent = "\x00key"
	key := &parser.DynamicAttr{Name: "key", Expr: "key", ExprAST: identNode(keyIdent)}
	scope = scopeAddAs(scope, keyIdent, keyJS)
	switch n := only.(type) {
	case *parser.Element:
		attrs := n.Attrs
		if site != nil {
			attrs = dropKeyAttrs(attrs)
		}
		if !explicitKey {
			attrs = append([]parser.Attr{key}, attrs...)
		}
		if n.RawInner != nil { // resolved {#svg} as the sole {#for} body root
			keyed := &parser.Element{Tag: n.Tag, Attrs: attrs, RawInner: n.RawInner, RawSrc: n.RawSrc, Pos: n.Pos}
			return c.emitRawSVG(keyed, ind, ind, scope)
		}
		return c.emitElement("'"+n.Tag+"'", attrs, n.Children, ind, ind, false, scope)
	case *parser.Component:
		props := n.Props
		if site != nil {
			props = dropKeyAttrs(props)
		}
		if !explicitKey {
			props = append([]parser.Attr{key}, props...)
		}
		props = componentRowKeyAfterSpreads(props)
		if n.Name == "Component" {
			keyed := *n
			keyed.Props = props
			return c.emitComponentSlot(&keyed, ind, scope)
		}
		return c.emitElement(n.Name, props, n.Children, ind, ind, true, scope)
	}
	return "", c.cgErr(f.Pos, "internal error: {#for} body root not an element or component after forBodyRoot")
}

func componentRowKeyAfterSpreads(props []parser.Attr) []parser.Attr {
	hasSpread := false
	for _, prop := range props {
		if _, ok := prop.(*parser.SpreadAttr); ok {
			hasSpread = true
			break
		}
	}
	if !hasSpread {
		return props
	}
	ordered := make([]parser.Attr, 0, len(props))
	var keys []parser.Attr
	for _, prop := range props {
		if isExplicitKeyAttr(prop) {
			keys = append(keys, prop)
		} else {
			ordered = append(ordered, prop)
		}
	}
	return append(ordered, keys...)
}

// forRowsProvablyKeyed reports whether every row emitted by a loop is known to
// have a non-null key. Item-form keyOf calls and explicit author keys may resolve
// null; only a range loop using the generated __i/counter key is provable.
func (c *compiler) forRowsProvablyKeyed(f *parser.For, scope scopeMap) (bool, error) {
	if !f.IsRange {
		return false, nil
	}
	_, explicitKey, err := c.forBodyRoot(f, scope)
	if err != nil {
		return false, err
	}
	return !explicitKey, nil
}

// forBodyRoot extracts and validates the single element/component root shared by
// loop emission and conditional-stability analysis, and reports whether that root
// carries an explicit key override.
func (c *compiler) forBodyRoot(f *parser.For, scope scopeMap) (parser.Node, bool, error) {
	// A look-ahead: the body is processed in the ENCLOSING scope (its own loop
	// locals are not bound yet) and every emitted byte is discarded — only the
	// root node and the explicit-key verdict are used. Facts collected here
	// would list the loop's own locals as data reads of the row around it.
	//
	// Inside a <pre>/<textarea> the body's own whitespace still drops: a loop
	// body is one root element and cannot hold text. Only this one children
	// list is exempt; the root's descendants are preserved as usual.
	c.analyzing++
	preserve := c.preserveWS
	c.preserveWS = 0
	items, err := c.processChildren(f.Body, scope)
	c.preserveWS = preserve
	c.analyzing--
	if err != nil {
		return nil, false, err
	}
	only, why := singleRoot(items)
	if why != "" {
		return nil, false, c.cgErr(f.Pos, "{#for} body must contain exactly one root element")
	}
	switch n := only.(type) {
	case *parser.Element:
		return only, hasKeyAttr(n.Attrs), nil
	case *parser.Component:
		return only, hasKeyAttr(n.Props), nil
	default:
		return nil, false, c.cgErr(f.Pos, "{#for} body root must be an element or component")
	}
}

// hasKeyAttr reports whether the attr list carries the author's explicit `key`
// (static, dynamic, or mixed `key="row-{item.id}"`), which suppresses the
// synthetic key (D58).
func hasKeyAttr(attrs []parser.Attr) bool {
	for _, a := range attrs {
		if isExplicitKeyAttr(a) {
			return true
		}
	}
	return false
}

// reservedVnodeAttrs are the four attribute names the runtime intercepts by
// name, unconditionally, in every path that could write them out: setAttr,
// removeAttr, and the SSG serializer all drop them before markup is produced.
var reservedVnodeAttrs = map[string]bool{"key": true, "island": true, "ref": true, "flip": true}

// dropReservedLiteralAttrs removes authored-literal attributes captured inside
// {#raw} or on a {#svg} asset root whose names the runtime reserves anyway.
//
// Emitting them can only do harm and never good. It cannot render the authored
// attribute: the runtime's interception is keyed on the bare name, and the
// vnode-key escape that solves this for @-attributes (`@@click`) is decoded by
// stripping ONE '@', so it can express no name that does not start with '@'. But
// it can still trigger the directive: `key` becomes ViewNode.key (and, on a
// {#for} row root, a second `key` property overriding the synthetic one),
// `island` freezes the subtree, `flip` enrolls the element in FLIP measurement.
// Dropping them leaves the rendered output exactly as it is today while making
// the raw body inert, which is what the D150 contract asks for. Rendering them
// as authored additionally needs a runtime-side literal escape that can encode
// an arbitrary name.
func dropReservedLiteralAttrs(attrs []parser.Attr) []parser.Attr {
	keep := attrs
	dropped := false
	for i, a := range attrs {
		at, ok := a.(*parser.StaticAttr)
		if !ok || !at.LiteralName || !reservedVnodeAttrs[at.Name] {
			if dropped {
				keep = append(keep, a)
			}
			continue
		}
		if !dropped {
			// First drop: copy the prefix so the caller's slice is never rewritten.
			keep = append([]parser.Attr(nil), attrs[:i]...)
			dropped = true
		}
	}
	return keep
}

// printWidth is the empirically-derived line-wrap threshold for the attribute
// object. The Phase 1 fixtures are hand-formatted (not by the repo's Prettier
// config, which is tabs/printWidth 70): every single-attribute element with an
// inline first line ≤112 columns stays inline, while Default.pzl's 140-column
// <puzzle-view> root breaks to multi-line. 120 separates them.
const printWidth = 120

// emitAttrs emits an element's attribute object (tagStr is the quoted tag, or a
// component's identifier). It breaks onto its own lines when there are ≥2
// attributes or any mixed (template-literal) value; a single simple attribute
// stays inline unless the element's first line, starting at startCol, would
// exceed printWidth.
func (c *compiler) emitAttrs(tag, tagStr string, attrs []parser.Attr, ind, startCol int, emptyChildren bool, scope scopeMap, isComponent bool) (string, error) {
	kvs, err := c.attrKVs(tag, attrs, scope, isComponent)
	if err != nil {
		return "", err
	}
	childrenTok := "["
	if emptyChildren {
		childrenTok = "[])"
	}
	inline := len(kvs) == 1 && !anyMixed(attrs) &&
		startCol+len("new ViewNode("+tagStr+", { "+kvs[0]+" }, "+childrenTok) <= printWidth
	return attrObject(kvs, ind, inline), nil
}

// attrKVs compiles an attribute list to its `key: value` pairs in source order,
// followed by the listener of an implicit two-way binding (D147).
func (c *compiler) attrKVs(tag string, attrs []parser.Attr, scope scopeMap, isComponent bool) ([]string, error) {
	attrs = dropReservedLiteralAttrs(attrs)
	if !isComponent {
		if err := c.checkSrcdoc(tag, attrs); err != nil {
			return nil, err
		}
	}
	kvs := make([]string, 0, len(attrs)+1)
	for _, a := range attrs {
		kv, err := c.attrKV(tag, a, scope, isComponent)
		if err != nil {
			return nil, err
		}
		kvs = append(kvs, kv)
	}
	if bind := detectAutoBind(tag, attrs, scope); bind != nil {
		kvs = append(kvs, c.autoBindKV(bind, scope))
	}
	return kvs, nil
}

// attrObject lays out compiled attribute pairs: `{}` when there are none, else
// inline `{ k: v }`, or one pair per line with a trailing comma.
func attrObject(kvs []string, ind int, inline bool) string {
	switch {
	case len(kvs) == 0:
		return "{}"
	case inline:
		return "{ " + strings.Join(kvs, ", ") + " }"
	}
	return "{\n" + sp(ind+2) + strings.Join(kvs, ",\n"+sp(ind+2)) + ",\n" + sp(ind) + "}"
}

// attrKV compiles a single attribute to a `key: value` pair.
func (c *compiler) attrKV(tag string, a parser.Attr, scope scopeMap, isComponent bool) (string, error) {
	switch at := a.(type) {
	case *parser.StaticAttr:
		// LiteralName means the name came from authored-literal markup rather than
		// framework grammar — so a literal `ref` is never this.refs wiring.
		if at.Name == "ref" && !at.LiteralName {
			// Element ref (v1.39, D72): a framework-owned static attr — never a DOM
			// attribute. It is emitted as a per-instance cached setter call so the
			// runtime can wire this.refs.<name> to the mounted node. The parser has
			// already guaranteed a non-empty bare-identifier name (validateRefs), so
			// the emitted string needs no further escaping.
			return fmt.Sprintf("ref: this.__ref(%q)", at.Value), nil
		}
		name := at.Name
		if at.LiteralName && !isComponent && strings.HasPrefix(name, "@") {
			// Runtime-private escape for an authored literal @-attribute.
			// `@@click` cannot collide with source grammar and decodes to `@click`.
			// The escape is only defined for @-prefixed names — every other literal
			// name is a legal DOM attribute and is emitted as authored.
			name = "@" + name
		}
		if at.Valueless {
			return jsKey(name) + ": true", nil // bare boolean attr (autofocus)
		}
		// An EXPLICIT empty value (value="") stays the empty string — keying on
		// Value == "" here compiled it to `true`, so the runtime set the literal
		// string "true" on inputs and passed true instead of '' as a component prop.
		return jsKey(name) + ": " + jsString(at.Value), nil
	case *parser.DynamicAttr:
		if startsWithObjectLiteral(at.Expr) {
			return "", c.cgErr(at.Pos, objectLiteralMsg)
		}
		f := c.factSink()
		js := c.valueInto(at.ExprAST, scope, f)
		if isComponent && f != nil {
			// A row hands a prop's value on to the child, which compares it by
			// identity (rowinputs.go).
			f.inputs[len(f.inputs)-1].handed = true
		}
		c.absorb(f, scope)
		return jsKey(at.Name) + ": " + c.urlAttr(tag, at.Name, js, nil, isComponent), nil
	case *parser.SpreadAttr:
		if startsWithObjectLiteral(at.Expr) {
			return "", c.cgErr(at.Pos, objectLiteralMsg)
		}
		return "...(" + c.value(at.ExprAST, scope) + ")", nil
	case *parser.MixedAttr:
		return jsKey(at.Name) + ": " + c.urlAttr(tag, at.Name, c.emitMixed(at.Parts, scope), at.Parts, isComponent), nil
	case *parser.EventAttr:
		ev, err := c.compileEvent(at, scope)
		if err != nil {
			return "", c.cgErr(at.Pos, err.Error())
		}
		val, cacheable := ev.js, ev.cacheable
		// A data-independent handler is the same function object on every render, so
		// wrap it in the per-instance cache (v1.29, D62 / SPEC §31). Done BEFORE the
		// isComponent split so both DOM listeners and component callback props share
		// one cached closure — a cached callback prop shallow-compares equal across
		// parent re-renders, so the child stops re-running data() on phantom prop
		// changes. Non-cacheable sites (loop/data captures) fall through
		// byte-identical to v1.28.
		if cacheable {
			val = fmt.Sprintf("((this.__h ??= {})[%d] ??= %s)", c.handlerSites, val)
			c.handlerSites++
		} else if site := c.rowStable(ev, scope); site != nil {
			// A handler capturing ONLY loop locals is identity-stable for the
			// life of the row once the locals are read off the row scope at fire
			// time, so it caches there instead of being rebuilt per render
			// (D62 amended by D170, stable loop handlers). Numbering is per loop site, an
			// independent counter from `__h`. Component callback props ride the
			// same path — that is what stops a row's child re-running data() on
			// every parent render.
			val = fmt.Sprintf("(%s.h%d ??= %s)", site.scope, site.handlerSites, val)
			site.handlerSites++
		} else {
			// A fresh closure keeps the view data of the render that built it, so
			// a row holding one is not described (rowinputs.go). A cached handler
			// reads its arguments when it fires and adds nothing to the list.
			c.decline(declineHandler)
		}
		// DOM listener → '@name' key; component callback prop → bare `name`
		// (D16, constellation/doc/DOC-EVENTS.md, "Component events: callbacks down, calls up").
		if isComponent {
			if len(at.Modifiers) > 0 {
				return "", c.cgErr(at.Pos, "event modifiers are not allowed on component callback props")
			}
			return jsKey(at.Name) + ": " + val, nil
		}
		// Modifiers ride in the vnode KEY only (Option A): '@event:mod:mod'.
		// A modifier-free binding emits the byte-identical '@event' key of before.
		key := "@" + at.Name
		if len(at.Modifiers) > 0 {
			key += ":" + strings.Join(at.Modifiers, ":")
		}
		return jsKey(key) + ": " + val, nil
	default:
		return "", c.cgErr(parser.Position{Line: 1, Col: 1}, "unsupported attribute")
	}
}

// emitMixed compiles a mixed attribute value (constellation/doc/DOC-SPEC.md §6) to a
// template literal; inline `{#if}` parts become `${cond ? '…' : ”}` ternaries.
func (c *compiler) emitMixed(parts []parser.Part, scope scopeMap) string {
	f := c.factSink()
	out := c.emitMixedFacts(parts, scope, f)
	c.absorb(f, scope)
	return out
}

// emitMixedFacts is emitMixed's body with an explicit fact collector, so the
// site-meta key arrow can classify a mixed `key="row-{ item.id }"` without its
// reads landing on an enclosing loop site.
func (c *compiler) emitMixedFacts(parts []parser.Part, scope scopeMap, facts *exprFacts) string {
	var b strings.Builder
	b.WriteByte('`')
	for _, p := range parts {
		switch pp := p.(type) {
		case *parser.StaticPart:
			b.WriteString(escapeTemplateText(pp.Text))
		case *parser.InterpPart:
			js := c.valueInto(pp.Interp.ExprAST, scope, facts)
			b.WriteString("${")
			b.WriteString(c.displayValue(js, pp.Interp.Expr))
			b.WriteString("}")
		case *parser.InlineIfPart:
			b.WriteString("${" + c.inlineIf(pp, scope, facts) + "}")
		}
	}
	b.WriteByte('`')
	return b.String()
}

// inlineIf lowers an inline `{#if}` attribute part to `cond ? then : else`;
// a missing else is the empty string. The operands are built left to right.
func (c *compiler) inlineIf(pp *parser.InlineIfPart, scope scopeMap, facts *exprFacts) string {
	out := c.cond(pp.CondAST, scope, facts) + " ? "
	outer, guards := c.guard, c.condGuards(pp.CondAST, scope)
	defer func() { c.guard = outer }()
	c.guard = guards[0]
	out += c.branchToStr(pp.Then, scope, facts) + " : "
	if pp.Else == nil {
		return out + "''"
	}
	c.guard = guards[1]
	return out + c.branchToStr(pp.Else, scope, facts)
}

// branchToStr compiles an inline-if branch (static/interp/nested-if parts only)
// to a single string-valued JS expression.
func (c *compiler) branchToStr(parts []parser.Part, scope scopeMap, facts *exprFacts) string {
	var segs []string
	for _, p := range parts {
		switch pp := p.(type) {
		case *parser.StaticPart:
			segs = append(segs, jsString(pp.Text))
		case *parser.InterpPart:
			js := c.valueInto(pp.Interp.ExprAST, scope, facts)
			segs = append(segs, c.displayValue(js, pp.Interp.Expr))
		case *parser.InlineIfPart:
			segs = append(segs, "("+c.inlineIf(pp, scope, facts)+")")
		}
	}
	if len(segs) == 0 {
		return "''"
	}
	return strings.Join(segs, " + ")
}

// processChildren applies the whitespace policy, coalesces text runs, and drops
// pure inter-element whitespace, returning items in source order. It classifies
// one children list only; descendants are processed as they are emitted.
func (c *compiler) processChildren(children []parser.Node, scope scopeMap) ([]item, error) {
	var items []item
	var run []parser.Node
	// leftSibling: a sibling node, not the parent's edge, sits immediately
	// before the run being collected, so a stripped leading edge is a word
	// boundary rather than indentation (see the package doc).
	leftSibling := false
	flush := func(rightSibling bool) error {
		if len(run) == 0 {
			return nil
		}
		val, ok, err := c.buildTextRun(run, scope, leftSibling, rightSibling)
		run = run[:0]
		if err != nil {
			return err
		}
		if ok {
			items = append(items, item{text: val, textOK: true})
		}
		return nil
	}
	for _, ch := range children {
		// A markup interpolation (D174) renders as its own live-HTML vnode: a
		// non-text sibling, so it ends the text run exactly as an element does
		// and the text on either side keeps its one space (D168).
		if isMarkupInterp(ch) {
			if err := flush(true); err != nil {
				return nil, err
			}
			items = append(items, item{node: ch})
			leftSibling = true
			continue
		}
		switch ch.(type) {
		case *parser.Text, *parser.Interpolation:
			run = append(run, ch)
		default:
			if err := flush(true); err != nil {
				return nil, err
			}
			items = append(items, item{node: ch})
			leftSibling = true
		}
	}
	if err := flush(false); err != nil {
		return nil, err
	}
	return items, nil
}

// normalizeNewlines turns CRLF and a lone CR into LF, the HTML input-stream
// rule, for text whose bytes are otherwise kept.
func normalizeNewlines(s string) string {
	if !strings.Contains(s, "\r") {
		return s
	}
	return strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n")
}

// preservesWhitespace reports whether an element's body keeps its source
// whitespace byte for byte (D168 rule 6).
func preservesWhitespace(tag string) bool {
	return tag == "pre" || tag == "textarea"
}

// preservedBody returns a <pre>/<textarea> body without the one newline that
// HTML's parser drops directly after the start tag, so `<pre>` + newline +
// `code` renders the same in the browser runtime as the same markup parsed.
// Only a first-child Text node can carry that newline, and a {#raw} body's text
// never does: `<pre>{#raw}` + newline keeps its bytes (D150), since the newline
// does not follow the start tag in the source.
func preservedBody(children []parser.Node) []parser.Node {
	if len(children) == 0 {
		return children
	}
	t, ok := children[0].(*parser.Text)
	if !ok || t.Raw {
		return children
	}
	v := t.Value
	switch {
	case strings.HasPrefix(v, "\r\n"):
		v = v[2:]
	case strings.HasPrefix(v, "\n"), strings.HasPrefix(v, "\r"):
		v = v[1:]
	default:
		return children
	}
	if v == "" {
		return children[1:]
	}
	out := make([]parser.Node, len(children))
	copy(out, children)
	out[0] = &parser.Text{Value: v, Raw: t.Raw, Pos: t.Pos}
	return out
}

// buildTextRun coalesces a run of Text/Interpolation siblings into a single
// text-vnode value expression. Returns ("", false, nil) when the run reduces to
// nothing (pure whitespace); a positioned error when an interpolation is an
// object literal (SPEC §6). leftSibling/rightSibling report that the run is
// bounded by a sibling node rather than the parent's edge, which makes that
// edge a word boundary for padding purposes (D168).
func (c *compiler) buildTextRun(run []parser.Node, scope scopeMap, leftSibling, rightSibling bool) (string, bool, error) {
	facts := c.factSink()
	defer func() { c.absorb(facts, scope) }()
	type seg struct {
		js         string // non-static segments
		text       string // static segments, quoted at join time
		static     bool
		padL, padR bool // a space was stripped at this edge
		gap        bool // emit a standalone ' ' before this segment
	}
	var segs []seg
	// leadPad records a strip at the run's leading edge that no seg carries —
	// a whitespace-only node dropped before anything else in the run.
	leadPad := false
	for _, n := range run {
		switch t := n.(type) {
		case *parser.Text:
			if t.Raw || c.preserveWS > 0 {
				// {#raw} bytes, and every Text node inside a <pre>/<textarea>
				// body, are emitted as authored (D150, D168) — except line
				// endings, which normalize to LF as HTML's input stream does, so
				// a CRLF checkout emits the same bundle and the mounted text
				// matches the prerendered page.
				segs = append(segs, seg{text: normalizeNewlines(t.Value), static: true})
				continue
			}
			s, keep, padL, padR := processText(t.Value)
			if !keep {
				// A dropped whitespace-only node still separates its neighbours.
				if len(segs) == 0 {
					leadPad = leadPad || padL
					continue
				}
				if padR {
					segs[len(segs)-1].padR = true
				}
				continue
			}
			segs = append(segs, seg{text: s, static: true, padL: padL, padR: padR})
		case *parser.Interpolation:
			if startsWithObjectLiteral(t.Expr) {
				return "", false, c.cgErr(t.Pos, objectLiteralMsg)
			}
			js := c.valueInto(t.ExprAST, scope, facts)
			segs = append(segs, seg{js: c.displayValue(js, t.Expr), static: false})
		}
	}
	if len(segs) == 0 {
		return "", false, nil
	}
	// Restore exactly one space at every run-INTERNAL boundary whose whitespace
	// was stripped as indentation. Run edges keep the strip.
	for i := 1; i < len(segs); i++ {
		if !segs[i-1].padR && !segs[i].padL {
			continue
		}
		switch {
		case segs[i-1].static:
			segs[i-1].text += " "
		case segs[i].static:
			segs[i].text = " " + segs[i].text
		default:
			segs[i].gap = true
		}
	}
	// A sibling node breaks the run without ending the line of prose, so a
	// stripped edge that borders one is padded exactly like an internal
	// boundary. Only the parent's edges keep the strip.
	trailGap := false
	if leftSibling && (leadPad || segs[0].padL) {
		if segs[0].static {
			segs[0].text = " " + segs[0].text
		} else {
			segs[0].gap = true
		}
	}
	if rightSibling && segs[len(segs)-1].padR {
		last := len(segs) - 1
		if segs[last].static {
			segs[last].text += " "
		} else {
			trailGap = true
		}
	}
	parts := make([]string, 0, len(segs)+2)
	for _, s := range segs {
		if s.gap {
			parts = append(parts, "' '")
		}
		if s.static {
			parts = append(parts, jsString(s.text))
		} else {
			parts = append(parts, s.js)
		}
	}
	if trailGap {
		parts = append(parts, "' '")
	}
	return strings.Join(parts, " + "), true, nil
}

// displayValue emits the one shared display-coercion call. The raw expression
// name reaches development builds for an actionable undefined warning, while
// the bundle-time define folds the argument to 0 in production and lets esbuild
// remove the name completely.
func (c *compiler) displayValue(expr, source string) string {
	c.usesDisplayValue = true
	label := jsString(strings.TrimSpace(source))
	return "__s(" + expr + ", typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? " + label + " : 0)"
}

var wsRun = regexp.MustCompile(`[ \t\r\n]+`)

// processText applies the whitespace policy to one Text node's value. See the
// package doc for the exact rule. Returns ("", false) when the node is dropped.
// padL/padR report that a leading/trailing space WAS stripped, so a run-internal
// boundary at that edge still separates words (see the package doc). A dropped
// whitespace-only node reports both.
func processText(raw string) (s string, keep, padL, padR bool) {
	if strings.Trim(raw, " \t\r\n") == "" {
		if strings.ContainsAny(raw, "\n\r") {
			return "", false, true, true
		}
		return " ", true, false, false
	}
	leadingNL := leadingWSHasNewline(raw)
	trailingNL := trailingWSHasNewline(raw)
	s = wsRun.ReplaceAllString(raw, " ")
	if leadingNL && strings.HasPrefix(s, " ") {
		s, padL = s[1:], true
	}
	if trailingNL && strings.HasSuffix(s, " ") {
		s, padR = s[:len(s)-1], true
	}
	return s, true, padL, padR
}

func leadingWSHasNewline(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] == '\n' || s[i] == '\r' {
			return true
		}
		if s[i] != ' ' && s[i] != '\t' {
			return false
		}
	}
	return false
}

func trailingWSHasNewline(s string) bool {
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == '\n' || s[i] == '\r' {
			return true
		}
		if s[i] != ' ' && s[i] != '\t' {
			return false
		}
	}
	return false
}

func anyMixed(attrs []parser.Attr) bool {
	for _, a := range attrs {
		if _, ok := a.(*parser.MixedAttr); ok {
			return true
		}
	}
	return false
}

// jsKey emits an object key: bare when a valid identifier, single-quoted
// otherwise (e.g. '@submit', 'fill-rule'). The prototype key is computed so
// the object receives an own property instead of changing its prototype.
func jsKey(name string) string {
	if name == "__proto__" {
		return "['__proto__']"
	}
	if isJSIdentifier(name) {
		return name
	}
	return jsString(name)
}

// jsString emits a single-quoted JS string literal.
func jsString(s string) string {
	var b strings.Builder
	b.WriteByte('\'')
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '\\':
			b.WriteString(`\\`)
		case '\'':
			b.WriteString(`\'`)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '\t':
			b.WriteString(`\t`)
		default:
			b.WriteByte(s[i])
		}
	}
	b.WriteByte('\'')
	return b.String()
}

// scopeAdd binds name as an ordinary lexical name (emitted bare).
func scopeAdd(scope scopeMap, name string) scopeMap {
	return scopeAddAs(scope, name, "")
}

// scopeAddAs binds name to the JS it resolves to — "" for an ordinary binding,
// or a rewrite such as "s.item" for a lowered {#for} row local (the D170
// emission contract).
func scopeAddAs(scope scopeMap, name, js string) scopeMap {
	out := cloneScope(scope)
	if name != "" {
		out[name] = js
	}
	return out
}

// identNode is a synthetic Identifier for a compiler-only binding. It has no
// source position; the render target never maps one.
func identNode(name string) *expr.Identifier {
	return &expr.Identifier{Name: name}
}

func sp(n int) string { return strings.Repeat(" ", max(n, 0)) }
