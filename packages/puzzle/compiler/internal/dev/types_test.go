package dev

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/magic-spells/puzzle/compiler/internal/check"
	"github.com/magic-spells/puzzle/compiler/internal/config"
	"github.com/magic-spells/puzzle/compiler/internal/ui"
)

func TestTypeCheckerStopsAnOlderRun(t *testing.T) {
	started := make(chan struct{}, 1)
	runs := 0
	c := &typeChecker{stdout: ui.New(os.Stdout), stderr: ui.New(os.Stderr)}
	c.run = func(ctx context.Context, _ string) (int, error) {
		runs++ // no lock: two runs at once would be a race
		if runs == 1 {
			started <- struct{}{}
			<-ctx.Done()
			return 0, ctx.Err()
		}
		return 1, &check.TypeErrors{Text: "app/A.pzl:1:2: wrong\n  because\napp/B.pzl:1:2: wrong"}
	}
	c.start(context.Background())
	<-started
	c.start(context.Background())
	<-c.done
	if runs != 2 || c.last == "" {
		t.Fatalf("runs = %d, last = %q; want the second run's report", runs, c.last)
	}
	var found *check.TypeErrors
	if _, err := c.run(context.Background(), ""); !errors.As(err, &found) || found.Count() != 2 {
		t.Fatalf("a diagnostic's continuation line was counted: %d", found.Count())
	}
	c.stop()
}

// A save makes the run in progress out of date, however long its rebuild takes.
func TestTypeCheckerInterruptedRunReportsNothing(t *testing.T) {
	started, finish := make(chan struct{}), make(chan struct{})
	c := &typeChecker{stdout: ui.New(os.Stdout), stderr: ui.New(os.Stderr)}
	c.run = func(context.Context, string) (int, error) {
		close(started)
		<-finish
		return 1, &check.TypeErrors{Text: "app/A.pzl:1:2: already fixed"}
	}
	c.start(context.Background())
	<-started
	c.interrupt()
	close(finish)
	<-c.done
	if c.last != "" {
		t.Fatalf("reported %q", c.last)
	}
}

func TestTypeCheckerIsForTypeScriptApps(t *testing.T) {
	on, off := true, false
	app := func(entry string, typescript bool) string {
		root := t.TempDir()
		write := func(rel string) {
			path := filepath.Join(root, filepath.FromSlash(rel))
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, nil, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		write(entry)
		if typescript {
			write("node_modules/typescript/bin/tsc")
		}
		return root
	}
	for _, c := range []struct {
		name  string
		root  string
		check *bool
		want  bool
	}{
		{"typescript app", app("app/app.ts", true), nil, true},
		{"typescript app, turned off", app("app/app.ts", true), &off, false},
		{"typescript not installed", app("app/app.ts", false), nil, false},
		{"javascript app", app("app/app.js", true), nil, false},
		{"javascript app, turned on", app("app/app.js", true), &on, true},
	} {
		got := newTypeChecker(c.root, config.Config{Dev: config.Dev{Check: c.check}}, nil, nil)
		if (got != nil) != c.want {
			t.Errorf("%s: checker = %v, want %v", c.name, got != nil, c.want)
		}
	}
}
