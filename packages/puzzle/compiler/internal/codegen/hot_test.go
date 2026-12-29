package codegen

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/evanw/esbuild/pkg/api"
	"github.com/magic-spells/puzzle/packages/puzzle-lang/parser"
)

func compileHot(t *testing.T, src string) *Result {
	t.Helper()
	sec, err := parser.SplitSections(src, "app/views/Page.pzl")
	if err != nil {
		t.Fatal(err)
	}
	res, err := Compile(sec, Options{Filename: "app/views/Page.pzl", ModulePath: "app/views/Page.pzl", Mode: ModeView, SVGDedup: true, Hot: true})
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func hotPage(template, script string) string {
	return "<puzzle-view>" + template + "</puzzle-view>\n<script>\nimport { PuzzleView } from '@magic-spells/puzzle';\n" + script + "\n</script>\n"
}

const hotScript = "import Card from './Card.pzl';\nconst cards = { a: Card };\nexport default class Page extends PuzzleView {}"

// The hash says "only the template differs": it must hold across template and
// style edits and move with everything a patch cannot carry.
func TestHotHashCoversWhatAPatchCannotCarry(t *testing.T) {
	base := hotPage("<h1>one</h1>", hotScript)
	hash := compileHot(t, base).Hot.Hash
	if got := compileHot(t, hotPage("<p>two { n }</p><Card />", hotScript)+"<style>p{}</style>").Hot.Hash; got != hash {
		t.Error("a template and style edit moved the hash")
	}
	for name, src := range map[string]string{
		"script":            hotPage("<h1>one</h1>", hotScript+"\nconst x = 1;"),
		"skeleton":          base + "<puzzle-skeleton><p>…</p></puzzle-skeleton>",
		"skeleton duration": base + `<puzzle-skeleton min-duration="200"><p>…</p></puzzle-skeleton>`,
	} {
		if compileHot(t, src).Hot.Hash == hash {
			t.Errorf("%s: the hash did not move", name)
		}
	}
}

func TestHotNeedsTheBindingsTheTemplateReads(t *testing.T) {
	res := compileHot(t, hotPage("<Card /><Component is={ cards[key] } />", hotScript))
	if want := []string{"Card", "Page", "cards"}; !slices.Equal(res.Hot.Needs, want) {
		t.Fatalf("needs = %v, want %v", res.Hot.Needs, want)
	}
	for _, name := range res.Hot.Needs {
		if !strings.Contains(res.JS, "'"+name+"': () => "+name) {
			t.Errorf("the module does not register %s", name)
		}
	}
	// A module binding the script can reassign would be frozen by a patch.
	mutable := compileHot(t, hotPage("<Component is={ current } />", "let current = null;\nexport default class Page extends PuzzleView {}"))
	if mutable.Hot != nil || strings.Contains(mutable.JS, hotRegister) {
		t.Error("a template that selects from a mutable binding must not be patchable")
	}
}

// Every golden template must make a patch that parses, and read only names the
// runtime hands it.
func TestHotPatchForEveryGolden(t *testing.T) {
	runtime, err := os.ReadFile("../../../client-runtime/hot.js")
	if err != nil {
		t.Fatal(err)
	}
	_, after, _ := strings.Cut(string(runtime), "const KIT = {")
	body, _, _ := strings.Cut(after, "};")
	kit := regexp.MustCompile(`\w+`).FindAllString(body, -1)

	files, _ := filepath.Glob("testdata/*.pzl")
	if len(files) == 0 {
		t.Fatal("no goldens")
	}
	for _, file := range files {
		src, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		sec, err := parser.SplitSections(string(src), file)
		if err != nil {
			t.Fatal(err)
		}
		res, err := Compile(sec, Options{Filename: file, ModulePath: file, Mode: ModeView, AssetsDir: "testdata/assets", SVGDedup: true, Hot: true})
		if err != nil {
			res, err = Compile(sec, Options{Filename: file, ModulePath: file, Mode: ModeComponent, AssetsDir: "testdata/assets", SVGDedup: true, Hot: true})
		}
		if filepath.Base(file) == "component_slot_lists.pzl" {
			continue // selects from a mutable binding, so it has none
		}
		if err != nil || res.Hot == nil {
			t.Errorf("%s: no patch (%v)", file, err)
			continue
		}
		out := api.Transform("function patch(__k, __b) {\n"+res.Hot.Code+"}", api.TransformOptions{})
		if len(out.Errors) > 0 {
			t.Errorf("%s: %s\n%s", file, out.Errors[0].Text, res.Hot.Code)
		}
		line, _, _ := strings.Cut(res.Hot.Code, "\n")
		names, _, _ := strings.Cut(strings.TrimPrefix(line, "const { "), " }")
		for _, spec := range strings.Split(names, ", ") {
			name, _, _ := strings.Cut(spec, ":")
			if !slices.Contains(kit, name) {
				t.Errorf("%s: client-runtime/hot.js does not provide %s", file, name)
			}
		}
	}
}

func TestHotOffLeavesTheModuleAlone(t *testing.T) {
	sec, err := parser.SplitSections(hotPage("<Card />", hotScript), "app/views/Page.pzl")
	if err != nil {
		t.Fatal(err)
	}
	res, err := Compile(sec, Options{Filename: "app/views/Page.pzl", ModulePath: "app/views/Page.pzl", Mode: ModeView})
	if err != nil {
		t.Fatal(err)
	}
	if res.Hot != nil || strings.Contains(res.JS, HotRuntimeSpecifier) {
		t.Fatal("hot output without Options.Hot")
	}
}
