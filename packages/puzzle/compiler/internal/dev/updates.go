package dev

import (
	"context"
	_ "embed"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/magic-spells/puzzle/compiler/internal/codegen"
)

// updates.go: the ordered record of what an open page has to do to match the
// source (D209). Every change a page must take has a revision. A page is served
// with the revision of the bundle on disk, applies updates in order, and asks
// for the ones it missed: those sent while it loaded, while its stream was
// down, or dropped from a full hub channel.

// updatesPath answers with the updates after ?rev=N.
const updatesPath = "/__puzzle/updates"

// maxUpdates bounds the record. A page further behind than that reloads.
const maxUpdates = 64

// pageUpdate takes a page from one revision to the next. Reload is the one that
// any page can take, whatever it missed.
type pageUpdate struct {
	From    int64               `json:"from"`
	To      int64               `json:"to"`
	Reload  bool                `json:"reload,omitempty"`
	CSS     []string            `json:"css,omitempty"`
	Modules []codegen.HotModule `json:"modules,omitempty"`
}

// errorPageRev marks the page served in place of one that could not be built. It
// matches no real revision, so that page reloads as soon as there is something
// to show.
const errorPageRev = 0

//go:embed client.js
var clientSource string

// reloadScript is injected into served HTML shells (never onto disk), with
// revMarker replaced by the page's revision. It subscribes to the SSE endpoint,
// draws build failures (D92), swaps stylesheets and templates (D209), and
// reloads the page for everything else, after asking the running app to
// snapshot its state (D57). The snapshot is best-effort: the reload always
// happens.
//
// One stream per origin. A browser allows six HTTP/1.1 connections per host,
// and a stream per tab held one each for the tab's whole life, so about six
// open dev tabs left every further request pending forever (a reload's own
// document request included). Tabs elect a leader with the Web Locks API: only
// the leader opens the EventSource, and it relays every hub event to the other
// tabs over a BroadcastChannel. The browser scopes lock and channel names to
// the page's origin, and the origin carries the port, so two dev servers never
// share a leader. When the leader goes, the lock passes to the next waiting
// tab, which opens the stream and gets the retained build error replayed. A tab
// that joins while a build is broken asks the leader for that error ("hello"),
// because the server's replay reaches only a new stream. Each tab draws its own
// overlay and applies its own updates. A page that reloads or leaves (pagehide)
// closes its stream and releases its lock first, so the connection is free for
// the next document request; a page restored from the back/forward cache
// (pageshow persisted) joins again. Without navigator.locks (an insecure origin
// such as a LAN IP) or BroadcastChannel, the tab opens its own stream.
var reloadScript = "<script>\n" + strings.NewReplacer(
	"__NAME__", reloadLockName,
	"__STYLE__", buildErrorStyle,
	"__RELOAD__", reloadPath,
	"__UPDATES__", updatesPath,
).Replace(clientSource) + "</script>"

// revMarker stands for the page's revision in reloadScript.
const revMarker = "__REV__"

type updateLog struct {
	send func(hubMessage)

	mu   sync.Mutex
	head int64
	// landed is the revision the files in dist/ match. It trails head between a
	// hot update and the bundle that follows it, so a page loaded in that gap
	// still receives the update.
	landed int64
	behind bool
	// failed: that bundle did not build. dist/ stays at landed until a later one
	// does, and that one reloads.
	failed bool
	// settled is closed when behind or failed changes, for waitLanded.
	settled chan struct{}
	log     []pageUpdate
}

// newUpdateLog starts at the clock, so a page left open by an earlier session
// is behind and reloads.
func newUpdateLog(send func(hubMessage)) *updateLog {
	start := time.Now().UnixMilli()
	return &updateLog{send: send, head: start, landed: start, settled: make(chan struct{})}
}

func (u *updateLog) push(up pageUpdate, event string) {
	up.From, up.To = u.head, u.head+1
	u.head++
	if !u.behind {
		u.landed = u.head
	}
	u.log = append(u.log, up)
	if len(u.log) > maxUpdates {
		u.log = append([]pageUpdate(nil), u.log[len(u.log)-maxUpdates:]...)
	}
	payload, _ := json.Marshal(up)
	// Sent under the lock, so pages see updates in revision order.
	u.send(hubMessage{event: event, payload: string(payload)})
}

// hot sends templates ahead of the bundle that will contain them; landedNow
// follows once that bundle is on disk.
func (u *updateLog) hot(modules []codegen.HotModule, css []string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.behind = u.behind || len(modules) > 0
	u.failed = false
	u.push(pageUpdate{CSS: css, Modules: modules}, hotEvent)
}

// stylesheets sends stylesheets that are already on disk.
func (u *updateLog) stylesheets(css []string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.push(pageUpdate{CSS: css}, hotEvent)
}

// reload sends a full page reload for the bundle on disk.
func (u *updateLog) reload() {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.settle(false)
	u.push(pageUpdate{Reload: true}, reloadEvent)
}

// settle ends the wait for a bundle. Callers hold u.mu.
func (u *updateLog) settle(failed bool) {
	u.behind, u.failed = u.behind && failed, failed
	close(u.settled)
	u.settled = make(chan struct{})
}

// buildFailed records that the bundle behind a hot update did not build.
func (u *updateLog) buildFailed() {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.settle(true)
}

// waitLanded returns once dist/ is not about to be replaced by the bundle behind a
// hot update. A static page that cannot take the update reloads, and would only
// get the old page again.
func (u *updateLog) waitLanded(ctx context.Context) {
	for {
		u.mu.Lock()
		wait, settled := u.behind && !u.failed, u.settled
		u.mu.Unlock()
		if !wait {
			return
		}
		select {
		case <-settled:
		case <-ctx.Done():
			return
		}
	}
}

// landedNow records that dist/ matches everything sent so far.
func (u *updateLog) landedNow() {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.settle(false)
	u.landed = u.head
}

// served is the revision to stamp on a page read from dist/ now.
func (u *updateLog) served() int64 {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.landed
}

// since returns what a page at rev has missed: the updates in order, or one
// reload when the record does not reach back to rev or holds a reload.
func (u *updateLog) since(rev int64) []pageUpdate {
	u.mu.Lock()
	defer u.mu.Unlock()
	// An update that broke the build may not run in the page either: the last good
	// page stays, under the build error, until a reload brings the fix.
	if rev == u.head || u.behind && u.failed && rev == u.landed {
		return []pageUpdate{}
	}
	for i, up := range u.log {
		if up.From != rev {
			continue
		}
		missed := append([]pageUpdate(nil), u.log[i:]...)
		for _, m := range missed {
			if m.Reload {
				return []pageUpdate{{From: rev, To: u.head, Reload: true}}
			}
		}
		return missed
	}
	return []pageUpdate{{From: rev, To: u.head, Reload: true}}
}

func (s *server) serveUpdates(w http.ResponseWriter, r *http.Request) {
	rev, err := strconv.ParseInt(r.URL.Query().Get("rev"), 10, 64)
	if err != nil {
		http.Error(w, "puzzle dev: rev must be a number", http.StatusBadRequest)
		return
	}
	missed := s.updates.since(rev)
	if rev == errorPageRev && s.currentBuildError() != "" {
		missed = []pageUpdate{} // nothing to reload into yet
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", devCacheControl)
	_ = json.NewEncoder(w).Encode(missed)
}
