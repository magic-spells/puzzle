package codegen

import (
	"crypto/sha256"
	"encoding/hex"
	"sort"
	"strconv"
	"strings"

	"github.com/magic-spells/puzzle/packages/puzzle-lang/parser"
)

// HotRuntimeSpecifier is the module a dev bundle's .pzl files register with, so
// a template edit can replace a render function in the open page (D209). Only
// Options.Hot output imports it.
const HotRuntimeSpecifier = "@magic-spells/puzzle/hot"

// hotRegister is the module-scope name the registration call is bound to.
const hotRegister = "__puzzleHot"

// HotModule is the template half of one compiled .pzl in a form the open page
// can apply without loading the module again (D209).
type HotModule struct {
	// ID is Options.ModulePath.
	ID string `json:"id"`
	// Hash covers everything the patch does NOT carry: the script, the class
	// name and which skeleton members exist. Two compiles with the same hash
	// differ only in what Code replaces.
	Hash string `json:"hash"`
	// Needs names the module bindings Code reads. A page can apply the patch
	// only when the module it loaded registered every one of them.
	Needs []string `json:"needs"`
	// Code is a function body over (__k, __b): the runtime's compiler support
	// and the module's binding getters. It returns a function that attaches the
	// render members to the class.
	Code string `json:"code"`
}

// hotRef records that the render code names a module binding: a component tag,
// or a <Component is> selector. A mutable binding turns the patch off, because
// the patch reads each binding once and would freeze it.
func (c *compiler) hotRef(name string) {
	if c.hotRefs == nil {
		c.hotRefs = map[string]bool{}
	}
	c.hotRefs[name] = true
	if c.mutableModuleBindings[name] {
		c.hotDeclined = true
	}
}

func hotHash(sec *parser.Sections, scripts, className string, mode EmissionMode, hasSkeleton bool) string {
	sum := sha256.Sum256([]byte(strings.Join([]string{
		scripts,
		sec.ScriptsLang,
		className,
		strconv.Itoa(int(mode)),
		strconv.FormatBool(hasSkeleton),
		strconv.FormatBool(hasSkeleton && sec.SkeletonMinDuration > 0),
	}, "\x00")))
	return hex.EncodeToString(sum[:8])
}

// hotModule builds the patch and the registration that lets a page accept it.
// kit is the runtime import list; consts and tail are the module text around
// the render functions. It returns nil when the file cannot be patched.
func (c *compiler) hotModule(id, hash, className string, kit []string, consts, tail string) (*HotModule, string) {
	if c.hotDeclined {
		return nil, ""
	}
	bindings := map[string]string{className: className} // key → module-scope identifier
	for name := range c.hotRefs {
		bindings[name] = name
	}
	// An svg import is keyed by its asset, not by its number: numbers follow
	// template order, so an edit can move them.
	for _, src := range c.svgOrder {
		bindings["svg:"+src] = c.svgIdent[src]
	}
	needs := make([]string, 0, len(bindings))
	for key := range bindings {
		needs = append(needs, key)
	}
	sort.Strings(needs)

	var code, reg strings.Builder
	names := make([]string, len(kit))
	for i, spec := range kit {
		names[i] = strings.Replace(spec, " as ", ": ", 1)
	}
	code.WriteString("const { " + strings.Join(names, ", ") + " } = __k;\n")
	reg.WriteString("\nimport { hotModule as " + hotRegister + " } from " + jsString(HotRuntimeSpecifier) + ";\n")
	reg.WriteString(hotRegister + "(" + jsString(id) + ", " + className + ", " + jsString(hash) + ", {\n")
	for _, key := range needs {
		code.WriteString("const " + bindings[key] + " = __b[" + jsString(key) + "]();\n")
		reg.WriteString("  " + jsString(key) + ": () => " + bindings[key] + ",\n")
	}
	reg.WriteString("});\n")
	code.WriteString(consts)
	code.WriteString("return () => {\n" + tail + "};\n//# sourceURL=puzzle-hot/" + id + "\n")
	return &HotModule{ID: id, Hash: hash, Needs: needs, Code: code.String()}, reg.String()
}
