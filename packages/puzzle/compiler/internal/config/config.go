// Package config loads puzzle.json — the app's optional configuration file
// (D12, D26). It is JSON that may hold comments, read and validated here with no
// Node process. No config file present means zero-config defaults. Values that differ per
// environment are "${NAME}" placeholders, filled from the environment (D190).
//
// v1 surface (SPEC §3, §11): styles.use accepts the single string entry
// "tailwindcss". The object form (`{ name: 'sass', ... }`) and any other string
// are parsed and rejected with a clear "not in v1" error — the grammar is
// recognized so the message can name what was deferred, not a generic failure.
package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/magic-spells/puzzle/packages/puzzle-lang/expr"
)

// ConfigFileName is the app-root config file. Its absence is not an error.
const ConfigFileName = "puzzle.json"

// oldConfigFileName is the JavaScript config read before 0.12.
const oldConfigFileName = "puzzle.config.js"

// Config is the resolved, validated configuration. The zero value is the
// valid "no config file" state: no style pipelines declared, default build,
// SPA output.
type Config struct {
	// Env contains public compile-time literals for import.meta.env.
	Env    map[string]json.RawMessage
	Styles Styles
	Build  Build
	Dev    Dev
	// Output is the resolved `output` key: "" (absent — the default SPA build),
	// "static" (the true static-pages mode: per-route HTML, per-page module
	// bundles, no router), or "hybrid" (per-route prerendered HTML that the full
	// SPA runtime takes over on load — the mode formerly spelled 'static'). Any
	// other value is rejected by validate with a message naming both.
	Output string
	// I18n is the `i18n` block (D175): nil when absent, which is the zero-cost
	// state — no locale files are emitted, __PUZZLE_HAS_I18N__ is false, and the
	// bundles stay byte-identical to an app that never heard of translations.
	I18n *I18n
	// Site is the top-level `site` key (D177): the app's public origin
	// ('https://example.com'), normalized without a trailing slash, or "" when
	// absent. Only the origin — routerBase carries any path. The prerender uses
	// it to make hreflang alternates absolute.
	Site string
}

// RoutingPrefix is the one accepted i18n.routing value (D177): every non-default
// locale lives under its own URL prefix (/es/…).
const RoutingPrefix = "prefix"

// I18n mirrors the `i18n` block of puzzle.json (D175). The compiler owns the
// locale files end to end (app/locales/<tag>.json → dist/locales/<tag>.<hash>.json),
// which is why the locale list lives here rather than in the PuzzleApp config.
type I18n struct {
	// Locales are the configured BCP 47 tags, in config order. Order matters at
	// runtime: a viewer whose language matches only by base (`pt`) gets the FIRST
	// configured tag with that base (`pt-BR`).
	Locales []string
	// DefaultLocale is one of Locales. Its table fills every other locale's missing
	// keys at build time, and the prerender renders in it.
	DefaultLocale string
	// Routing is i18n.routing (D177): "" (absent — D175's one URL per page,
	// client-side switch) or RoutingPrefix.
	Routing string
	// Detect is the tri-state i18n.detect: nil when absent (default on), else the
	// explicit value. It controls the first-visit language redirect, so it means
	// something only with prefix routing.
	Detect *bool
}

// PrefixRouting reports whether locale URL prefixes are on (D177). Safe on a
// nil receiver, so callers holding cfg.I18n need no separate nil check.
func (i *I18n) PrefixRouting() bool {
	return i != nil && i.Routing == RoutingPrefix
}

// Styles mirrors the `styles` block of puzzle.json.
type Styles struct {
	// Use lists the enabled style pipelines. In v1 the only accepted entry is
	// "tailwindcss"; the slice is therefore either empty or ["tailwindcss"].
	Use []string
}

// Build mirrors the `build` block of puzzle.json.
type Build struct {
	// DropConsole is the tri-state build.dropConsole setting: nil means the key
	// was absent (default behavior), a non-nil pointer is the explicit user
	// value. The pointer lets "unset" be distinguished from an explicit false.
	DropConsole *bool

	// SourceMap is the build.sourceMap setting. It defaults to false, so
	// production builds emit no linked source map unless explicitly enabled.
	SourceMap bool

	// Splitting is the tri-state build.splitting setting: nil means the key was
	// absent (default off this release), a non-nil pointer is the explicit user
	// value. Pointer storage so a later release can flip the default in the
	// accessor without changing stored semantics.
	Splitting *bool

	// PageFiles is build.pageFiles: how many files the lazy pages are merged into
	// in production. 0 means the key was absent: one file per page.
	PageFiles int

	// HashNames is the tri-state build.hashNames setting: nil means the key was
	// absent (hashed names by default), a non-nil pointer is the explicit user
	// value. It applies to production only. The build reads the pointer itself
	// to tell a default-on hash (which falls back to fixed names, with a warning,
	// when the shell cannot be rewritten) from an explicit true (which fails).
	HashNames *bool
}

// Dev mirrors the `dev` block of puzzle.json.
type Dev struct {
	// Proxy maps same-origin path prefixes to the backend puzzle dev forwards them to.
	Proxy map[string]Proxy
	// Check turns the type check after each save on or off. nil means on in an
	// app whose entry is app/app.ts.
	Check *bool
}

// Proxy is one dev.proxy entry, Vite's { target, changeOrigin }; a bare URL
// string is the target alone.
type Proxy struct {
	Target       string // the backend's absolute http(s) URL
	ChangeOrigin bool   // send the target's host as Host, not the browser's
}

// TailwindEnabled reports whether the Tailwind pipeline is declared.
func (c Config) TailwindEnabled() bool {
	for _, u := range c.Styles.Use {
		if u == "tailwindcss" {
			return true
		}
	}
	return false
}

// DropConsole reports whether production builds should strip console.* calls.
// Unset (no config file, or build.dropConsole absent) defaults to true — the
// v1 behavior; build.dropConsole: false opts out.
func (c Config) DropConsole() bool {
	if c.Build.DropConsole == nil {
		return true
	}
	return *c.Build.DropConsole
}

// I18nEnabled reports whether the app configured translations (D175).
func (c Config) I18nEnabled() bool {
	return c.I18n != nil
}

// Splitting reports whether the SPA browser bundle should be built with esbuild
// code splitting, so a dynamic import() emits a lazy chunk under dist/chunks/
// instead of being inlined into app.js. Default is off; enable with
// "build": { "splitting": true }.
func (c Config) Splitting() bool {
	return c.Build.Splitting != nil && *c.Build.Splitting
}

// HashNames reports whether production output names should carry content hashes.
// It defaults to true whatever build.splitting says; "build": { "hashNames": false }
// is the opt-out.
func (c Config) HashNames() bool {
	if c.Build.HashNames == nil {
		return true
	}
	return *c.Build.HashNames
}

// rawConfig is the permissive shape puzzle.json is decoded into.
// styles.use entries are kept as raw messages so object entries (deferred) can
// be distinguished from strings and reported precisely; build booleans are raw
// so invalid values can be named precisely in rejection messages.
type rawConfig struct {
	Env    json.RawMessage `json:"env"`
	Styles struct {
		Use []json.RawMessage `json:"use"`
	} `json:"styles"`
	Build struct {
		DropConsole json.RawMessage `json:"dropConsole"`
		SourceMap   json.RawMessage `json:"sourceMap"`
		Splitting   json.RawMessage `json:"splitting"`
		HashNames   json.RawMessage `json:"hashNames"`
		PageFiles   json.RawMessage `json:"pageFiles"`
	} `json:"build"`
	Dev struct {
		Check json.RawMessage `json:"check"`
		// Proxy values are a URL string or an object, told apart in validate.
		Proxy map[string]json.RawMessage `json:"proxy"`
	} `json:"dev"`
	// Output is kept raw so a non-string or unsupported value can be named
	// precisely in the rejection message (parallel to build.dropConsole).
	Output json.RawMessage `json:"output"`
	// I18n is kept raw for the same reason: every shape error names its key.
	I18n json.RawMessage `json:"i18n"`
	Site json.RawMessage `json:"site"`
}

// LoadConfig loads and validates puzzle.json from appRoot.
//
//   - No config file: returns the zero Config and no error.
//   - No puzzle.json but a puzzle.config.js: an error saying to move it. Ignoring
//     the old file would silently drop Tailwind, the output mode and the rest.
//   - Malformed JSON, or a key Puzzle does not read: an error at the line and column.
//   - A deferred entry (object form, or a non-"tailwindcss" string): a
//     "not in v1" error naming the entry.
func LoadConfig(appRoot string) (Config, error) {
	data, err := os.ReadFile(filepath.Join(appRoot, ConfigFileName))
	if errors.Is(err, os.ErrNotExist) {
		if _, err := os.Stat(filepath.Join(appRoot, oldConfigFileName)); err == nil {
			return Config{}, fmt.Errorf(
				"%s is no longer read — move its settings to %s, as JSON, and delete it (a process.env.NAME value becomes \"${NAME}\" or \"${NAME:-default}\")",
				oldConfigFileName, ConfigFileName,
			)
		}
		return Config{}, nil
	}
	if err != nil {
		return Config{}, fmt.Errorf("reading %s: %w", ConfigFileName, err)
	}

	// Unmarshal checks the syntax of the whole file first. Compact checks it too,
	// but older Go releases leave the offset out of its error. Compacting then keeps
	// the values that error messages quote on one line.
	data, err = blankComments(bytes.TrimPrefix(data, []byte("\ufeff")))
	if err != nil {
		return Config{}, err
	}
	var whole json.RawMessage
	if err := json.Unmarshal(data, &whole); err != nil {
		return Config{}, syntaxError(data, err)
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, whole); err != nil {
		return Config{}, syntaxError(data, err)
	}
	var raw rawConfig
	if err := json.Unmarshal(compact.Bytes(), &raw); err != nil {
		var typeErr *json.UnmarshalTypeError
		if errors.As(err, &typeErr) {
			if typeErr.Field == "" {
				return Config{}, fmt.Errorf("%s must hold a JSON object; got %s", ConfigFileName, typeErr.Value)
			}
			return Config{}, fmt.Errorf("%s: %s has the wrong type (%s)", ConfigFileName, typeErr.Field, typeErr.Value)
		}
		return Config{}, fmt.Errorf("%s: %w", ConfigFileName, err)
	}
	cfg, err := validate(raw)
	if err != nil {
		return Config{}, err
	}
	// Last, so a value error (which can name the right key itself) comes first.
	if err := checkKeys(data); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

// syntaxError places a JSON syntax error at its line and column, and names the
// JavaScript habits that JSON does not allow.
func syntaxError(data []byte, err error) error {
	var syntax *json.SyntaxError
	if !errors.As(err, &syntax) {
		return fmt.Errorf("%s: %w", ConfigFileName, err)
	}
	// Offset counts the bytes read, the offending one included.
	at := max(int(syntax.Offset)-1, 0)
	before := data[:min(at, len(data))]
	line, col := position(data, at)
	hint := ""
	if at < len(data) {
		switch data[at] {
		case '\'':
			hint = " (JSON strings use double quotes)"
		case '}', ']':
			if bytes.HasSuffix(bytes.TrimSpace(before), []byte(",")) {
				hint = " (JSON allows no trailing comma)"
			}
		}
	}
	return fmt.Errorf("%s:%d:%d: %w%s", ConfigFileName, line, col, err, hint)
}

// position is the 1-based line and column of the byte at offset at.
func position(data []byte, at int) (line, col int) {
	before := data[:min(at, len(data))]
	line = bytes.Count(before, []byte("\n")) + 1
	col = len([]rune(string(before[bytes.LastIndexByte(before, '\n')+1:]))) + 1
	return line, col
}

// placeholder matches "${NAME}" and "${NAME:-default}", and "$${", the escape for
// a literal "${". The last branch catches a "${" that is neither.
var placeholder = regexp.MustCompile(`\$\$\{|\$\{([A-Za-z_][A-Za-z0-9_]*)(:-[^}]*)?\}|\$\{`)

// errUnsetVariable reports a placeholder with no default whose environment
// variable is not set.
var errUnsetVariable = errors.New("environment variable is not set")

// fillPlaceholders replaces the placeholders in a raw JSON string with values from
// the environment (D190), and returns any other raw value as it is. As in a shell,
// the default also stands in for a variable that is set but empty. key names the
// value in errors.
func fillPlaceholders(key string, raw json.RawMessage) (json.RawMessage, error) {
	var text string
	if unset(raw) || json.Unmarshal(raw, &text) != nil || !strings.Contains(text, "${") {
		return raw, nil
	}
	var firstErr error
	filled := placeholder.ReplaceAllStringFunc(text, func(match string) string {
		if match == "$${" {
			return "${"
		}
		groups := placeholder.FindStringSubmatch(match)
		name, fallback := groups[1], groups[2]
		if name == "" {
			if firstErr == nil {
				firstErr = fmt.Errorf("%s: %s has a malformed placeholder in %s; write \"${NAME}\" or \"${NAME:-default}\", or \"$${\" for a literal \"${\"", ConfigFileName, key, raw)
			}
			return ""
		}
		value, ok := os.LookupEnv(name)
		if fallback != "" && value == "" {
			return strings.TrimPrefix(fallback, ":-")
		}
		if !ok && firstErr == nil {
			firstErr = fmt.Errorf("%s: %s reads %s, but that %w; set it, or give a default with \"${%s:-default}\"", ConfigFileName, key, name, errUnsetVariable, name)
		}
		return value
	})
	if firstErr != nil {
		return nil, firstErr
	}
	return json.Marshal(filled)
}

// unset reports whether a raw JSON value was omitted entirely or written as
// null. Both mean "the key was not set": json.Unmarshal of `null` into a scalar
// is a documented no-op that returns no error and leaves the destination at its
// zero value, so a bare `len(raw) > 0` presence check would read
// `dropConsole: null` as an explicit false (silently shipping console calls) and
// `output: null` as the unsupported value "".
func unset(raw json.RawMessage) bool {
	trimmed := strings.TrimSpace(string(raw))
	return trimmed == "" || trimmed == "null"
}

// validate turns the permissive raw config into a validated Config, rejecting
// every v1-deferred style entry with a message that names it.
func validate(raw rawConfig) (Config, error) {
	var cfg Config
	if !unset(raw.Env) {
		if err := json.Unmarshal(raw.Env, &cfg.Env); err != nil {
			return Config{}, fmt.Errorf("%s: env must be a flat object of strings, numbers or booleans; got %s", ConfigFileName, raw.Env)
		}
		for key, value := range cfg.Env {
			if !expr.IsIdentifier(key) {
				return Config{}, fmt.Errorf("%s: env key %q must be a JavaScript identifier", ConfigFileName, key)
			}
			if c := value[0]; c == '{' || c == '[' || c == 'n' {
				return Config{}, fmt.Errorf("%s: env.%s must be a string, number or boolean; got %s", ConfigFileName, key, value)
			}
			filled, err := fillPlaceholders("env."+key, value)
			if err != nil {
				return Config{}, err
			}
			cfg.Env[key] = filled
		}
	}
	for _, entry := range raw.Styles.Use {
		var name string
		if err := json.Unmarshal(entry, &name); err == nil {
			// String entry: only "tailwindcss" is accepted in v1.
			if name == "tailwindcss" {
				cfg.Styles.Use = append(cfg.Styles.Use, name)
				continue
			}
			return Config{}, fmt.Errorf(
				"%s: styles.use entry %q is not supported in v1 (only 'tailwindcss')",
				ConfigFileName, name,
			)
		}
		// Non-string entry: the object form (e.g. the Sass pipeline) is deferred.
		return Config{}, fmt.Errorf(
			"%s: styles.use object entries are not supported in v1 (only the string 'tailwindcss'); got %s",
			ConfigFileName, strings.TrimSpace(string(entry)),
		)
	}

	// build.dropConsole: an explicit boolean opts the production console-strip in
	// (true) or out (false). Absent leaves the pointer nil (default: strip).
	// Anything non-boolean is rejected with a message naming the key.
	if !unset(raw.Build.DropConsole) {
		var drop bool
		if err := json.Unmarshal(raw.Build.DropConsole, &drop); err != nil {
			return Config{}, fmt.Errorf(
				"%s: build.dropConsole must be a boolean; got %s",
				ConfigFileName, strings.TrimSpace(string(raw.Build.DropConsole)),
			)
		}
		cfg.Build.DropConsole = &drop
	}

	// build.sourceMap: production builds omit linked source maps by default; an
	// explicit true enables them. Anything non-boolean is rejected.
	if !unset(raw.Build.SourceMap) {
		if err := json.Unmarshal(raw.Build.SourceMap, &cfg.Build.SourceMap); err != nil {
			return Config{}, fmt.Errorf(
				"%s: build.sourceMap must be a boolean; got %s",
				ConfigFileName, strings.TrimSpace(string(raw.Build.SourceMap)),
			)
		}
	}

	// build.splitting: opt-in code splitting for the SPA browser bundle. Anything
	// non-boolean is rejected; null means unset (off).
	if !unset(raw.Build.Splitting) {
		var split bool
		if err := json.Unmarshal(raw.Build.Splitting, &split); err != nil {
			return Config{}, fmt.Errorf(
				"%s: build.splitting must be a boolean; got %s",
				ConfigFileName, strings.TrimSpace(string(raw.Build.Splitting)),
			)
		}
		cfg.Build.Splitting = &split
	}

	if !unset(raw.Dev.Check) {
		var check bool
		if err := json.Unmarshal(raw.Dev.Check, &check); err != nil {
			return Config{}, fmt.Errorf(
				"%s: dev.check must be a boolean; got %s",
				ConfigFileName, strings.TrimSpace(string(raw.Dev.Check)),
			)
		}
		cfg.Dev.Check = &check
	}

	// build.pageFiles: a whole number of files, 1 or more. It merges what
	// build.splitting splits, so it means nothing without it.
	if !unset(raw.Build.PageFiles) {
		if err := json.Unmarshal(raw.Build.PageFiles, &cfg.Build.PageFiles); err != nil || cfg.Build.PageFiles < 1 {
			return Config{}, fmt.Errorf(
				"%s: build.pageFiles must be a whole number, 1 or more; got %s",
				ConfigFileName, strings.TrimSpace(string(raw.Build.PageFiles)),
			)
		}
		if !cfg.Splitting() {
			return Config{}, fmt.Errorf("%s: build.pageFiles needs build.splitting: true", ConfigFileName)
		}
	}

	// build.hashNames: an explicit boolean overrides the hashed-names default.
	// Anything non-boolean is rejected; null means unset.
	if !unset(raw.Build.HashNames) {
		var hash bool
		if err := json.Unmarshal(raw.Build.HashNames, &hash); err != nil {
			return Config{}, fmt.Errorf(
				"%s: build.hashNames must be a boolean; got %s",
				ConfigFileName, strings.TrimSpace(string(raw.Build.HashNames)),
			)
		}
		cfg.Build.HashNames = &hash
	}

	// dev.proxy is consumed only by puzzle dev. Prefixes stay intact when
	// forwarded, so each key must be an absolute request path prefix. Each value
	// is a target URL string or Vite's { target, changeOrigin }. The target must name an http(s) backend origin; an unset one
	// (null, or a placeholder whose variable is not set) leaves its prefix unproxied in either form,
	// so it never fails `puzzle build`.
	//
	// Two further rules exist because dev registers each prefix with a
	// http.ServeMux, and ServeMux PANICS on a bad or repeated pattern — a panic on
	// the Serve path nothing recovers, so `puzzle dev` would die with a Go stack
	// trace instead of a config error. A trailing slash is not significant
	// ('/api' and '/api/' name the same subtree), so prefixes are compared after
	// trimming it; and a prefix that trims to nothing is the root proxy, rejected
	// below. Keys are checked in sorted order so a rejection message is stable
	// across runs.
	prefixes := make([]string, 0, len(raw.Dev.Proxy))
	for prefix := range raw.Dev.Proxy {
		prefixes = append(prefixes, prefix)
	}
	sort.Strings(prefixes)
	routes := make(map[string]string, len(prefixes))
	cfg.Dev.Proxy = make(map[string]Proxy, len(prefixes))
	for _, prefix := range prefixes {
		value := raw.Dev.Proxy[prefix]
		target := value
		var entry map[string]json.RawMessage
		if json.Unmarshal(value, &entry) == nil {
			target = entry["target"]
		}
		if unset(target) {
			continue
		}
		target, err := fillPlaceholders(fmt.Sprintf("dev.proxy target for %q", prefix), target)
		if errors.Is(err, errUnsetVariable) {
			continue
		}
		if err != nil {
			return Config{}, err
		}
		if !strings.HasPrefix(prefix, "/") {
			return Config{}, fmt.Errorf(
				"%s: dev.proxy prefix %q must start with '/'",
				ConfigFileName, prefix,
			)
		}
		route := strings.TrimRight(prefix, "/")
		if route == "" {
			// A root proxy swallows everything — the app shell, app.js, styles.css,
			// the live-reload stream — leaving dev with nothing of its own to serve.
			// That is a config mistake every time, so name it instead of silently
			// handing the whole origin to the backend.
			return Config{}, fmt.Errorf(
				"%s: dev.proxy prefix %q would proxy every request, including the app shell and dev assets; proxy a specific prefix such as '/api' instead",
				ConfigFileName, prefix,
			)
		}
		if first, dup := routes[route]; dup {
			return Config{}, fmt.Errorf(
				"%s: dev.proxy prefixes %q and %q are the same route (a trailing slash is not significant); keep only one",
				ConfigFileName, first, prefix,
			)
		}
		routes[route] = prefix
		var p Proxy
		if v := entry["changeOrigin"]; !unset(v) && json.Unmarshal(v, &p.ChangeOrigin) != nil {
			return Config{}, fmt.Errorf(
				"%s: dev.proxy changeOrigin for %q must be a boolean; got %s",
				ConfigFileName, prefix, strings.TrimSpace(string(v)),
			)
		}
		_ = json.Unmarshal(target, &p.Target) // a non-string target stays "" and fails below
		parsed, err := url.Parse(p.Target)
		if err != nil || !parsed.IsAbs() || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			return Config{}, fmt.Errorf(
				"%s: dev.proxy target for %q must be an absolute http or https URL; got %s",
				ConfigFileName, prefix, strings.TrimSpace(string(value)),
			)
		}
		cfg.Dev.Proxy[prefix] = p
	}

	// output: the prerender opt-in. Absent leaves it "" (the default SPA build);
	// the accepted values are 'static' (true static pages) and 'hybrid'
	// (prerender + SPA takeover, the old 'static'). A non-string, or any other
	// string, is rejected with a message naming both allowed values — the grammar
	// is recognized so the door stays open for future modes.
	if !unset(raw.Output) {
		var out string
		if err := json.Unmarshal(raw.Output, &out); err != nil {
			return Config{}, fmt.Errorf(
				"%s: output must be a string ('static' or 'hybrid'); got %s",
				ConfigFileName, strings.TrimSpace(string(raw.Output)),
			)
		}
		if out != "static" && out != "hybrid" {
			return Config{}, fmt.Errorf(
				"%s: output %q is not supported (allowed values are 'static' and 'hybrid'; omit the key for the default SPA build)",
				ConfigFileName, out,
			)
		}
		cfg.Output = out
	}

	if !unset(raw.I18n) {
		i18n, err := validateI18n(raw.I18n)
		if err != nil {
			return Config{}, err
		}
		cfg.I18n = i18n
	}

	if !unset(raw.Site) {
		filled, err := fillPlaceholders("site", raw.Site)
		if err != nil {
			return Config{}, err
		}
		site, err := validateSite(filled)
		if err != nil {
			return Config{}, err
		}
		cfg.Site = site
	}

	return cfg, nil
}

// validateSite checks the top-level `site` key (D177): a string naming an
// absolute http(s) origin. A trailing slash is dropped; any path, query or
// fragment is rejected rather than ignored, since routerBase is where a path
// belongs and a silently dropped one would put the wrong URL in every hreflang.
func validateSite(raw json.RawMessage) (string, error) {
	var site string
	if err := json.Unmarshal(raw, &site); err != nil {
		return "", fmt.Errorf("%s: site must be a string like 'https://example.com'; got %s", ConfigFileName, strings.TrimSpace(string(raw)))
	}
	u, err := url.Parse(site)
	// Hostname, not Host: "https://:80" has a Host and no host name. A trailing
	// colon with no port ("https://example.com:") is refused with it.
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || strings.HasSuffix(u.Host, ":") || u.Opaque != "" {
		return "", fmt.Errorf("%s: site must be an absolute http or https origin like 'https://example.com'; got %q", ConfigFileName, site)
	}
	if u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.HasSuffix(site, "#") {
		return "", fmt.Errorf("%s: site must be the origin only (got %q) — write %q; a path prefix belongs in routerBase", ConfigFileName, site, u.Scheme+"://"+u.Host)
	}
	return u.Scheme + "://" + u.Host, nil
}

// ValidLocaleTag reports whether tag is a well-formed locale tag, and when it is
// not, a message naming the problem. Shared with the locale-file loader, which
// applies the same rule to file names (and the same '_' → '-' suggestion).
//
// The rule is the BCP 47 langtag structure the browser's Intl constructors
// accept, since the runtime hands the tag straight to them and a tag they throw
// on breaks rendering: a 2–3 letter language, an optional 4-letter script, an
// optional 2-letter or 3-digit region, then variants (5–8 alphanumerics, or a
// digit and 3 alphanumerics), none repeated. It is a subset of what Intl takes:
// the 5–8 letter language form is refused because no registered language uses
// it and "english" is far likelier a mistake, and extensions, private use and
// grandfathered tags are out — the tag also names a file
// (app/locales/<tag>.json) and a URL segment. It is deliberately a SHAPE check,
// not a registry lookup.
func ValidLocaleTag(tag string) (bool, string) {
	if strings.Contains(tag, "_") {
		fixed := strings.ReplaceAll(tag, "_", "-")
		if ok, _ := ValidLocaleTag(fixed); ok {
			return false, fmt.Sprintf("%q is not a BCP 47 locale tag — use %q (a hyphen, not an underscore)", tag, fixed)
		}
	}
	generic := fmt.Sprintf("%q is not a BCP 47 locale tag (expected a language code like 'en', 'es' or 'pt-BR')", tag)
	subtags := strings.Split(tag, "-")
	lang := subtags[0]
	if !isAlpha(lang) || len(lang) < 2 || len(lang) > 3 {
		if lang != "" && isAlnum(lang) {
			return false, fmt.Sprintf("%q is not a BCP 47 locale tag: the language %q must be 2–3 letters (like 'en')", tag, lang)
		}
		return false, generic
	}
	// stage: 0 = script next, 1 = region next, 2 = variants only.
	stage := 0
	seen := map[string]bool{}
	for i, sub := range subtags[1:] {
		if sub == "" || !isAlnum(sub) {
			return false, generic
		}
		key := strings.ToLower(sub)
		switch {
		case stage == 0 && len(sub) == 4 && isAlpha(sub):
			stage = 1
			continue
		case stage <= 1 && (len(sub) == 2 && isAlpha(sub) || len(sub) == 3 && isDigit(sub)):
			stage = 2
			continue
		case len(sub) >= 5 && len(sub) <= 8 || len(sub) == 4 && isDigit(sub[:1]):
			if !seen[key] {
				seen[key] = true
				stage = 2
				continue
			}
		}
		for _, prev := range subtags[:i+1] {
			if strings.EqualFold(prev, sub) {
				return false, fmt.Sprintf("%q is not a BCP 47 locale tag: %q appears twice", tag, sub)
			}
		}
		return false, fmt.Sprintf("%q is not a BCP 47 locale tag: %q is not a script (4 letters, like 'Hant'), region (2 letters or 3 digits, like 'BR' or '419') or variant (5–8 characters) in that position", tag, sub)
	}
	return true, ""
}

func isAlpha(s string) bool {
	for i := 0; i < len(s); i++ {
		if c := s[i] | 0x20; c < 'a' || c > 'z' {
			return false
		}
	}
	return true
}

func isDigit(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func isAlnum(s string) bool {
	for i := 0; i < len(s); i++ {
		if !isAlpha(s[i:i+1]) && !isDigit(s[i:i+1]) {
			return false
		}
	}
	return true
}

// validateI18n checks the `i18n` block: an object with a non-empty `locales`
// array of well-formed, distinct tags and a `defaultLocale` that is one of them.
func validateI18n(raw json.RawMessage) (*I18n, error) {
	var block map[string]json.RawMessage
	if err := json.Unmarshal(raw, &block); err != nil {
		return nil, fmt.Errorf(
			"%s: i18n must be an object like { \"locales\": [\"en\", \"es\"], \"defaultLocale\": \"en\" }; got %s",
			ConfigFileName, strings.TrimSpace(string(raw)),
		)
	}
	var locales []string
	rawLocales, ok := block["locales"]
	if !ok || unset(rawLocales) {
		return nil, fmt.Errorf("%s: i18n.locales is required — list every locale the app ships, e.g. \"locales\": [\"en\", \"es\"]", ConfigFileName)
	}
	if err := json.Unmarshal(rawLocales, &locales); err != nil {
		return nil, fmt.Errorf("%s: i18n.locales must be an array of locale tags; got %s", ConfigFileName, strings.TrimSpace(string(rawLocales)))
	}
	if len(locales) == 0 {
		return nil, fmt.Errorf("%s: i18n.locales must list at least one locale", ConfigFileName)
	}
	seen := map[string]string{}
	for _, tag := range locales {
		if ok, msg := ValidLocaleTag(tag); !ok {
			return nil, fmt.Errorf("%s: i18n.locales: %s", ConfigFileName, msg)
		}
		// Tags compare case-insensitively (BCP 47), and on macOS/Windows the two
		// spellings would also name one file.
		fold := strings.ToLower(tag)
		if first, dup := seen[fold]; dup {
			return nil, fmt.Errorf("%s: i18n.locales lists %q and %q, which are the same locale", ConfigFileName, first, tag)
		}
		seen[fold] = tag
	}

	rawDefault, ok := block["defaultLocale"]
	if !ok || unset(rawDefault) {
		hint := ""
		if _, wrote := block["default"]; wrote {
			// `default` is a reserved word — `const { default } = config.i18n` is a
			// syntax error — which is why the key is spelled defaultLocale.
			hint = " (the key is defaultLocale, not default)"
		}
		return nil, fmt.Errorf("%s: i18n.defaultLocale is required%s — name the locale the others fall back to, e.g. \"defaultLocale\": %q", ConfigFileName, hint, locales[0])
	}
	var def string
	if err := json.Unmarshal(rawDefault, &def); err != nil {
		return nil, fmt.Errorf("%s: i18n.defaultLocale must be a string; got %s", ConfigFileName, strings.TrimSpace(string(rawDefault)))
	}
	listed := false
	for _, tag := range locales {
		if tag == def {
			listed = true
			break
		}
	}
	if !listed {
		return nil, fmt.Errorf("%s: i18n.defaultLocale %q is not in i18n.locales (%s)", ConfigFileName, def, strings.Join(locales, ", "))
	}
	out := &I18n{Locales: locales, DefaultLocale: def}

	// routing (D177): only 'prefix' exists. Any other value — a typo such as
	// 'prefixed' included — is an error, never a silent fall-back to one URL.
	if rawRouting, ok := block["routing"]; ok && !unset(rawRouting) {
		var routing string
		if err := json.Unmarshal(rawRouting, &routing); err != nil || routing != RoutingPrefix {
			return nil, fmt.Errorf("%s: i18n.routing accepts only '%s'; got %s", ConfigFileName, RoutingPrefix, strings.TrimSpace(string(rawRouting)))
		}
		out.Routing = routing
	}
	if rawDetect, ok := block["detect"]; ok && !unset(rawDetect) {
		var detect bool
		if err := json.Unmarshal(rawDetect, &detect); err != nil {
			return nil, fmt.Errorf("%s: i18n.detect must be a boolean; got %s", ConfigFileName, strings.TrimSpace(string(rawDetect)))
		}
		out.Detect = &detect
	}
	return out, nil
}
