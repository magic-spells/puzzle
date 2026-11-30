package build

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/magic-spells/puzzle/compiler/internal/fsutil"
)

// BuildFile names the build (D203): {"id", "builtAt"} at the output root, beside
// the shell. A router whose lazy load fails fetches it past every cache and
// reloads only when its id is not the one in the document's puzzle-build meta.
const BuildFile = "puzzle-build.json"

// stampBuild gives the staged SPA or hybrid output its id: a hash over every
// file staged so far (bundle, chunks, stylesheet, locales, the public copy and
// the shell), by path and content, so the same output gives the same id and any
// changed file a new one. It writes the id to puzzle-build.json and into the
// shell as <meta name="puzzle-build">, before the hybrid prerender, so every
// prerendered page inherits the meta. A shell with no </head> carries no id;
// its router then fails a lost chunk in place, as with no build file at all.
func stampBuild(staging string) error {
	var manifest strings.Builder
	err := filepath.WalkDir(staging, func(file string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(staging, file)
		manifest.WriteString(filepath.ToSlash(rel) + " " + fsutil.ContentHash(data) + "\n")
		return nil
	})
	if err != nil {
		return fmt.Errorf("hashing the build: %w", err)
	}
	id := fsutil.ContentHash([]byte(manifest.String()))
	stamp := fmt.Sprintf("{\"id\":%q,\"builtAt\":%q}\n", id, time.Now().UTC().Format(time.RFC3339))
	if err := os.WriteFile(filepath.Join(staging, BuildFile), []byte(stamp), 0o644); err != nil {
		return fmt.Errorf("writing %s: %w", BuildFile, err)
	}
	shellPath := filepath.Join(staging, "index.html")
	source, err := os.ReadFile(shellPath)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("reading public/index.html: %w", err)
	}
	if stamped, err := insertHead(string(source), []string{`<meta name="puzzle-build" content="` + id + `">`}); err == nil {
		return os.WriteFile(shellPath, []byte(stamped), 0o644)
	}
	return nil
}
