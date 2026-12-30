package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestLoadConfigRejectsUnknownKeys(t *testing.T) {
	for name, tc := range map[string]struct{ config, want string }{
		"near miss": {
			"{\n\t\"style\": { \"use\": [\"tailwindcss\"] }\n}",
			`puzzle.json:2:2: unknown key "style" — did you mean "styles"?`,
		},
		"wrong case": {
			`{ "Output": "static" }`,
			`puzzle.json:1:3: unknown key "Output" — did you mean "output"?`,
		},
		"after a BOM": {
			"\ufeff{ \"outptu\": \"static\" }",
			`puzzle.json:1:3: unknown key "outptu" — did you mean "output"?`,
		},
		"nested": {
			`{ "build": { "splitting": true, "sourcemaps": true } }`,
			`puzzle.json:1:33: unknown key "sourcemaps" in "build" — did you mean "sourceMap"?`,
		},
		"wrong block": {
			`{ "splitting": true }`,
			`puzzle.json:1:3: unknown key "splitting" — it belongs inside "build"`,
		},
		"too deep": {
			`{ "build": { "output": "static" } }`,
			`puzzle.json:1:14: unknown key "output" in "build" — it belongs at the top level`,
		},
		"nothing close": {
			`{ "styles": { "use": [], "minify": true } }`,
			`puzzle.json:1:26: unknown key "minify" in "styles" — the keys here are use`,
		},
		"proxy entry": {
			`{ "dev": { "proxy": { "/api": { "target": "http://localhost:1", "ws": true } } } }`,
			`puzzle.json:1:65: unknown key "ws" in "dev.proxy./api" — the keys here are changeOrigin, target`,
		},
		"i18n": {
			`{ "i18n": { "locales": ["en"], "defaultLocale": "en", "detects": false } }`,
			`puzzle.json:1:55: unknown key "detects" in "i18n" — did you mean "detect"?`,
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := LoadConfig(writeConfig(t, tc.config))
			if err == nil || err.Error() != tc.want {
				t.Fatalf("got  %v\nwant %s", err, tc.want)
			}
		})
	}
}

// The names inside env and dev.proxy are the app's own, and "$schema" is for the
// editor.
func TestLoadConfigAcceptsAppNamedKeys(t *testing.T) {
	if _, err := LoadConfig(writeConfig(t, `{
		"$schema": "./node_modules/@magic-spells/puzzle/puzzle.schema.json",
		"env": { "style": "x", "API_URL": "y" },
		"dev": { "proxy": { "/style": "http://localhost:1" } }
	}`)); err != nil {
		t.Fatal(err)
	}
}

// The schema editors read has to name the same keys the loader accepts.
func TestSchemaMatchesKeys(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "puzzle.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	var schema schemaNode
	if err := json.Unmarshal(data, &schema); err != nil {
		t.Fatal(err)
	}
	compareSchema(t, "", &schema, configKeys)
}

type schemaNode struct {
	Properties           map[string]*schemaNode `json:"properties"`
	AdditionalProperties json.RawMessage        `json:"additionalProperties"`
	AnyOf                []*schemaNode          `json:"anyOf"`
}

func compareSchema(t *testing.T, path string, node *schemaNode, shape *keySet) {
	t.Helper()
	if shape == nil {
		if node.Properties != nil {
			t.Errorf("%s: the schema lists keys the loader does not check", path)
		}
		return
	}
	if shape.each != nil {
		var each schemaNode
		if err := json.Unmarshal(node.AdditionalProperties, &each); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		for _, option := range each.AnyOf {
			if option.Properties != nil {
				each = *option
			}
		}
		compareSchema(t, path+".*", &each, shape.each)
		return
	}
	if got := strings.TrimSpace(string(node.AdditionalProperties)); got != "false" {
		t.Errorf("%s: additionalProperties = %s, want false", path, got)
	}
	got, want := map[string]bool{}, map[string]bool{}
	for name := range node.Properties {
		got[name] = true
	}
	for name := range shape.keys {
		want[name] = true
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%s: schema keys %v, loader keys %v", path, got, want)
	}
	for name, next := range shape.keys {
		compareSchema(t, path+"."+name, node.Properties[name], next)
	}
}
