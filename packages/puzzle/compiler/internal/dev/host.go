package dev

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/magic-spells/puzzle/compiler/internal/config"
	"github.com/magic-spells/puzzle/compiler/internal/keys"
	"github.com/magic-spells/puzzle/compiler/internal/serve"
	"github.com/magic-spells/puzzle/compiler/internal/ui"
)

// host.go: what outlives a session. An edit to puzzle.json changes what nearly
// everything in serveSession is built from, so the whole session is replaced. The
// listener, the terminal's key reader and the signal handler are not: the port
// must not move, and a second reader of stdin would swallow keypresses.

// errRestarting is the cause a session's context ends with when another follows.
var errRestarting = errors.New("puzzle dev: restarting")

type host struct {
	opts Options

	ln      net.Listener // nil until the first session serves
	port    int          // the port actually bound
	server  *http.Server
	failed  chan error      // the HTTP server stopped by itself
	signals chan os.Signal  // SIGINT, SIGTERM
	quit    <-chan struct{} // "q" was pressed; nil without a terminal

	// The edited puzzle.json the next session runs on: the reading that was
	// checked, since the file may be half written again by the time it starts.
	next     *config.Config
	nextText []byte

	ctx     context.Context
	stop    context.CancelFunc
	restore func() // puts the terminal back

	mu      sync.Mutex
	handler http.Handler
	ready   chan struct{} // closed once handler is set
}

func newHost(opts Options) *host {
	h := &host{
		opts:    opts,
		failed:  make(chan error, 1),
		signals: make(chan os.Signal, 1),
		ready:   make(chan struct{}),
	}
	h.ctx, h.stop = context.WithCancel(context.Background())
	return h
}

// serve answers requests with handler. The first call binds the port.
func (h *host) serve(handler http.Handler, stderr *ui.Printer) error {
	h.mu.Lock()
	h.handler = handler
	close(h.ready)
	h.mu.Unlock()
	if h.ln != nil {
		return nil
	}

	ln, err := serve.ListenHost(h.opts.Host, h.opts.Port, h.opts.StrictPort)
	if err != nil {
		return err
	}
	h.ln = ln
	// Everything downstream (banner, browser-open) must report the port actually
	// BOUND, not the one requested: they differ whenever the scan moved on, and
	// `--port 0` never had a real number to begin with.
	h.port = serve.BoundPort(ln, h.opts.Port)
	if h.port != h.opts.Port && h.opts.Port != 0 {
		logWarning(stderr, "port %d in use — serving on %d instead", h.opts.Port, h.port)
	}
	h.server = &http.Server{Addr: ln.Addr().String(), Handler: h}
	go func() {
		if err := h.server.Serve(ln); err != nil && err != http.ErrServerClosed {
			h.failed <- err
		}
	}()

	signal.Notify(h.signals, os.Interrupt, syscall.SIGTERM)
	// "press q to quit": put stdin into cbreak so a single 'q' keypress can end
	// the loop, but only when stdin is a real TTY (skipped on pipes/CI/Windows).
	// This must run BEFORE printReady so the banner only advertises the hint when
	// the listener is actually active.
	if restore, ok := keys.StdinCbreak(); ok {
		h.restore = restore
		h.quit = keys.Listen(h.ctx, os.Stdin)
	}
	return nil
}

// hold makes requests wait for the next serve.
func (h *host) hold() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.handler, h.ready = nil, make(chan struct{})
}

func (h *host) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h.mu.Lock()
	ready := h.ready
	h.mu.Unlock()
	select {
	case <-ready:
	case <-r.Context().Done():
		return
	case <-h.ctx.Done():
	}
	h.mu.Lock()
	handler := h.handler
	h.mu.Unlock()
	if handler == nil {
		http.Error(w, "puzzle dev: the server is stopping", http.StatusServiceUnavailable)
		return
	}
	handler.ServeHTTP(w, r)
}

// close shuts the server down. The last session's context has ended by now, so
// its event streams are closing and Shutdown drains the rest without hanging.
func (h *host) close() {
	h.stop()
	if h.restore != nil {
		h.restore()
	}
	if h.server == nil {
		return
	}
	signal.Stop(h.signals)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = h.server.Shutdown(ctx)
}
