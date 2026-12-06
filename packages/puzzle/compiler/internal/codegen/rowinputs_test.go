package codegen

import (
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/magic-spells/puzzle/packages/puzzle-lang/parser"
)

// rowinputs_test.go — what each list row shows (D170, row inputs). Every case
// here is one row body and exactly what the compiler emits for it: the inputs
// function its list call ends with and the count of handed-on values in its
// meta, or the reason the row is not described.

const rowScripts = "import { PuzzleView } from '@magic-spells/puzzle';\n" +
	"import Row from './Row.pzl';\n" +
	"const cards = { a: Row };\n" +
	"let picked = Row;\n" +
	"export default class T extends PuzzleView {}"

// compileRows compiles a view body and returns the result, whose sites hold
// one list per lowered {#for}, in source order.
func compileRows(t *testing.T, body string) *Result {
	t.Helper()
	sec, err := parser.SplitSections(viewSrc("  "+body, rowScripts), "T.pzl")
	if err != nil {
		t.Fatalf("split: %v", err)
	}
	res, err := Compile(sec, Options{Filename: "T.pzl", Mode: ModeView})
	if err != nil {
		t.Fatalf("compile %s: %v", body, err)
	}
	return res
}

// inputsFn is the inputs function that lists values, in order.
func inputsFn(scope string, values ...string) string {
	if len(values) == 0 {
		return "() => {}"
	}
	parts := make([]string, len(values))
	for i, v := range values {
		parts[i] = "v[" + strconv.Itoa(i) + "] = " + v
	}
	return "(" + scope + ", v) => (" + strings.Join(parts, ", ") + ")"
}

// listCall is how the call of list site id ends: with the row's inputs
// function, or at its meta when the row is not described (inputs "").
func listCall(id int, inputs string) string {
	call := ", __L" + strconv.Itoa(id)
	if inputs != "" {
		call += ", " + inputs
	}
	return call + ")"
}

// wantListCall asserts how the call of list site id ends.
func wantListCall(t *testing.T, js string, id int, inputs string) {
	t.Helper()
	if want := listCall(id, inputs); !strings.Contains(js, want) {
		t.Errorf("the call of list %d must end %s\n%s", id, want, js)
	}
}

// wantListMeta asserts the meta const of list site id, written as the text
// between its braces.
func wantListMeta(t *testing.T, js string, id int, meta string) {
	t.Helper()
	if want := "const __L" + strconv.Itoa(id) + " = { " + meta + " };\n"; !strings.Contains(js, want) {
		t.Errorf("list %d must have the meta %s%s", id, want, js)
	}
}

// rowCase is one row, written as the body of `{#for row in rows, i}`. The list
// tested is that row's, whatever lists its body holds.
type rowCase struct {
	name string
	body string
	// want is the listed values, the handed-on ones first.
	want   []string
	handed int
	// declined is why the row is not described; such a row has no list.
	declined string
}

func runRowCases(t *testing.T, cases []rowCase) {
	t.Helper()
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := compileRows(t, "{#for row in rows, i}"+tc.body+"{/for}")
			if got := res.sites[0].declined; got != tc.declined {
				t.Fatalf("declined = %q, want %q", got, tc.declined)
			}
			// A row that is not described has no inputs function and no count.
			inputs, meta := "", listMetaOf(res.JS, 0)
			if tc.declined == "" {
				inputs = inputsFn("s", tc.want...)
			}
			wantListCall(t, res.JS, 0, inputs)
			p := ""
			if tc.declined == "" && tc.handed > 0 {
				p = ", p: " + strconv.Itoa(tc.handed)
			}
			if !strings.HasSuffix(meta, p+" };") || p == "" && strings.Contains(meta, ", p: ") {
				t.Errorf("handed-on count: the meta must end %q, got %s", p+" };", meta)
			}
		})
	}
}

// What the compiler lists, one row per shape (D170 item 3). A clock function
// is in declinedCases.
var ruleCases = []rowCase{
	{name: "a field", body: "<li>{ row.label }</li>", want: []string{"s.item?.label"}},
	{
		name: "an operator expression stays whole",
		body: "<li class={ row.id === selected ? 'danger' : null }>x</li>",
		want: []string{"s.item?.id === __d.selected ? 'danger' : null"},
	},
	{name: "a call is not run, its operand is listed", body: "<li>{ money(row.price) }</li>", want: []string{"s.item?.price"}},
	{name: "a method call lists its receiver", body: "<li>{ row.name.toUpperCase() }</li>", want: []string{"s.item?.name"}},
	{name: "an array receiver", body: "<li>{ row.tags.join(', ') }</li>", want: []string{"s.item?.tags"}},
	{name: "the item passed whole to a function", body: "<li>{ authorName(row) }</li>", want: []string{"s.item"}},
	{name: "an object literal is never listed whole", body: "<li>{ t('items', { n: row.count }) }</li>", want: []string{"s.item?.count"}},
	{name: "the loop counter", body: "<li>{ i }</li>", want: []string{"s.i"}},
	{
		name: "names read inside an arrow, not its parameter",
		body: "<li>{ items.filter(x => x.done === showDone).length }</li>",
		want: []string{"__d.items", "__d.showDone"},
	},
	{name: "a cached handler lists nothing", body: "<li @click={ pick(row.id) }>x</li>"},
}

// The same rule on the other expression forms, and on every name a row cannot
// see.
var partCases = []rowCase{
	{name: "a conditional of plain reads is whole", body: "<li>{ row.a ? row.b : row.c }</li>", want: []string{"s.item?.a ? s.item?.b : s.item?.c"}},
	{name: "unary and arithmetic", body: "<li>{ -row.e + 1 }{ !row.d }</li>", want: []string{"-s.item?.e + 1", "!s.item?.d"}},
	{name: "a template literal builds a string", body: "<li>{ `x ${row.b} y` }</li>", want: []string{"`x ${s.item?.b} y`"}},
	{name: "a computed member", body: "<li>{ row[field] }</li>", want: []string{"s.item?.[__d.field]"}},
	{name: "a global constant reads no name", body: "<li>{ Math.PI * row.r }{ Math.PI }</li>", want: []string{"Math.PI * s.item?.r"}},
	{name: "a global function is a call", body: "<li>{ Math.round(row.q) }</li>", want: []string{"s.item?.q"}},
	{
		name: "an array literal is never listed whole",
		body: "<li>{ [row.p, row.q].join(row.sep) }</li>",
		want: []string{"s.item?.p", "s.item?.q", "s.item?.sep"},
	},
	{name: "a call inside a call", body: "<li>{ fmt(wrap(row.a), row.b + 1) }</li>", want: []string{"s.item?.a", "s.item?.b + 1"}},
	{name: "constants are skipped", body: "<li>{ 'lit' }{ 3 }{ fmt('x') }</li>"},
	{
		name: "a range variable",
		body: "<li>{#for 1...row.count, n}<i>{ n }{ n === row.pick }</i>{/for}</li>",
		want: []string{"s.item?.count", "s.item?.pick"},
	},
	{
		// The key reads view data, so the inner loop stays a `.map`: it is not
		// a list of its own, and its item is a name the row cannot see.
		name: "the item of a loop that is not lowered",
		body: "<ul>{#for cell in row.cells}<li key={ prefix + cell.id }>{ cell.text }{ mode }</li>{/for}</ul>",
		want: []string{"s.item?.cells", "__d.mode", "__d.prefix"},
	},
	{name: "a module binding", body: "<li><Component is={ cards[row.kind] } /></li>", want: []string{"s.item?.kind"}},
	{name: "the row's own key", body: "<li key={ row.slug }>{ row.label }</li>", want: []string{"s.item?.label"}},
	{name: "a key inside the row is a value", body: "<li><b key={ row.x }>t</b></li>", want: []string{"s.item?.x"}},
	{name: "markup and a URL list the raw value", body: "<li>{ raw(row.html) }<a href={ row.url }>x</a></li>", want: []string{"s.item?.html", "s.item?.url"}},
	{name: "a row with nothing to list", body: "<li class=\"x\">static</li>"},
}

// Shown, and handed on (D170 item 2).
var kindCases = []rowCase{
	{
		// A row component. Both props are handed on: the child compares each
		// whole value by identity.
		name:   "a component prop is handed on",
		body:   "<Row row={ row } selected={ row.id === selected } @select={ select(row.id) } />",
		want:   []string{"s.item", "s.item?.id === __d.selected"},
		handed: 2,
	},
	{
		name:   "handed-on values come first",
		body:   "<li>{ row.label }<Row item={ row } /></li>",
		want:   []string{"s.item", "s.item?.label"},
		handed: 1,
	},
	{name: "an operand of a call in a prop is shown", body: "<Row label={ fmt(row.name) } />", want: []string{"s.item?.name"}},
	{name: "a quoted prop builds a string", body: "<Row label=\"Tags: { row.tags }\" />", want: []string{"s.item?.tags"}},
	{name: "a spread is shown", body: "<Row {...row.extra} />", want: []string{"s.item?.extra"}},
	{name: "an element attribute is shown", body: "<li data-meta={ row.meta }>x</li>", want: []string{"s.item?.meta"}},
	{
		name:   "slot marker arguments are handed on",
		body:   "<li><Slot name=\"cell\" row={ row } n={ count } /></li>",
		want:   []string{"s.item", "__d.count"},
		handed: 2,
	},
	{
		name:   "a selector is shown, its props handed on",
		body:   "<li><Component is={ current } item={ row } /></li>",
		want:   []string{"s.item", "__d.current"},
		handed: 1,
	},
	{name: "both kinds are listed once, as shown", body: "<Row item={ row } label={ fmt(row) } />", want: []string{"s.item"}},
	{name: "shown first, then handed on", body: "<li>{ fmt(row) }<Row item={ row } /></li>", want: []string{"s.item"}},
	{name: "handed on twice is listed once", body: "<Row a={ row } b={ row } />", want: []string{"s.item"}, handed: 1},
	{name: "the same text is listed once", body: "<li title={ row.label }>{ row.label }{ row.label }</li>", want: []string{"s.item?.label"}},
	{
		name:   "a handed-on value keeps its guard",
		body:   "<li>{#if row.open}<Row item={ row } />{/if}</li>",
		want:   []string{"(s.item?.open) && s.item", "s.item?.open"},
		handed: 1,
	},
}

// A value is listed under the condition that reaches it (D170 item 3).
var guardCases = []rowCase{
	{
		name: "if and else",
		body: "<li>{#if row.open}{ row.detail }{:else}{ row.summary }{/if}</li>",
		want: []string{"s.item?.open", "(s.item?.open) && s.item?.detail", "!(s.item?.open) && s.item?.summary"},
	},
	{
		name: "else if",
		body: "<li>{#if row.a}<b>{ row.x }</b>{:else if row.b}<i>{ row.y }</i>{:else}<u>{ row.z }</u>{/if}</li>",
		want: []string{
			"s.item?.a",
			"(s.item?.a) && s.item?.x",
			"!(s.item?.a) && s.item?.b",
			"!(s.item?.a) && (s.item?.b) && s.item?.y",
			"!(s.item?.a) && !(s.item?.b) && s.item?.z",
		},
	},
	{
		// Arm by arm, the first match wins: `other` is not read once 'a' or
		// 'b' has matched.
		name: "case",
		body: "<li>{#case row.kind}{:when 'a'}<b>{ row.x }</b>{:when 'b', other}<i>{ row.y }</i>{:else}<u>{ row.z }</u>{/case}</li>",
		want: []string{
			"s.item?.kind",
			"(s.item?.kind === 'a') && s.item?.x",
			"!(s.item?.kind === 'a') && !(s.item?.kind === 'b') && __d.other",
			"!(s.item?.kind === 'a') && (s.item?.kind === 'b' || s.item?.kind === __d.other) && s.item?.y",
			"!(s.item?.kind === 'a') && !(s.item?.kind === 'b') && !(s.item?.kind === __d.other) && s.item?.z",
		},
	},
	{
		name: "an inline if in a quoted attribute",
		body: "<li class=\"a {#if row.on}on { row.tone }{:else}{ row.off }{/if}\">x</li>",
		want: []string{"s.item?.on", "(s.item?.on) && s.item?.tone", "!(s.item?.on) && s.item?.off"},
	},
	{
		name: "a split && guards its right side",
		body: "<li title={ row.user && fmt(row.user.name) }>x</li>",
		want: []string{"s.item?.user", "(s.item?.user) && s.item?.user?.name"},
	},
	{name: "a split || guards its right side", body: "<li>{ row.a || fmt(row.b) }</li>", want: []string{"s.item?.a", "!(s.item?.a) && s.item?.b"}},
	{name: "a split ?? guards its right side", body: "<li>{ row.c ?? fmt(row.d) }</li>", want: []string{"s.item?.c", "(s.item?.c) == null && s.item?.d"}},
	{
		name: "a split ?: guards both branches",
		body: "<li>{ row.e ? fmt(row.f) : fmt(row.g) }</li>",
		want: []string{"s.item?.e", "(s.item?.e) && s.item?.f", "!(s.item?.e) && s.item?.g"},
	},
	{
		name: "a guarded value that binds looser than && is grouped",
		body: "<li>{#if row.a || row.b}{ row.x ?? row.y }{:else}{ row.c ? 1 : 2 }{/if}</li>",
		want: []string{
			"s.item?.a || s.item?.b",
			"(s.item?.a || s.item?.b) && (s.item?.x ?? s.item?.y)",
			"!(s.item?.a || s.item?.b) && (s.item?.c ? 1 : 2)",
		},
	},
	// The four kinds of value that cannot be guarded are listed unguarded.
	{
		name: "unguarded: the branches of a condition that holds a call",
		body: "<li>{#if ok(row.a)}{ row.x }{:else}{ row.y }{/if}</li>",
		want: []string{"s.item?.a", "s.item?.x", "s.item?.y"},
	},
	{
		name: "unguarded: a value inside an array-method callback",
		body: "<li>{ row.tags.some(x => x === pick) }</li>",
		want: []string{"s.item?.tags", "__d.pick"},
	},
	{
		name: "unguarded: an argument of an optional call",
		body: "<li>{ row.name?.padStart(width, pad) }</li>",
		want: []string{"s.item?.name", "__d.width", "__d.pad"},
	},
	{name: "unguarded: slot fallback content", body: "<li><Slot name=\"cell\">{ row.label }</Slot></li>", want: []string{"s.item?.label"}},
	{
		name: "unguarded: a case on a call",
		body: "<li>{#case kind(row.k)}{:when 'a'}<b>{ row.x }</b>{:else}<u>{ row.z }</u>{/case}</li>",
		want: []string{"s.item?.k", "s.item?.x", "s.item?.z"},
	},
	{
		name: "unguarded: a condition on a name the row cannot see",
		body: "<li>{#for 1...3, n}<i>{#if n === row.level}<b>{ row.detail }</b>{/if}</i>{/for}</li>",
		want: []string{"s.item?.level", "s.item?.detail"},
	},
}

// One case for each reason a row is not described (D170 item 4), and beside
// each the nearest shape that is described.
var declinedCases = []rowCase{
	{name: "holds another list", body: "<ul>{#for cell in row.cells}<li>{ cell.text }</li>{/for}</ul>", declined: declineNestedList},
	{name: "declares a snippet", body: "<Row><Snippet fits=\"cell\" x>{ x }</Snippet></Row>", declined: declineSnippet},
	{name: "a handler that reads view data", body: "<li @click={ pick(row.id, mode) }>x</li>", declined: declineHandler},
	{name: "a handler that reads a range variable", body: "<li>{#for 1...3, n}<i @click={ pick(row.id, n) }>x</i>{/for}</li>", declined: declineHandler},
	{name: "a handler under a condition", body: "<li @click={ row.done ? undo(row.id) : null }>x</li>", declined: declineHandler},
	{name: "a handler cached on the view", body: "<li @click={ save }>x</li>"},
	{name: "slot fallback content that reads view data", body: "<li><Slot name=\"cell\">{ mode }</Slot></li>", declined: declineFallback},
	{name: "a marker argument that reads view data", body: "<li><Slot name=\"cell\" mode={ mode } /></li>", want: []string{"__d.mode"}, handed: 1},
	{name: "a clock function", body: "<li>{ timeago(row.at) }</li>", declined: declineClock},
	{name: "a pure function", body: "<li>{ date(row.at) }</li>", want: []string{"s.item?.at"}},
	{name: "a mutable selector", body: "<li><Component is={ picked } /></li>", declined: declineSelector},
	{name: "a constant selector", body: "<li><Component is={ Row } /></li>"},
	{name: "an arrow passed to an app function", body: "<li>{ pick(items, x => x.id === row.id) }</li>", declined: declineArrow},
	{name: "an arrow passed to an array method", body: "<li>{ items.find(x => x.id === row.id)?.name }</li>", want: []string{"__d.items", "s.item?.id"}},
	{name: "an island whose content is not fixed", body: "<li><div island>{ row.html }</div></li>", declined: declineIsland},
	{name: "an island in a range loop", body: "<li>{#for 1...3, n}<div island>{ n }</div>{/for}</li>", declined: declineIsland},
	{name: "an island whose content is fixed", body: "<li><div island class={ row.c }><b>x</b></div></li>", want: []string{"s.item?.c"}},
}

// The bind target is the one captured value a row lists (D170 item 2).
var bindCases = []rowCase{
	{name: "the item", body: "<li><input value={ row.text }></li>", want: []string{"s.item", "s.item?.text"}, handed: 1},
	{name: "a checkbox", body: "<li><input type=\"checkbox\" checked={ row.done }></li>", want: []string{"s.item", "s.item?.done"}, handed: 1},
	{name: "a deeper path", body: "<li><input value={ row.address.city }></li>", want: []string{"s.item?.address", "s.item?.address?.city"}, handed: 1},
	{name: "view data", body: "<li><input value={ form.title }></li>", want: []string{"__d.form", "__d.form?.title"}, handed: 1},
	{name: "a bare local captures nothing", body: "<li><input value={ draft }></li>", want: []string{"__d.draft"}},
	{name: "an input with its own listener binds nothing", body: "<li><input value={ row.text } @input={ edit(row.id) }></li>", want: []string{"s.item?.text"}},
}

// A cached handler reads its arguments when it fires, so they are never
// listed, and `event` in one is the DOM event, never view data.
var handlerCases = []rowCase{
	{name: "loop variables", body: "<li @click={ pick(row.id, i) }>x</li>"},
	{name: "the DOM event", body: "<li @click={ pick(row.id, event) }>x</li>"},
	{name: "a DOM event chain", body: "<li @input={ edit(row.id, event.target.value) }>x</li>"},
	{name: "a callback prop", body: "<Row @pick={ pick(row.id) } />"},
	{name: "the DOM event beside view data", body: "<li @input={ edit(mode, event.target.value) }>x</li>", declined: declineHandler},
}

// listMetaOf is the line that declares the meta const of list site id.
func listMetaOf(js string, id int) string {
	_, rest, _ := strings.Cut(js, "const __L"+strconv.Itoa(id)+" = ")
	line, _, _ := strings.Cut(rest, "\n")
	return line
}

func TestRowInputsRule(t *testing.T)     { runRowCases(t, ruleCases) }
func TestRowInputsParts(t *testing.T)    { runRowCases(t, partCases) }
func TestRowInputsKinds(t *testing.T)    { runRowCases(t, kindCases) }
func TestRowInputsGuards(t *testing.T)   { runRowCases(t, guardCases) }
func TestRowInputsDeclined(t *testing.T) { runRowCases(t, declinedCases) }
func TestRowInputsBind(t *testing.T)     { runRowCases(t, bindCases) }
func TestRowInputsHandlers(t *testing.T) { runRowCases(t, handlerCases) }

// A plain row, as text. Its row component is the first of kindCases.
func TestRowInputsFunctionText(t *testing.T) {
	plain := compileRows(t, "{#for row in rows}"+
		"<tr class={ row.id === selected ? 'danger' : null }><td>{ row.id }</td><td>{ row.label }</td></tr>{/for}").JS
	wantListMeta(t, plain, 0, "key: ViewNode.keyOf")
	wantListCall(t, plain, 0, "(s, v) => (v[0] = s.item?.id === __d.selected ? 'danger' : null, v[1] = s.item?.id, v[2] = s.item?.label)")
}

// A row that holds a list is not described, and the list inside it is
// (D170 item 4). Its inputs read the outer row's variable and view data.
func TestRowInputsRowsInsideRows(t *testing.T) {
	res := compileRows(t, "{#for row in rows}<ul>"+
		"{#for cell in row.cells, j}<li>{ cell.text === highlight }{ cell.id === row.active }{ j }</li>{/for}"+
		"</ul>{/for}")
	if got := res.sites[0].declined; got != declineNestedList {
		t.Errorf("outer row: declined = %q, want %q", got, declineNestedList)
	}
	wantListCall(t, res.JS, 0, "")
	wantListCall(t, res.JS, 1, inputsFn("s1", "s1.item?.text === __d.highlight", "s1.item?.id === s.item?.active", "s1.i"))

	// Three levels: only the innermost row is described.
	res = compileRows(t, "{#for a in as}<ul>{#for b in a.bs}<li>"+
		"{#for c in b.cs}<em>{ a.label }{ b.label }{ c.n }</em>{/for}</li>{/for}</ul>{/for}")
	if res.sites[0].declined != declineNestedList || res.sites[1].declined != declineNestedList {
		t.Errorf("both outer rows hold a list: %q, %q", res.sites[0].declined, res.sites[1].declined)
	}
	wantListCall(t, res.JS, 0, "")
	wantListCall(t, res.JS, 1, "")
	wantListCall(t, res.JS, 2, inputsFn("s2", "s.item?.label", "s1.item?.label", "s2.item?.n"))

	// The inner list runs only when its branch does, so its rows do not repeat
	// the outer row's guard. A marker's fallback is the outer row's too.
	res = compileRows(t, "{#for row in rows}<li>{#if row.open}<Slot name=\"cells\">"+
		"<ul>{#for cell in row.cells}<li>{ cell.text }{ mode }</li>{/for}</ul></Slot>{/if}</li>{/for}")
	wantListCall(t, res.JS, 1, inputsFn("s1", "s1.item?.text", "__d.mode"))
}

// The listener is written with the same target the row lists.
func TestRowInputsBindTargetIsTheEmittedTarget(t *testing.T) {
	for _, tc := range bindCases {
		if tc.handed == 0 {
			continue
		}
		res := compileRows(t, "{#for row in rows, i}"+tc.body+"{/for}")
		if target := tc.want[0]; !strings.Contains(res.JS, "this.__bind("+target+" ?? 0, ") {
			t.Errorf("%s: the listener must bind %s:\n%s", tc.name, target, res.JS)
		}
	}
}

// Every inputs function is JavaScript.
func TestRowInputsAreJavaScript(t *testing.T) {
	var js strings.Builder
	js.WriteString("export default [\n")
	for _, tc := range slices.Concat(ruleCases, partCases, kindCases, guardCases, declinedCases, bindCases, handlerCases) {
		for _, site := range compileRows(t, "{#for row in rows, i}"+tc.body+"{/for}").sites {
			js.WriteString("  " + site.inputsJS() + ",\n")
		}
	}
	js.WriteString("];\n")
	nodeCheck(t, js.String())
}
