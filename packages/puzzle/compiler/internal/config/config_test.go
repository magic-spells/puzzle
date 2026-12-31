package config

import (
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// writeConfig writes a puzzle.json into a fresh temp app root.
func writeConfig(t *testing.T, body string) string {
	t.Helper()
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, ConfigFileName), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	return root
}

func TestLoadConfigNoFile(t *testing.T) {
	// No puzzle.json: zero-config defaults, no error.
	cfg, err := LoadConfig(t.TempDir())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.TailwindEnabled() {
		t.Error("expected Tailwind disabled with no config file")
	}
	if len(cfg.Styles.Use) != 0 {
		t.Errorf("expected empty Styles.Use, got %v", cfg.Styles.Use)
	}
	if cfg.Build.SourceMap {
		t.Error("expected build.sourceMap disabled with no config file")
	}
}

func TestLoadConfigValidTailwind(t *testing.T) {
	root := writeConfig(t, `{ "styles": { "use": ["tailwindcss"] } }`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !cfg.TailwindEnabled() {
		t.Fatalf("expected Tailwind enabled, got Styles.Use=%v", cfg.Styles.Use)
	}
}

func TestLoadConfigEmptyDefault(t *testing.T) {
	// A config that exports nothing relevant is valid and enables nothing.
	root := writeConfig(t, `{}`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.TailwindEnabled() {
		t.Error("expected Tailwind disabled for empty config")
	}
}

func TestLoadConfigMalformed(t *testing.T) {
	// The error points at the line and column, and names the JavaScript habits a
	// moved config is likely to keep.
	for _, tc := range []struct{ name, body, want string }{
		{"unclosed", "{ \"styles\": { \"use\": [ };\n", `puzzle.json:1:24: invalid character '}'`},
		{"single quotes", "{\n\t\"output\": 'static'\n}\n", `puzzle.json:2:12: invalid character '\''`},
		{"trailing comma", "{\n\t\"output\": \"static\",\n}\n", "puzzle.json:3:1: invalid character '}' looking for beginning of object key string (JSON allows no trailing comma)"},
		{"empty", "", "puzzle.json:1:1: unexpected end of JSON input"},
		{"array", "[]", "puzzle.json must hold a JSON object; got array"},
		{"wrong type", `{ "styles": "tailwindcss" }`, "puzzle.json: styles has the wrong type (string)"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := LoadConfig(writeConfig(t, tc.body))
			if err == nil || !strings.HasPrefix(err.Error(), tc.want) {
				t.Fatalf("error = %v, want prefix %q", err, tc.want)
			}
		})
	}
}

// A puzzle.config.js left from before 0.12 must not be silently ignored: the
// app would lose Tailwind, its output mode and everything else it declares.
func TestLoadConfigOldFile(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, oldConfigFileName), []byte("export default {};\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadConfig(root); err == nil || !strings.Contains(err.Error(), "move its settings to puzzle.json") {
		t.Fatalf("error = %v, want the move message", err)
	}
	if err := os.WriteFile(filepath.Join(root, ConfigFileName), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadConfig(root); err != nil {
		t.Fatalf("puzzle.json is present, got %v", err)
	}
}

func TestLoadConfigByteOrderMark(t *testing.T) {
	cfg, err := LoadConfig(writeConfig(t, "\ufeff{ \"output\": \"static\" }"))
	if err != nil || cfg.Output != "static" {
		t.Fatalf("output = %q, error %v", cfg.Output, err)
	}
}

func TestLoadConfigObjectEntryNotInV1(t *testing.T) {
	// The object form (the deferred Sass pipeline shape) is parsed and rejected.
	root := writeConfig(t, `{ "styles": { "use": [{ "name": "sass", "input": "./main.scss" }] } }`)
	_, err := LoadConfig(root)
	if err == nil {
		t.Fatal("expected a not-in-v1 error for an object styles.use entry")
	}
	if !strings.Contains(err.Error(), "not supported in v1") {
		t.Errorf("expected a 'not supported in v1' message, got: %v", err)
	}
	if !strings.Contains(err.Error(), "sass") {
		t.Errorf("expected the error to name the deferred entry, got: %v", err)
	}
}

func TestLoadConfigNonTailwindStringNotInV1(t *testing.T) {
	// A recognized-but-deferred string entry names itself in the error.
	root := writeConfig(t, `{ "styles": { "use": ["postcss"] } }`)
	_, err := LoadConfig(root)
	if err == nil {
		t.Fatal("expected a not-in-v1 error for a non-tailwind string entry")
	}
	if !strings.Contains(err.Error(), "postcss") || !strings.Contains(err.Error(), "not supported in v1") {
		t.Errorf("expected a message naming 'postcss' as unsupported, got: %v", err)
	}
}

func TestLoadConfigDropConsole(t *testing.T) {
	// Explicit boolean values parse and are readable via DropConsole().
	tests := []struct {
		name string
		body string
		want bool
	}{
		{
			name: "false opts out",
			body: `{ "build": { "dropConsole": false } }`,
			want: false,
		},
		{
			name: "true opts in",
			body: `{ "build": { "dropConsole": true } }`,
			want: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			root := writeConfig(t, tt.body)
			cfg, err := LoadConfig(root)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got := cfg.DropConsole(); got != tt.want {
				t.Errorf("DropConsole() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestLoadConfigDropConsoleDefaultsTrue(t *testing.T) {
	// build.dropConsole absent (build block omitted entirely) defaults to true —
	// the v1 behavior of stripping console.* from production bundles.
	root := writeConfig(t, `{ "styles": { "use": ["tailwindcss"] } }`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !cfg.DropConsole() {
		t.Error("expected DropConsole() true when build.dropConsole is absent")
	}
}

func TestLoadConfigNoFileDropConsoleDefaultsTrue(t *testing.T) {
	// No config file at all: the zero Config must still report the default.
	cfg, err := LoadConfig(t.TempDir())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !cfg.DropConsole() {
		t.Error("expected DropConsole() true with no config file")
	}
}

func TestLoadConfigDropConsoleNonBooleanRejected(t *testing.T) {
	// A non-boolean build.dropConsole is rejected with a message naming the key.
	root := writeConfig(t, `{ "build": { "dropConsole": "no" } }`)
	_, err := LoadConfig(root)
	if err == nil {
		t.Fatal("expected an error for a non-boolean build.dropConsole")
	}
	if !strings.Contains(err.Error(), "build.dropConsole") {
		t.Errorf("error should name build.dropConsole, got: %v", err)
	}
	if !strings.Contains(err.Error(), "must be a boolean") {
		t.Errorf("expected a 'must be a boolean' message, got: %v", err)
	}
}

func TestLoadConfigSourceMap(t *testing.T) {
	root := writeConfig(t, `{ "build": { "sourceMap": true } }`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !cfg.Build.SourceMap {
		t.Error("expected build.sourceMap enabled")
	}
}

func TestLoadConfigSourceMapNonBooleanRejected(t *testing.T) {
	root := writeConfig(t, `{ "build": { "sourceMap": "yes" } }`)
	_, err := LoadConfig(root)
	if err == nil {
		t.Fatal("expected an error for a non-boolean build.sourceMap")
	}
	if !strings.Contains(err.Error(), "build.sourceMap") || !strings.Contains(err.Error(), "must be a boolean") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestLoadConfigSplitting(t *testing.T) {

	t.Run("absent means false", func(t *testing.T) {
		cfg, err := LoadConfig(writeConfig(t, `{}`))
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if cfg.Splitting() {
			t.Fatal("splitting must default to false")
		}
		if cfg.Build.Splitting != nil {
			t.Errorf("Build.Splitting = %v, want nil (unset)", *cfg.Build.Splitting)
		}
	})

	t.Run("null means unset", func(t *testing.T) {
		cfg, err := LoadConfig(writeConfig(t, `{ "build": { "splitting": null } }`))
		if err != nil {
			t.Fatalf("a null value should be treated as unset, got error: %v", err)
		}
		if cfg.Splitting() {
			t.Fatal("null must mean unset, not true")
		}
		if cfg.Build.Splitting != nil {
			t.Errorf("Build.Splitting = %v, want nil (unset)", *cfg.Build.Splitting)
		}
	})

	t.Run("explicit true", func(t *testing.T) {
		cfg, err := LoadConfig(writeConfig(t, `{ "build": { "splitting": true } }`))
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if !cfg.Splitting() {
			t.Fatal("explicit true must enable splitting")
		}
	})

	t.Run("explicit false", func(t *testing.T) {
		cfg, err := LoadConfig(writeConfig(t, `{ "build": { "splitting": false } }`))
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if cfg.Splitting() {
			t.Fatal("explicit false must keep splitting off")
		}
		if cfg.Build.Splitting == nil || *cfg.Build.Splitting {
			t.Error("Build.Splitting should record the explicit false")
		}
	})

	t.Run("non-boolean rejected", func(t *testing.T) {
		_, err := LoadConfig(writeConfig(t, `{ "build": { "splitting": "yes" } }`))
		if err == nil {
			t.Fatal("expected an error for a non-boolean build.splitting")
		}
		if !strings.Contains(err.Error(), "build.splitting") || !strings.Contains(err.Error(), "must be a boolean") {
			t.Fatalf("want boolean-type error naming build.splitting, got %v", err)
		}
	})
}

func TestLoadConfigHashNames(t *testing.T) {
	t.Run("no config file", func(t *testing.T) {
		cfg, err := LoadConfig(t.TempDir())
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if !cfg.HashNames() || cfg.Build.HashNames != nil {
			t.Fatal("hashNames must be unset and default to true without a config file")
		}
	})

	for _, tt := range []struct {
		name string
		body string
		want bool
		set  bool
	}{
		{name: "absent means true", body: `{}`, want: true},
		{name: "absent with splitting true", body: `{ "build": { "splitting": true } }`, want: true},
		{name: "absent ignores splitting false", body: `{ "build": { "splitting": false } }`, want: true},
		{name: "null means unset", body: `{ "build": { "hashNames": null } }`, want: true},
		{name: "explicit false without splitting", body: `{ "build": { "hashNames": false } }`, set: true},
		{name: "explicit true without splitting", body: `{ "build": { "hashNames": true } }`, want: true, set: true},
		{name: "explicit false overrides splitting", body: `{ "build": { "splitting": true, "hashNames": false } }`, set: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			cfg, err := LoadConfig(writeConfig(t, tt.body))
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got := cfg.HashNames(); got != tt.want {
				t.Errorf("HashNames() = %v, want %v", got, tt.want)
			}
			if (cfg.Build.HashNames != nil) != tt.set {
				t.Fatalf("Build.HashNames set = %v, want %v", cfg.Build.HashNames != nil, tt.set)
			}
			if tt.set && *cfg.Build.HashNames != tt.want {
				t.Errorf("Build.HashNames = %v, want %v", *cfg.Build.HashNames, tt.want)
			}
		})
	}

	t.Run("non-boolean rejected", func(t *testing.T) {
		for _, value := range []string{`"yes"`, "1", "[]", "{}"} {
			t.Run(value, func(t *testing.T) {
				_, err := LoadConfig(writeConfig(t, `{ "build": { "hashNames": `+value+` } }`))
				if err == nil {
					t.Fatal("expected an error for a non-boolean build.hashNames")
				}
				if !strings.Contains(err.Error(), "build.hashNames") || !strings.Contains(err.Error(), "must be a boolean") {
					t.Fatalf("want boolean-type error naming build.hashNames, got %v", err)
				}
			})
		}
	})
}

func TestLoadConfigDevProxy(t *testing.T) {
	// The string form is the target alone. The object form is Vite's.
	root := writeConfig(t, `{ "dev": { "proxy": { "/api": "http://localhost:3091", "/auth": { "target": "https://auth.test", "changeOrigin": true }, "/ws": { "target": "http://localhost:3092" } } } }`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := map[string]Proxy{
		"/api":  {Target: "http://localhost:3091"},
		"/auth": {Target: "https://auth.test", ChangeOrigin: true},
		"/ws":   {Target: "http://localhost:3092"},
	}
	if !maps.Equal(cfg.Dev.Proxy, want) {
		t.Fatalf("Dev.Proxy = %+v, want %+v", cfg.Dev.Proxy, want)
	}
}

func TestLoadConfigDevProxyChangeOriginMustBeBoolean(t *testing.T) {
	root := writeConfig(t, `{ "dev": { "proxy": { "/api": { "target": "http://localhost:3091", "changeOrigin": "yes" } } } }`)
	_, err := LoadConfig(root)
	if err == nil || !strings.Contains(err.Error(), `dev.proxy changeOrigin for "/api" must be a boolean; got "yes"`) {
		t.Fatalf("want the changeOrigin type error, got %v", err)
	}
}

func TestLoadConfigNullBehavesAsUnset(t *testing.T) {
	// A JSON null is "the key was not set", not "the key was set to the zero
	// value": json.Unmarshal of null into a scalar is a no-op that returns no
	// error, so a null used to leave dropConsole pointing at false (shipping every
	// console call) and output at the unsupported "".
	tests := []struct {
		name string
		body string
	}{
		{
			name: "dropConsole null",
			body: `{ "build": { "dropConsole": null } }`,
		},
		{
			name: "sourceMap null",
			body: `{ "build": { "sourceMap": null } }`,
		},
		{
			name: "output null",
			body: `{ "output": null }`,
		},
		{
			name: "all three null",
			body: `{ "build": { "dropConsole": null, "sourceMap": null }, "output": null }`,
		},
		{
			name: "proxy target from an unset variable",
			body: `{ "dev": { "proxy": { "/api": "${PUZZLE_TEST_UNSET}", "/auth": { "target": "${PUZZLE_TEST_UNSET}/auth" } } } }`,
		},
		{
			name: "proxy target unset in either form",
			body: `{ "dev": { "proxy": { "/api": { "changeOrigin": true }, "/auth": null } } }`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg, err := LoadConfig(writeConfig(t, tt.body))
			if err != nil {
				t.Fatalf("an unset value should load without error: %v", err)
			}
			if !cfg.DropConsole() {
				t.Error("DropConsole() = false, want the unset default true")
			}
			if cfg.Build.DropConsole != nil {
				t.Errorf("Build.DropConsole = %v, want nil (unset)", *cfg.Build.DropConsole)
			}
			if cfg.Build.SourceMap {
				t.Error("Build.SourceMap = true, want the unset default false")
			}
			if cfg.Output != "" {
				t.Errorf("Output = %q, want the unset default \"\"", cfg.Output)
			}
			if len(cfg.Dev.Proxy) != 0 {
				t.Errorf("Dev.Proxy = %v, want no proxied prefix", cfg.Dev.Proxy)
			}
		})
	}
}

func TestLoadConfigExplicitBooleansStillWinOverNull(t *testing.T) {
	// The null handling must not swallow explicit values: false stays false and
	// true stays true, alongside a null sibling.
	root := writeConfig(t, `{ "build": { "dropConsole": false, "sourceMap": true }, "output": null }`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.DropConsole() {
		t.Error("DropConsole() = true, want the explicit false")
	}
	if !cfg.Build.SourceMap {
		t.Error("Build.SourceMap = false, want the explicit true")
	}
	if cfg.Output != "" {
		t.Errorf("Output = %q, want the unset default \"\"", cfg.Output)
	}
}

func TestLoadConfigDevProxyPrefixMustStartWithSlash(t *testing.T) {
	root := writeConfig(t, `{ "dev": { "proxy": { "api": "http://localhost:3091" } } }`)
	_, err := LoadConfig(root)
	if err == nil {
		t.Fatal("expected an error for a dev.proxy prefix without a leading slash")
	}
	if !strings.Contains(err.Error(), `dev.proxy prefix "api" must start with '/'`) {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestLoadConfigDevProxyTargetMustBeAbsoluteHTTPURL(t *testing.T) {
	// The object form's target follows the string form's rule, a non-string
	// target fails it too, and the message shows the whole entry.
	for _, entry := range []string{`"localhost:3091"`, `3091`, `{ "target": "localhost:3091" }`, `{ "target": 3091 }`} {
		t.Run(entry, func(t *testing.T) {
			_, err := LoadConfig(writeConfig(t, `{ "dev": { "proxy": { "/api": `+entry+` } } }`))
			if err == nil || !strings.Contains(err.Error(), `dev.proxy target for "/api" must be an absolute http or https URL; got `) {
				t.Fatalf("want the target error, got %v", err)
			}
		})
	}
}

func TestLoadConfigDevProxyRootPrefixRejected(t *testing.T) {
	// A root proxy hands the whole origin to the backend — app shell, bundles, and
	// the live-reload stream included — and used to reach http.ServeMux as the
	// empty pattern "", panicking `puzzle dev`. It is rejected here instead.
	for _, prefix := range []string{"/", "//"} {
		t.Run(prefix, func(t *testing.T) {
			root := writeConfig(t, `{ "dev": { "proxy": { "`+prefix+`": "http://localhost:3091" } } }`)
			_, err := LoadConfig(root)
			if err == nil {
				t.Fatal("expected an error for a root dev.proxy prefix")
			}
			if !strings.Contains(err.Error(), "would proxy every request") {
				t.Fatalf("unexpected error: %v", err)
			}
			if !strings.Contains(err.Error(), `"`+prefix+`"`) {
				t.Fatalf("error should name the offending prefix, got: %v", err)
			}
		})
	}
}

func TestLoadConfigDevProxyDuplicateAfterNormalizationRejected(t *testing.T) {
	// '/api' and '/api/' name the same subtree; dev registers one normalized
	// pattern per prefix, and the second registration would panic the ServeMux.
	root := writeConfig(t, `{ "dev": { "proxy": { "/api": "http://localhost:3091", "/api/": "http://localhost:3092" } } }`)
	_, err := LoadConfig(root)
	if err == nil {
		t.Fatal("expected an error for two dev.proxy prefixes that normalize to the same route")
	}
	if !strings.Contains(err.Error(), "are the same route") {
		t.Fatalf("unexpected error: %v", err)
	}
	if !strings.Contains(err.Error(), `"/api"`) || !strings.Contains(err.Error(), `"/api/"`) {
		t.Fatalf("error should name both offending prefixes, got: %v", err)
	}
}

func TestLoadConfigDevProxyTrailingSlashAndSiblingsAccepted(t *testing.T) {
	// A single trailing-slash prefix is fine, and distinct prefixes that merely
	// share a parent are not duplicates.
	root := writeConfig(t, `{ "dev": { "proxy": { "/api/": "http://localhost:3091", "/api-v2": "http://localhost:3092", "/auth": "https://auth.test" } } }`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got := cfg.Dev.Proxy["/api/"].Target; got != "http://localhost:3091" {
		t.Fatalf("Dev.Proxy[/api/].Target = %q, want http://localhost:3091", got)
	}
	if len(cfg.Dev.Proxy) != 3 {
		t.Fatalf("Dev.Proxy = %v, want all three prefixes preserved", cfg.Dev.Proxy)
	}
}

func TestLoadConfigOutputStatic(t *testing.T) {
	// output: 'static' is preserved for the build-mode resolver.
	root := writeConfig(t, `{ "output": "static" }`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.Output != "static" {
		t.Fatalf("Output = %q, want %q", cfg.Output, "static")
	}
}

func TestLoadConfigOutputHybrid(t *testing.T) {
	// output: 'hybrid' is preserved for the build-mode resolver.
	root := writeConfig(t, `{ "output": "hybrid" }`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.Output != "hybrid" {
		t.Fatalf("Output = %q, want %q", cfg.Output, "hybrid")
	}
}

func TestLoadConfigOutputInvalidNamesBothModes(t *testing.T) {
	// The rejection message for an unsupported value must name BOTH allowed modes
	// so the door to the renamed 'hybrid' is discoverable.
	root := writeConfig(t, `{ "output": "server" }`)
	_, err := LoadConfig(root)
	if err == nil {
		t.Fatal("expected an error for an unsupported output value")
	}
	if !strings.Contains(err.Error(), "static") || !strings.Contains(err.Error(), "hybrid") {
		t.Errorf("error should name both 'static' and 'hybrid', got: %v", err)
	}
}

func TestLoadConfigOutputAbsentDefaultsSPA(t *testing.T) {
	// No output key: the empty value selects the default SPA build.
	root := writeConfig(t, `{}`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.Output != "" {
		t.Fatalf("Output = %q, want empty default", cfg.Output)
	}
}

func TestLoadConfigOutputInvalidValueRejected(t *testing.T) {
	// Any value other than 'static' is rejected with a message naming the
	// allowed value.
	root := writeConfig(t, `{ "output": "server" }`)
	_, err := LoadConfig(root)
	if err == nil {
		t.Fatal("expected an error for an unsupported output value")
	}
	if !strings.Contains(err.Error(), "output") {
		t.Errorf("error should name output, got: %v", err)
	}
	if !strings.Contains(err.Error(), "static") {
		t.Errorf("error should name the allowed value 'static', got: %v", err)
	}
}

func TestLoadConfigOutputNonStringRejected(t *testing.T) {
	// A non-string output (e.g. true) is rejected, naming the key.
	root := writeConfig(t, `{ "output": true }`)
	_, err := LoadConfig(root)
	if err == nil {
		t.Fatal("expected an error for a non-string output")
	}
	if !strings.Contains(err.Error(), "output") {
		t.Errorf("error should name output, got: %v", err)
	}
}

func TestLoadConfigEnv(t *testing.T) {
	root := writeConfig(t, `{ "env": { "API_URL": "https://api.example", "BETA": false, "LIMIT": 3.5, "$key": "", "café": true, "__proto__": "literal" } }`)
	cfg, err := LoadConfig(root)
	if err != nil {
		t.Fatal(err)
	}
	for key, want := range map[string]string{"API_URL": `"https://api.example"`, "BETA": "false", "LIMIT": "3.5", "$key": `""`, "café": "true", "__proto__": `"literal"`} {
		if got := string(cfg.Env[key]); got != want {
			t.Errorf("env.%s = %s, want %s", key, got, want)
		}
	}
}

// TestLoadConfigPlaceholders covers ${NAME} and ${NAME:-default} in the three
// places that take them: env, dev.proxy targets and site.
func TestLoadConfigPlaceholders(t *testing.T) {
	t.Setenv("PUZZLE_TEST_URL", "https://api.example")
	t.Setenv("PUZZLE_TEST_EMPTY", "")
	t.Setenv("PUZZLE_TEST_QUOTE", `a "b" ${PUZZLE_TEST_URL}`)
	cfg, err := LoadConfig(writeConfig(t, `{
		"site": "${PUZZLE_TEST_UNSET:-https://example.com}",
		"env": {
			"SET": "${PUZZLE_TEST_URL}",
			"SET_WITH_DEFAULT": "${PUZZLE_TEST_URL:-http://localhost:3000}",
			"DEFAULT": "${PUZZLE_TEST_UNSET:-http://localhost:3000}",
			"EMPTY": "${PUZZLE_TEST_EMPTY}",
			"EMPTY_WITH_DEFAULT": "${PUZZLE_TEST_EMPTY:-fallback}",
			"EMPTY_DEFAULT": "${PUZZLE_TEST_UNSET:-}",
			"INSIDE": "${PUZZLE_TEST_URL}/v1/${PUZZLE_TEST_UNSET:-users}",
			"NOT_EXPANDED_TWICE": "${PUZZLE_TEST_QUOTE}",
			"ESCAPED": "$${PUZZLE_TEST_URL}",
			"PRICE": "$5 $HOME $$"
		},
		"dev": { "proxy": {
			"/api": "${PUZZLE_TEST_URL}",
			"/auth": { "target": "${PUZZLE_TEST_UNSET:-http://localhost:4000}" }
		} }
	}`))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Site != "https://example.com" {
		t.Errorf("site = %q", cfg.Site)
	}
	want := map[string]string{
		"SET":                "https://api.example",
		"SET_WITH_DEFAULT":   "https://api.example",
		"DEFAULT":            "http://localhost:3000",
		"EMPTY":              "",
		"EMPTY_WITH_DEFAULT": "fallback",
		"EMPTY_DEFAULT":      "",
		"INSIDE":             "https://api.example/v1/users",
		"NOT_EXPANDED_TWICE": `a "b" ${PUZZLE_TEST_URL}`,
		"ESCAPED":            "${PUZZLE_TEST_URL}",
		"PRICE":              "$5 $HOME $$",
	}
	for key, value := range want {
		var got string
		if err := json.Unmarshal(cfg.Env[key], &got); err != nil || got != value {
			t.Errorf("env.%s = %s, want %q", key, cfg.Env[key], value)
		}
	}
	proxy := map[string]Proxy{"/api": {Target: "https://api.example"}, "/auth": {Target: "http://localhost:4000"}}
	if !maps.Equal(cfg.Dev.Proxy, proxy) {
		t.Errorf("dev.proxy = %+v, want %+v", cfg.Dev.Proxy, proxy)
	}
}

func TestLoadConfigPlaceholderErrors(t *testing.T) {
	for _, tc := range []struct{ name, body, want string }{
		{"unset env", `{ "env": { "API_URL": "${PUZZLE_TEST_UNSET}" } }`, `puzzle.json: env.API_URL reads PUZZLE_TEST_UNSET, but that environment variable is not set; set it, or give a default with "${PUZZLE_TEST_UNSET:-default}"`},
		{"unset site", `{ "site": "${PUZZLE_TEST_UNSET}" }`, "puzzle.json: site reads PUZZLE_TEST_UNSET, but that environment variable is not set"},
		{"unclosed", `{ "env": { "API_URL": "${API_URL" } }`, "puzzle.json: env.API_URL has a malformed placeholder"},
		{"bad name", `{ "env": { "API_URL": "${api-url}" } }`, "puzzle.json: env.API_URL has a malformed placeholder"},
		{"?? is not the spelling", `{ "dev": { "proxy": { "/api": "${API_URL ?? 'x'}" } } }`, `puzzle.json: dev.proxy target for "/api" has a malformed placeholder`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := LoadConfig(writeConfig(t, tc.body))
			if err == nil || !strings.HasPrefix(err.Error(), tc.want) {
				t.Fatalf("error = %v, want prefix %q", err, tc.want)
			}
		})
	}
}

func TestLoadConfigEnvUnset(t *testing.T) {
	for _, env := range []string{"null", "{}"} {
		t.Run(env, func(t *testing.T) {
			cfg, err := LoadConfig(writeConfig(t, `{ "env": `+env+` }`))
			if err != nil || len(cfg.Env) != 0 {
				t.Fatalf("env = %v, error %v; want no env values", cfg.Env, err)
			}
		})
	}
}

func TestLoadConfigEnvInvalid(t *testing.T) {
	for _, tc := range []struct{ name, env, want string }{
		{"bad-key", `{ "API-URL": "x" }`, `env key "API-URL" must be a JavaScript identifier`},
		{"empty-key", `{ "": "x" }`, `env key "" must be a JavaScript identifier`},
		{"digit-key", `{ "1KEY": "x" }`, `env key "1KEY" must be a JavaScript identifier`},
		{"array", `[]`, "env must be a flat object of strings, numbers or booleans; got []"},
		{"string", `"x"`, `env must be a flat object of strings, numbers or booleans; got "x"`},
		{"number", `3`, "env must be a flat object of strings, numbers or booleans; got 3"},
		{"boolean", `false`, "env must be a flat object of strings, numbers or booleans; got false"},
		{"nested", `{ "KEY": { "nested": true } }`, `env.KEY must be a string, number or boolean; got {"nested":true}`},
		{"array-value", `{ "KEY": [] }`, "env.KEY must be a string, number or boolean; got []"},
		{"null-value", `{ "KEY": null }`, "env.KEY must be a string, number or boolean; got null"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := LoadConfig(writeConfig(t, `{ "env": `+tc.env+` }`))
			if want := ConfigFileName + ": " + tc.want; err == nil || err.Error() != want {
				t.Fatalf("error = %v, want %q", err, want)
			}
		})
	}
}

func TestLoadConfigPageFiles(t *testing.T) {
	for _, tt := range []struct{ config, wantErr string }{
		{`{ "build": { "splitting": true, "pageFiles": 3 } }`, ""},
		{`{ "build": { "pageFiles": null } }`, ""},
		{`{ "build": { "splitting": true, "pageFiles": 0 } }`, "1 or more"},
		{`{ "build": { "splitting": true, "pageFiles": 1.5 } }`, "whole number"},
		{`{ "build": { "splitting": true, "pageFiles": "3" } }`, "whole number"},
		{`{ "build": { "pageFiles": 3 } }`, "needs build.splitting"},
	} {
		_, err := LoadConfig(writeConfig(t, tt.config))
		if (err == nil) != (tt.wantErr == "") || (err != nil && !strings.Contains(err.Error(), tt.wantErr)) {
			t.Errorf("%s: error = %v, want %q", tt.config, err, tt.wantErr)
		}
	}
}

func TestLoadConfigDevCheck(t *testing.T) {
	cfg, err := LoadConfig(writeConfig(t, `{ "dev": { "check": false } }`))
	if err != nil || cfg.Dev.Check == nil || *cfg.Dev.Check {
		t.Fatalf("dev.check: false = %v, %v", cfg.Dev.Check, err)
	}
	if cfg, err := LoadConfig(writeConfig(t, `{ "dev": {} }`)); err != nil || cfg.Dev.Check != nil {
		t.Fatalf("an unset dev.check = %v, %v; want nil", cfg.Dev.Check, err)
	}
	if _, err := LoadConfig(writeConfig(t, `{ "dev": { "check": "yes" } }`)); err == nil || !strings.Contains(err.Error(), "dev.check must be a boolean") {
		t.Fatalf("err = %v", err)
	}
}
