package dev

import (
	"bufio"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// startHost runs the whole dev loop over an app holding files and returns the
// address it serves on. OnReady must fire once however often the loop restarts.
func startHost(t *testing.T, root string, opts Options) string {
	t.Helper()
	runtimeDir, err := filepath.Abs(filepath.Join("..", "..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("PUZZLE_RUNTIME", runtimeDir)
	ready := make(chan struct{}, 8)
	opts.OnReady = func() { ready <- struct{}{} }
	h := newHost(opts)
	done := make(chan error, 1)
	go func() { done <- h.run(root) }()
	select {
	case <-ready:
	case err := <-done:
		t.Fatalf("dev stopped before it was ready: %v", err)
	case <-time.After(30 * time.Second):
		t.Fatal("dev never became ready")
	}
	t.Cleanup(func() {
		h.signals <- os.Interrupt
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("dev stopped with %v", err)
			}
		case <-time.After(10 * time.Second):
			t.Error("dev did not stop")
		}
		if len(ready) != 0 {
			t.Error("OnReady ran again after a restart")
		}
	})
	return fmt.Sprintf("http://127.0.0.1:%d", h.port)
}

func writeFiles(t *testing.T, root string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func fetchBody(url string) string {
	res, err := http.Get(url)
	if err != nil {
		return "request failed: " + err.Error()
	}
	defer res.Body.Close()
	var b strings.Builder
	_, _ = bufio.NewReader(res.Body).WriteTo(&b)
	return b.String()
}

func waitForBody(t *testing.T, url, want string) {
	t.Helper()
	var body string
	waitFor(t, 8*time.Second, func() bool {
		body = fetchBody(url)
		if strings.HasPrefix(body, "request failed") {
			t.Fatalf("the server went away: %s", body)
		}
		return strings.Contains(body, want)
	})
}

// A saved puzzle.json applies without the developer restarting anything, on the
// same port, and the open page is told to come back at once.
func TestConfigEditRestartsTheSession(t *testing.T) {
	root := t.TempDir()
	config := func(value string) map[string]string {
		return map[string]string{"puzzle.json": `{ "env": { "NAME": "` + value + `" } }`}
	}
	writeFiles(t, root, config("first"))
	writeFiles(t, root, map[string]string{
		"app/app.js":            "document.title = import.meta.env.NAME;\n",
		"app/public/index.html": "<html><body><script type=\"module\" src=\"/app.js\"></script></body></html>\n",
	})
	base := startHost(t, root, Options{Port: 0})
	waitForBody(t, base+"/app.js", `"first"`)

	stream, err := http.Get(base + reloadPath)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	ended := make(chan string, 1)
	go func() {
		var b strings.Builder
		_, _ = bufio.NewReader(stream.Body).WriteTo(&b)
		ended <- b.String()
	}()

	// A comment changes no setting, so the session stays.
	writeFiles(t, root, map[string]string{"puzzle.json": "// \"env\": {}\n" + config("first")["puzzle.json"]})
	select {
	case <-ended:
		t.Error("a comment restarted the session")
	case <-time.After(5 * saveInterval):
	}

	writeFiles(t, root, config("second"))
	waitForBody(t, base+"/app.js", `"second"`)
	select {
	case text := <-ended:
		if !strings.Contains(text, "retry: ") {
			t.Errorf("the stream closed without a reconnect time: %q", text)
		}
	case <-time.After(5 * time.Second):
		t.Error("the old event stream stayed open")
	}
	// The page still has the first session's revision.
	waitForBody(t, base+updatesPath+"?rev=1", `"reload":true`)

	// A config that cannot be read changes nothing, and app edits still build.
	writeFiles(t, root, map[string]string{"puzzle.json": `{ "envv": {} }`})
	time.Sleep(3 * saveInterval)
	writeFiles(t, root, map[string]string{"app/app.js": "document.title = import.meta.env.NAME + '!';\n"})
	waitForBody(t, base+"/app.js", `second!`)

	// Two saves in a row: the later one wins even while the first restarts.
	writeFiles(t, root, config("third"))
	time.Sleep(2 * saveInterval)
	writeFiles(t, root, config("fourth"))
	waitForBody(t, base+"/app.js", `fourth!`)
}
