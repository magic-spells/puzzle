package config

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"sort"
	"strings"

	"github.com/magic-spells/puzzle/packages/puzzle-lang/textutil"
)

// keys.go: every key puzzle.json may hold. A key that is not listed is an error:
// ignored, a misspelled "styles" builds the app with an empty stylesheet and
// reports success. puzzle.schema.json, which gives editors the same list, is held
// to this one by TestSchemaMatchesKeys.

// keySet is the shape of one object in puzzle.json.
type keySet struct {
	// keys are the names the object may hold, each with the shape of its value
	// (nil for a value whose own keys are not checked).
	keys map[string]*keySet
	// each is the shape of every value of an object whose names are the app's
	// own, such as the dev.proxy prefixes. keys is nil then.
	each *keySet
}

var configKeys = &keySet{keys: map[string]*keySet{
	"$schema": nil,
	"env":     nil,
	"output":  nil,
	"site":    nil,
	"styles":  {keys: map[string]*keySet{"use": nil}},
	"build": {keys: map[string]*keySet{
		"dropConsole": nil,
		"hashNames":   nil,
		"pageFiles":   nil,
		"sourceMap":   nil,
		"splitting":   nil,
	}},
	"dev": {keys: map[string]*keySet{
		"check": nil,
		"proxy": {each: &keySet{keys: map[string]*keySet{
			"changeOrigin": nil,
			"target":       nil,
		}}},
	}},
	"i18n": {keys: map[string]*keySet{
		"defaultLocale": nil,
		"detect":        nil,
		"locales":       nil,
		"routing":       nil,
	}},
}}

// checkKeys returns an error at the first key in data that Puzzle does not read.
// data is valid JSON.
func checkKeys(data []byte) error {
	return checkValue(json.NewDecoder(bytes.NewReader(data)), data, configKeys, nil)
}

// checkValue reads the next value from dec and checks its keys against shape.
// path is the keys that lead to it.
func checkValue(dec *json.Decoder, data []byte, shape *keySet, path []string) error {
	tok, err := dec.Token()
	if err != nil {
		return err
	}
	open, _ := tok.(json.Delim)
	if open != '{' && open != '[' {
		return nil
	}
	for dec.More() {
		var next *keySet
		at := path
		if open == '{' {
			before := int(dec.InputOffset())
			tok, err := dec.Token()
			if err != nil {
				return err
			}
			key, _ := tok.(string)
			if shape != nil {
				known := false
				if next, known = shape.keys[key]; !known && shape.keys != nil {
					start := before + bytes.IndexByte(data[before:], '"')
					return unknownKey(data, start, path, key, shape)
				}
				if shape.each != nil {
					next = shape.each
				}
			}
			at = append(path[:len(path):len(path)], key)
		}
		if err := checkValue(dec, data, next, at); err != nil {
			return err
		}
	}
	// the closing delimiter
	if _, err := dec.Token(); err != nil && err != io.EOF {
		return err
	}
	return nil
}

func unknownKey(data []byte, at int, path []string, key string, shape *keySet) error {
	line, col := position(data, at)
	where := ""
	if len(path) > 0 {
		where = fmt.Sprintf(" in %q", strings.Join(path, "."))
	}
	names := make([]string, 0, len(shape.keys))
	for name := range shape.keys {
		if name != "$schema" {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return fmt.Errorf("%s:%d:%d: unknown key %q%s — %s", ConfigFileName, line, col, key, where, keyHint(key, names))
}

// keyHint says what to write in place of an unknown key: the name it nearly
// spells, the block it belongs in, or else the names that exist.
func keyHint(key string, names []string) string {
	best, bestDistance := "", 3
	for _, name := range names {
		distance := textutil.EditDistance(strings.ToLower(key), strings.ToLower(name))
		// two edits turn a very short word into any other
		if distance < bestDistance && distance*2 < len(name) {
			best, bestDistance = name, distance
		}
	}
	if best != "" {
		return fmt.Sprintf("did you mean %q?", best)
	}
	blocks := make([]string, 0, len(configKeys.keys))
	for block := range configKeys.keys {
		blocks = append(blocks, block)
	}
	sort.Strings(blocks)
	for _, block := range blocks {
		if shape := configKeys.keys[block]; shape != nil {
			if _, ok := shape.keys[key]; ok {
				return fmt.Sprintf("it belongs inside %q", block)
			}
		}
	}
	if _, ok := configKeys.keys[key]; ok {
		return "it belongs at the top level"
	}
	return "the keys here are " + strings.Join(names, ", ")
}
