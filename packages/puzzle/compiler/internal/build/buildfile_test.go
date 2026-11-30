package build

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// buildID builds root and returns dist/puzzle-build.json's id, checking
// the file's shape and that the shell carries the same id.
func buildID(t *testing.T, root string, opts Options) string {
	t.Helper()
	if err := Build(root, opts); err != nil {
		t.Fatalf("Build: %v", err)
	}
	var stamp struct {
		ID      string `json:"id"`
		BuiltAt string `json:"builtAt"`
	}
	if err := json.Unmarshal([]byte(readFile(t, filepath.Join(root, "dist", BuildFile))), &stamp); err != nil {
		t.Fatalf("dist/%s: %v", BuildFile, err)
	}
	if len(stamp.ID) != 8 {
		t.Errorf("id = %q, want 8 characters", stamp.ID)
	}
	if built, err := time.Parse(time.RFC3339, stamp.BuiltAt); err != nil || built.Location() != time.UTC {
		t.Errorf("builtAt = %q, want an ISO 8601 UTC time (%v)", stamp.BuiltAt, err)
	}
	meta := `<meta name="puzzle-build" content="` + stamp.ID + `">`
	if shell := readFile(t, filepath.Join(root, "dist", "index.html")); !strings.Contains(strings.Split(shell, "</head>")[0], "\n"+meta+"\n") {
		t.Errorf("the shell's head does not carry %s on its own line:\n%s", meta, shell)
	}
	return stamp.ID
}

// buildMeta is the meta tag the last build of root wrote into its shell.
func buildMeta(t *testing.T, root string) string {
	t.Helper()
	var stamp struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal([]byte(readFile(t, filepath.Join(root, "dist", BuildFile))), &stamp); err != nil {
		t.Fatalf("dist/%s: %v", BuildFile, err)
	}
	return `<meta name="puzzle-build" content="` + stamp.ID + `">`
}

// A rebuild in place gives the same id, and a change to any emitted file, from the
// app's code or from its public folder, gives a new one.
func TestBuildFileIDFollowsTheOutput(t *testing.T) {
	requireSSGRuntime(t)
	root := writeSSGFixture(t, baseSSGFixture())
	first := buildID(t, root, Options{})
	if again := buildID(t, root, Options{}); again != first {
		t.Fatalf("rebuilding the same sources changed the id: %s then %s", first, again)
	}

	about := filepath.Join(root, "app", "views", "About.pzl")
	if err := os.WriteFile(about, []byte(strings.Replace(readFile(t, about), "<h1>About</h1>", "<h1>About us</h1>", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	code := buildID(t, root, Options{})
	if code == first {
		t.Fatal("a change to the app's code kept the id")
	}

	if err := os.WriteFile(filepath.Join(root, "app", "public", "robots.txt"), []byte("User-agent: *\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if asset := buildID(t, root, Options{}); asset == code {
		t.Fatal("a new public asset kept the id")
	}
}

// A development build is deployable too, and a hybrid build's prerendered pages,
// the catch-all's 404.html among them, inherit the shell's meta.
func TestBuildFileDevelopmentAndHybrid(t *testing.T) {
	requireSSGRuntime(t)
	root := writeSSGFixture(t, baseSSGFixture())
	buildID(t, root, Options{Development: true})

	id := buildID(t, root, Options{Output: "hybrid"})
	for _, page := range []string{"about/index.html", "404.html"} {
		if html := readFile(t, filepath.Join(root, "dist", page)); !strings.Contains(html, `<meta name="puzzle-build" content="`+id+`">`) {
			t.Errorf("the prerendered %s does not carry the build id %s:\n%s", page, id, html)
		}
	}
}

// Static output has no router to ask, so it gets neither the file nor the meta.
func TestBuildFileNotInStaticOutput(t *testing.T) {
	requireStaticRuntime(t)
	root := writeSSGFixture(t, baseSSGFixture())
	if err := Build(root, Options{Output: "static"}); err != nil {
		t.Fatalf("static Build: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "dist", BuildFile)); !os.IsNotExist(err) {
		t.Errorf("static output wrote dist/%s (stat: %v)", BuildFile, err)
	}
	if page := readFile(t, filepath.Join(root, "dist", "about", "index.html")); strings.Contains(page, "puzzle-build") {
		t.Errorf("a static page carries a build id:\n%s", page)
	}
}
