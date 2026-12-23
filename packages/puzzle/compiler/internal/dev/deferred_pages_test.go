package dev

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/magic-spells/puzzle/compiler/internal/build"
)

// A static URL with no file asks the builder for its page before it is a miss.
func TestStaticServeRendersWaitingPage(t *testing.T) {
	dist := writeStaticDist(t)
	srv := newStaticTestServer(t, dist)
	var asked []string
	var reported []error
	srv.onPageError = func(err error) { reported = append(reported, err) }
	srv.ensurePage = func(_ context.Context, url string) error {
		asked = append(asked, url)
		switch url {
		case "/late":
			page := filepath.Join(dist, "late", "index.html")
			if err := os.MkdirAll(filepath.Dir(page), 0o755); err != nil {
				return err
			}
			return os.WriteFile(page, []byte("<html><body>LATE</body></html>"), 0o644)
		case "/broken":
			return errors.New(`prerender failed for route "/broken"`)
		case "/stale":
			return build.ErrPageStale
		}
		return nil
	}
	get := func(url string) (int, string) {
		rec := httptest.NewRecorder()
		srv.handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://puzzle.test"+url, nil))
		return rec.Code, rec.Body.String()
	}

	if code, body := get("/"); code != http.StatusOK || len(asked) != 0 {
		t.Errorf("GET / = %d, asked %v (%q); a page on disk needs no render", code, asked, body)
	}
	if code, body := get("/late"); code != http.StatusOK || !strings.Contains(body, "LATE") || !strings.Contains(body, "EventSource") {
		t.Errorf("GET /late = %d %q, want the rendered page with the reload client", code, body)
	}
	if code, _ := get("/nope"); code != http.StatusNotFound {
		t.Errorf("GET /nope = %d, want 404", code)
	}
	if code, body := get("/broken"); code != http.StatusServiceUnavailable || !strings.Contains(body, "prerender failed for route") {
		t.Errorf("GET /broken = %d %q, want the diagnostic", code, body)
	}
	if len(reported) != 1 {
		t.Errorf("page errors reported: %v, want one", reported)
	}
	srv.rememberBuildError("About.pzl:1: unclosed tag")
	if code, body := get("/stale"); code != http.StatusServiceUnavailable || !strings.Contains(body, "unclosed tag") {
		t.Errorf("GET /stale = %d %q, want the build error", code, body)
	}
	if len(reported) != 1 {
		t.Errorf("a stale page was reported as a page error: %v", reported)
	}
}
