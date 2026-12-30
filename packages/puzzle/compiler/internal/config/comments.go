package config

import (
	"bytes"
	"fmt"
	"unicode/utf8"
)

// blankComments replaces each // and /* */ comment in a puzzle.json with spaces,
// one per character and with its line breaks kept, so what is left is JSON whose
// every line and column is still the file's.
func blankComments(data []byte) ([]byte, error) {
	if !bytes.Contains(data, []byte("//")) && !bytes.Contains(data, []byte("/*")) {
		return data, nil
	}
	out := make([]byte, 0, len(data))
	inString := false
	for i := 0; i < len(data); {
		rest := data[i:]
		var length int
		switch {
		case inString:
			switch {
			case rest[0] == '\\' && len(rest) > 1:
				out = append(out, rest[:2]...)
				i += 2
				continue
			case rest[0] == '"', rest[0] == '\n': // a line break is an error JSON reports
				inString = false
			}
		case rest[0] == '"':
			inString = true
		case bytes.HasPrefix(rest, []byte("//")):
			if length = bytes.IndexByte(rest, '\n'); length < 0 {
				length = len(rest)
			}
		case bytes.HasPrefix(rest, []byte("/*")):
			end := bytes.Index(rest[2:], []byte("*/"))
			if end < 0 {
				line, col := position(data, i)
				return nil, fmt.Errorf("%s:%d:%d: this comment is never closed (add */)", ConfigFileName, line, col)
			}
			length = end + 4
		}
		if length == 0 {
			out = append(out, rest[0])
			i++
			continue
		}
		for comment := rest[:length]; len(comment) > 0; {
			char, size := utf8.DecodeRune(comment)
			if char == '\n' {
				out = append(out, '\n')
			} else {
				out = append(out, ' ')
			}
			comment = comment[size:]
		}
		i += length
	}
	return out, nil
}
