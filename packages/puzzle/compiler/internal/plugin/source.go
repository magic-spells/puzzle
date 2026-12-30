package plugin

import (
	"os"
	"time"
)

// saveGap is the longest a source file may stay empty while an editor saves it.
const saveGap = 50 * time.Millisecond

// readSource reads a source file. Many editors save by emptying the file and
// then writing it, so during a run of quick saves a read can land in between.
// `puzzle dev` would take that for a real edit and reload the page, which loses
// typed text (D209). So an empty file is read again until it has text, for up
// to saveGap; one whose last change is older than that is really empty and
// costs a single short wait.
func readSource(path string) ([]byte, error) {
	src, err := os.ReadFile(path)
	for start := time.Now(); err == nil && len(src) == 0 && time.Since(start) < saveGap; {
		// Wait before looking at the time: a file being emptied can show its new
		// size while it still has the modification time of the save before.
		time.Sleep(2 * time.Millisecond)
		if src, err = os.ReadFile(path); err != nil || len(src) > 0 {
			break
		}
		if info, statErr := os.Stat(path); statErr != nil || time.Since(info.ModTime()) > saveGap {
			break
		}
	}
	return src, err
}
