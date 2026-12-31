package dev

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"

	"github.com/magic-spells/puzzle/compiler/internal/build"
	"github.com/magic-spells/puzzle/compiler/internal/check"
	"github.com/magic-spells/puzzle/compiler/internal/config"
	"github.com/magic-spells/puzzle/compiler/internal/ui"
	"github.com/magic-spells/puzzle/packages/puzzle-lang/textutil"
)

// typeChecker runs `puzzle check` behind the dev loop (D165): once at startup and
// after every save that built. It runs beside the rebuilds, never before one, so
// a page is never held for it, and a new save stops a run still going. A nil
// *typeChecker does nothing.
type typeChecker struct {
	root           string
	stdout, stderr *ui.Printer
	run            func(ctx context.Context, root string) (int, error)

	mu     sync.Mutex
	cancel context.CancelFunc
	done   chan struct{} // closed when the current run has ended
	last   string        // what the last finished run reported
}

// newTypeChecker returns nil when the app has no type check to run: `dev.check`
// is off, or it is unset and the app is not TypeScript or has not installed it.
func newTypeChecker(root string, cfg config.Config, stdout, stderr *ui.Printer) *typeChecker {
	if on := cfg.Dev.Check; on != nil {
		if !*on {
			return nil
		}
	} else if entry, err := build.ResolveEntry(root); err != nil || !isTypeScript(entry) || !check.HasTypeScript(root) {
		return nil
	}
	return &typeChecker{root: root, stdout: stdout, stderr: stderr, run: check.RunDev}
}

func isTypeScript(entry string) bool {
	return len(entry) > 3 && entry[len(entry)-3:] == ".ts"
}

// start checks the sources as they are now, in the background.
func (t *typeChecker) start(parent context.Context) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	previous := t.done
	if t.cancel != nil {
		t.cancel()
	}
	ctx, cancel := context.WithCancel(parent)
	done := make(chan struct{})
	t.cancel, t.done = cancel, done
	go func() {
		defer close(done)
		defer cancel()
		if previous != nil {
			<-previous // both write the same workspace
		}
		if ctx.Err() != nil {
			return
		}
		_, err := t.run(ctx, t.root)
		t.report(ctx, err)
	}()
}

// interrupt ends the current run without waiting, so that it cannot report on
// sources that have changed since.
func (t *typeChecker) interrupt() {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.cancel != nil {
		t.cancel()
	}
}

// stop ends the current run and waits for it.
func (t *typeChecker) stop() {
	if t == nil {
		return
	}
	t.mu.Lock()
	cancel, done := t.cancel, t.done
	t.mu.Unlock()
	if cancel != nil {
		cancel()
		<-done
	}
}

// report prints what changed since the last run: the errors, or that they are gone.
func (t *typeChecker) report(ctx context.Context, err error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if ctx.Err() != nil {
		return // a newer save's run reports instead
	}
	message := ""
	if err != nil {
		message = err.Error()
	}
	repeated := message == t.last
	hadErrors := t.last != ""
	t.last = message

	var found *check.TypeErrors
	switch {
	case err == nil:
		if hadErrors {
			logInfo(t.stdout, "no type errors")
		}
	case !errors.As(err, &found):
		if !repeated {
			logWarning(t.stderr, "type check could not run: %v", err)
		}
	case repeated:
		n := found.Count()
		logInfo(t.stdout, "the same %d type error%s", n, textutil.Plural(n))
	default:
		n := found.Count()
		logWarning(t.stderr, "%d type error%s", n, textutil.Plural(n))
		fmt.Fprintln(os.Stderr, message)
	}
}
