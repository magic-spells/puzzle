package plugin

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestReadSourceReturnsAFileThatIsReallyEmpty(t *testing.T) {
	path := filepath.Join(t.TempDir(), "a.pzl")
	if err := os.WriteFile(path, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if src, err := readSource(path); err != nil || len(src) != 0 {
		t.Fatalf("readSource = %q, %v", src, err)
	}
	old := time.Now().Add(-time.Hour)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	if src, err := readSource(path); err != nil || len(src) != 0 {
		t.Fatalf("readSource = %q, %v", src, err)
	}
	if took := time.Since(start); took >= saveGap {
		t.Errorf("an old empty file was waited for: %v", took)
	}
	if _, err := readSource(path + ".gone"); !os.IsNotExist(err) {
		t.Errorf("missing file: %v", err)
	}
}
