package config

import (
	"strings"
	"testing"
)

func TestLoadConfigComments(t *testing.T) {
	cfg, err := LoadConfig(writeConfig(t, "\ufeff// the app's settings\r\n{\r\n"+
		"\t/* \"styles\": off,\r\n\t   until v2 */\r\n"+
		"\t\"site\": \"https://example.com\", // no trailing slash, \"origin\" only\r\n"+
		"\t\"env\": {\n\t\t\"URL\": \"http://localhost//a/*b*/\", // \"X\": 1\n\t\t\"QUOTE\": \"a\\\"//b\"\n\t},\n"+
		"\t\"output\": /**/ \"static\"\n}\n// the end"))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Site != "https://example.com" || cfg.Output != "static" {
		t.Errorf("site = %q, output = %q", cfg.Site, cfg.Output)
	}
	for key, want := range map[string]string{"URL": `"http://localhost//a/*b*/"`, "QUOTE": `"a\"//b"`} {
		if got := string(cfg.Env[key]); got != want {
			t.Errorf("env.%s = %s, want %s", key, got, want)
		}
	}
}

// Errors keep the file's own line and column when comments come before them.
func TestLoadConfigCommentsKeepPositions(t *testing.T) {
	for _, tc := range []struct{ name, body, want string }{
		{"unknown key", "{\n\t// \"styles\"\n\t/* \"é\" */ \"style\": {}\n}\n", `puzzle.json:3:12: unknown key "style" — did you mean "styles"?`},
		{"syntax", "{\n\t/* é\n\t */ \"output\": 'static'\n}\n", `puzzle.json:3:16: invalid character '\''`},
		{"trailing comma", "{\n\t\"output\": \"static\", // one page each\n}\n", "puzzle.json:3:1: invalid character '}' looking for beginning of object key string (JSON allows no trailing comma)"},
		{"never closed", "{\n\t/* note\n}\n", "puzzle.json:2:2: this comment is never closed (add */)"},
		{"half a comment", "{\n\t/ note\n}\n", "puzzle.json:2:2: invalid character '/'"},
		{"unclosed string", "{\n\t\"output: 1,\n\t\"a\": \"/*\"\n}\n", `puzzle.json:2:13: invalid character '\n' in string literal`},
		{"only a comment", "// {}\n", "puzzle.json:1:6: unexpected end of JSON input"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := LoadConfig(writeConfig(t, tc.body))
			if err == nil || !strings.HasPrefix(err.Error(), tc.want) {
				t.Fatalf("error = %v, want prefix %q", err, tc.want)
			}
		})
	}
}
