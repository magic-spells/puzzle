package dev

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/magic-spells/puzzle/compiler/internal/codegen"
	"github.com/magic-spells/puzzle/compiler/internal/serve"
)

func quietLog() *updateLog { return newUpdateLog(func(hubMessage) {}) }

// A page loaded between a hot update and its bundle runs the older bundle, so it
// is stamped with the older revision and gets the update again.
func TestUpdateLogStampsPagesWithTheLandedRevision(t *testing.T) {
	u := quietLog()
	start := u.served()
	u.hot([]codegen.HotModule{{ID: "a"}}, nil)
	if got := u.served(); got != start {
		t.Fatalf("served = %d before the bundle landed, want %d", got, start)
	}
	// Tailwind may answer first; the bundle is still behind.
	u.stylesheets([]string{stylesheetPath})
	if got := u.served(); got != start {
		t.Fatalf("a stylesheet moved the landed revision to %d", got)
	}
	missed := u.since(start)
	if len(missed) != 2 || missed[0].Modules[0].ID != "a" || missed[1].CSS[0] != stylesheetPath {
		t.Fatalf("missed = %+v, want the module then the stylesheet", missed)
	}
	u.landedNow()
	if got := u.served(); got != start+2 {
		t.Fatalf("served = %d after landing, want %d", got, start+2)
	}
	if missed := u.since(u.served()); len(missed) != 0 {
		t.Fatalf("a current page missed %+v", missed)
	}
}

func TestUpdateLogSendsAPageThatIsTooFarBehindToReload(t *testing.T) {
	u := quietLog()
	start := u.served()
	u.stylesheets([]string{stylesheetPath})
	u.reload()
	u.stylesheets([]string{stylesheetPath})
	for _, rev := range []int64{start, 0, start - 5, start + 99} {
		missed := u.since(rev)
		if len(missed) != 1 || !missed[0].Reload {
			t.Fatalf("since(%d) = %+v, want one reload", rev, missed)
		}
	}
	for range maxUpdates + 1 {
		u.stylesheets([]string{stylesheetPath})
	}
	if missed := u.since(start + 2); len(missed) != 1 || !missed[0].Reload {
		t.Fatalf("a page past the record's end got %+v, want one reload", missed)
	}
}

func TestUpdatesEndpointAndPageStamp(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	srv := newServer(writeDist(t), serve.ModeSPA, ctx, nil)
	ts := httptest.NewServer(srv.handler())
	defer ts.Close()

	body, _ := get(t, ts.URL+"/")
	if want := "REV = " + strconv.FormatInt(srv.updates.served(), 10); !strings.Contains(body, want) {
		t.Fatalf("shell is not stamped with %q", want)
	}
	ask := func(rev int64) []pageUpdate {
		t.Helper()
		body, _ := get(t, ts.URL+updatesPath+"?rev="+strconv.FormatInt(rev, 10))
		var out []pageUpdate
		if err := json.Unmarshal([]byte(body), &out); err != nil {
			t.Fatalf("updates answered %q: %v", body, err)
		}
		return out
	}
	rev := srv.updates.served()
	srv.updates.stylesheets([]string{stylesheetPath})
	if got := ask(rev); len(got) != 1 || got[0].From != rev || got[0].To != rev+1 {
		t.Fatalf("updates = %+v", got)
	}
	// The error page waits while the build is broken, then reloads.
	srv.rememberBuildError("broken")
	if got := ask(errorPageRev); len(got) != 0 {
		t.Fatalf("error page was told %+v while the build is broken", got)
	}
	srv.rememberBuildError("")
	if got := ask(errorPageRev); len(got) != 1 || !got[0].Reload {
		t.Fatalf("error page was told %+v after the fix, want a reload", got)
	}
}

// A save that truncates and then writes must not be read in between, and an
// ordinary one must not wait for the multi-file interval.
func TestWatcherWaitsOutAHalfWrittenSave(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "a.pzl")
	if err := os.WriteFile(file, []byte("one"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	seen := make(chan string, 8)
	go runWatcher(ctx, []string{dir}, "", debounceInterval, func([]string) {
		data, _ := os.ReadFile(file)
		seen <- string(data)
	})
	time.Sleep(100 * time.Millisecond)

	if err := os.Truncate(file, 0); err != nil {
		t.Fatal(err)
	}
	time.Sleep(3 * saveInterval)
	if err := os.WriteFile(file, []byte("two"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-seen:
		if got != "two" {
			t.Fatalf("rebuilt from %q, want the finished save", got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no rebuild")
	}
}

// A static page that cannot take a hot update reloads. It must get the rebuilt page,
// and after a failed rebuild it must not be sent the same update again.
func TestUpdateLogHoldsPagesUntilTheBundleSettles(t *testing.T) {
	wait := func(u *updateLog) chan struct{} {
		done := make(chan struct{})
		go func() { u.waitLanded(context.Background()); close(done) }()
		return done
	}
	u := quietLog()
	<-wait(u) // nothing is coming
	for _, settle := range []func(){u.landedNow, u.reload, u.buildFailed} {
		u.hot([]codegen.HotModule{{ID: "a"}}, nil)
		waiting := wait(u)
		select {
		case <-waiting:
			t.Fatal("a page was served before the bundle landed")
		case <-time.After(20 * time.Millisecond):
		}
		settle()
		<-waiting
	}
	landed := u.served()
	if missed := u.since(landed); len(missed) != 0 {
		t.Fatalf("a page under a failed build was sent %+v", missed)
	}
	u.reload()
	if missed := u.since(landed); len(missed) != 1 || !missed[0].Reload {
		t.Fatalf("after the fix the page missed %+v, want one reload", missed)
	}
}
