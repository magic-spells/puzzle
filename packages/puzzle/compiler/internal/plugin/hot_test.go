package plugin

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// On Windows esbuild can spell a file differently from its real path (a short
// 8.3 name). A symlinked folder makes the same difference everywhere.
func TestHotFindsAFileEsbuildSpellsDifferently(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "real", "app", "views"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, "real"), filepath.Join(root, "short")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	real := filepath.Join(root, "real", "app", "views", "Home.pzl")
	spelled := filepath.Join(root, "short", "app", "views", "Home.pzl")
	source := func(text, color string) []byte {
		return []byte("<puzzle-view><h1>" + text + "</h1></puzzle-view>\n<style>h1 { color: " + color + "; }</style>\n")
	}

	write := func(body []byte) {
		if err := os.WriteFile(real, body, 0o644); err != nil {
			t.Fatal(err)
		}
	}

	write(source("one", "red"))
	p := New(filepath.Join(root, "short"))
	p.SetHot(true)
	p.applyResult(spelled, p.transformPZL(spelled, source("one", "red")))
	p.CommitPage()

	write(source("two", "blue"))
	module, ok := p.PrepareHot(real)
	if !ok || module == nil || !strings.Contains(module.Code, "two") {
		t.Fatalf("PrepareHot = %+v, %v", module, ok)
	}
	p.CommitHot([]string{real})
	if css := p.CSS(); !strings.Contains(css, "blue") || strings.Contains(css, "red") {
		t.Errorf("the new styles did not replace the old ones:\n%s", css)
	}
	if _, ok := p.takePrepared(spelled, source("two", "blue")); !ok {
		t.Error("the bundle behind the update would compile the file again")
	}
}
