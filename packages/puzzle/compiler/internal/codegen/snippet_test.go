package codegen

import (
	"strconv"
	"strings"
	"testing"
)

// snippet_test.go — the compiled form of a <Snippet> (D166): a one-row list.
// Every case here is one snippet body and exactly what the compiler emits for
// it: the `in` function its vnode carries and the count of handed-on values,
// or the reason the body is not described.

// snippetHead is what the vnode of snippet id carries for its inputs: `p` and
// `in`, each when it is there.
func snippetHead(js string, id int) string {
	_, rest, _ := strings.Cut(js, "params: __P"+strconv.Itoa(id)+",\n")
	head, _, _ := strings.Cut(rest, "fn: (")
	var facts []string
	for _, line := range strings.Split(head, "\n") {
		if line = strings.TrimSpace(line); strings.HasPrefix(line, "p: ") || strings.HasPrefix(line, "in: ") {
			facts = append(facts, line)
		}
	}
	return strings.Join(facts, " ")
}

// wantSnippetHead asserts what snippet id carries for the listed values, the
// first `handed` of them handed on. A body that is not described (declined)
// carries nothing.
func wantSnippetHead(t *testing.T, res *Result, id int, scope string, declined string, handed int, values ...string) {
	t.Helper()
	if got := res.snippets[id].declined; got != declined {
		t.Fatalf("declined = %q, want %q", got, declined)
	}
	want := ""
	if declined == "" {
		want = "in: " + inputsFn(scope, values...) + ","
		if handed > 0 {
			want = "p: " + strconv.Itoa(handed) + ", " + want
		}
	}
	if got := snippetHead(res.JS, id); got != want {
		t.Errorf("snippet %d carries %q, want %q\n%s", id, got, want, res.JS)
	}
}

// snippetCases are bodies of `<Row><Snippet row i>…</Snippet></Row>` in a
// view. The parameters are to the snippet what the loop variables are to a
// row, so the rule and its two kinds are the row's (rowinputs_test.go).
var snippetCases = []rowCase{
	{name: "a parameter", body: "<li>{ row.label }</li>", want: []string{"s.a.row?.label"}},
	{name: "a parameter shadows the caller's data", body: "<li>{ i }</li>", want: []string{"s.a.i"}},
	{name: "the caller's data", body: "<li>{ mode }</li>", want: []string{"__d.mode"}},
	{
		name: "an operator expression stays whole",
		body: "<li class={ row.id === selected ? 'danger' : null }>x</li>",
		want: []string{"s.a.row?.id === __d.selected ? 'danger' : null"},
	},
	{name: "a call is not run, its operand is listed", body: "<li>{ money(row.price) }</li>", want: []string{"s.a.row?.price"}},
	{
		name:   "a component prop is handed on, and comes first",
		body:   "<li>{ row.label }<Row item={ row } @pick={ pick(row.id) } /></li>",
		want:   []string{"s.a.row", "s.a.row?.label"},
		handed: 1,
	},
	{name: "the bind target is handed on", body: "<li><input value={ row.text }></li>", want: []string{"s.a.row", "s.a.row?.text"}, handed: 1},
	{
		name: "a guarded value",
		body: "<li>{#if row.open}<b>{ row.detail }</b>{:else}<i>{ mode }</i>{/if}</li>",
		want: []string{"s.a.row?.open", "(s.a.row?.open) && s.a.row?.detail", "!(s.a.row?.open) && __d.mode"},
	},
	{
		// A loop in a snippet body stays a `.map`: it is not a list of its own,
		// and its item is a name the snippet cannot see.
		name: "the item of a loop in the body",
		body: "<ul>{#for cell in row.cells}<li>{ cell.text }{ mode }</li>{/for}</ul>",
		want: []string{"s.a.row?.cells", "__d.mode"},
	},
	{name: "a cached handler lists nothing", body: "<li @click={ pick(row.id, i) }>x</li>"},
	{name: "a body with nothing to list", body: "<li class=\"x\">static</li>"},

	// A body is declined for the reasons a row is.
	{name: "a handler that reads the caller's data", body: "<li @click={ pick(row.id, mode) }>x</li>", declined: declineHandler},
	{
		name:     "a handler that reads the variable of a loop in the body",
		body:     "<ul>{#for cell in row.cells}<li @click={ pick(cell.id) }>x</li>{/for}</ul>",
		declined: declineHandler,
	},
	{name: "a clock function", body: "<li>{ timeago(row.at) }</li>", declined: declineClock},
	{name: "a mutable selector", body: "<li><Component is={ picked } /></li>", declined: declineSelector},
	{name: "an arrow passed to an app function", body: "<li>{ pick(items, x => x.id === row.id) }</li>", declined: declineArrow},
	{name: "an island whose content is not fixed", body: "<li><div island>{ row.html }</div></li>", declined: declineIsland},
}

func TestSnippetInputs(t *testing.T) {
	for _, tc := range snippetCases {
		t.Run(tc.name, func(t *testing.T) {
			res := compileRows(t, "<Row><Snippet row i>"+tc.body+"</Snippet></Row>")
			wantSnippetHead(t, res, 0, "s", tc.declined, tc.handed, tc.want...)
		})
	}
}

// Every snippet's `in` is JavaScript.
func TestSnippetInputsAreJavaScript(t *testing.T) {
	var js strings.Builder
	js.WriteString("export default [\n")
	for _, tc := range snippetCases {
		for _, site := range compileRows(t, "<Row><Snippet row i>"+tc.body+"</Snippet></Row>").snippets {
			js.WriteString("  " + site.inputsJS() + ",\n")
		}
	}
	js.WriteString("];\n")
	nodeCheck(t, js.String())
}

// The whole vnode, as text: the hoisted parameter list, the owner (the view,
// for a snippet declared outside a row), the inputs function, and a render
// function that reads its arguments off the state. A handler in the body is
// cached on that state.
func TestSnippetCompiledForm(t *testing.T) {
	got := compileRows(t, "<Row><Snippet fits=\"cell\" row><b @click={ pick(row.id) }>{ row.label }</b></Snippet></Row>").JS
	for _, want := range []string{
		"\nconst __P0 = ['row'];\n",
		"      new ViewNode(SNIPPET_TAG, {\n" +
			"        fits: 'cell',\n" +
			"        params: __P0,\n" +
			"        o: this,\n" +
			"        in: (s, v) => (v[0] = s.a.row?.label),\n" +
			"        fn: (s) => ([\n",
		"'@click': (s.h0 ??= (event) => this.events.pick(s.a.row?.id)) }, [",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("expected %q:\n%s", want, got)
		}
	}
	nodeCheck(t, got)
}

// Each declaration has its own parameter list, after the list metas: the
// array is the declaration's identity. A snippet with no parameters has an
// empty one.
func TestSnippetParamsAreHoistedPerDeclaration(t *testing.T) {
	got := compileRows(t, "{#for row in rows}<li>{ row.label }</li>{/for}"+
		"<Row><Snippet fits=\"a\" row>{ row.label }</Snippet><Snippet fits=\"b\" row>{ row.label }</Snippet>"+
		"<Snippet>none</Snippet></Row>").JS
	want := "const __L0 = { key: ViewNode.keyOf };\n" +
		"const __P0 = ['row'];\nconst __P1 = ['row'];\nconst __P2 = [];\n\n"
	if !strings.Contains(got, want) {
		t.Errorf("expected the hoisted block %q:\n%s", want, got)
	}
	for _, want := range []string{"params: __P0,", "params: __P1,", "params: __P2,"} {
		if !strings.Contains(got, want) {
			t.Errorf("expected %q:\n%s", want, got)
		}
	}
}

// A snippet declared inside a row has a state of its own, named as the next
// row scope. Its inputs read the row around it through that row's scope. The
// row that declares it is not described.
func TestSnippetDeclaredInARow(t *testing.T) {
	res := compileRows(t, "{#for group in groups}<Row><Snippet row>"+
		"<b>{ group.title }{ row.label }</b></Snippet></Row>{/for}")
	if got := res.sites[0].declined; got != declineSnippet {
		t.Errorf("the row: declined = %q, want %q", got, declineSnippet)
	}
	wantSnippetHead(t, res, 0, "s1", "", 0, "s.item?.title", "s1.a.row?.label")
	// It names the row's state, so its own state lasts no longer than the row's.
	for _, want := range []string{"params: __P0,\n        o: s,\n        in: (s1, v)", "fn: (s1) => (["} {
		if !strings.Contains(res.JS, want) {
			t.Errorf("expected %q:\n%s", want, res.JS)
		}
	}

	// The body's guards are its own: a condition around the declaration, or a
	// marker's fallback body around it, is the row's.
	res = compileRows(t, "{#for group in groups}<li>{#if group.open}<Slot name=\"cell\">"+
		"<Row><Snippet row>{ row.label }{ mode }</Snippet></Row></Slot>{/if}</li>{/for}")
	wantSnippetHead(t, res, 0, "s1", "", 0, "s1.a.row?.label", "__d.mode")
}

// A snippet declared inside a range loop or a `.map` loop is not described:
// its body can show that loop's variable, and no list holds it.
func TestSnippetDeclaredInALoopThatIsNotAList(t *testing.T) {
	for _, src := range []string{
		"{#for 1...3, n}<Row key={ n }><Snippet row>{ n }{ row.label }</Snippet></Row>{/for}",
		"{#for cell in cells}<Row key={ prefix + cell.id }><Snippet row>{ cell.text }{ row.label }</Snippet></Row>{/for}",
		"{#for row in rows}<li>{#for 1...3, n}<Row key={ n }><Snippet x>{ n }{ x }</Snippet></Row>{/for}</li>{/for}",
	} {
		res := compileRows(t, src)
		wantSnippetHead(t, res, 0, "", declineLoopVariable, 0)
	}
}

// The state's name never shadows a name the body reads. An authored binding
// around the snippet keeps its name and the state takes the mangled one; an
// authored binding inside the body is mangled, as it is inside a row.
func TestSnippetStateName(t *testing.T) {
	outer := compileRows(t, "{#for 1...3, s}<Row key={ s }><Snippet row><b @click={ pick(row.id) }>{ s }{ row.label }</b></Snippet></Row>{/for}").JS
	for _, want := range []string{
		".map((s) =>",
		"fn: (__pzls) => ([",
		"(__pzls.h0 ??= (event) => this.events.pick(__pzls.a.row?.id))",
		"__s(s, ",
		"__s(__pzls.a.row?.label, ",
	} {
		if !strings.Contains(outer, want) {
			t.Errorf("an authored binding around the snippet: expected %q:\n%s", want, outer)
		}
	}
	nodeCheck(t, outer)

	inner := compileRows(t, "<Row><Snippet row>"+
		"{#for 1...2, s}<i key={ s }>{ s }{ row.label }</i>{/for}"+
		"<b>{ items.filter(s => s.id === row.id).length }</b></Snippet></Row>")
	for _, want := range []string{
		"fn: (s) => ([",
		".map((__pzls) =>",
		"key: __pzls",
		"__d.items?.filter((__pzls) => __pzls?.id === s.a.row?.id)",
	} {
		if !strings.Contains(inner.JS, want) {
			t.Errorf("an authored binding inside the body: expected %q:\n%s", want, inner.JS)
		}
	}
	wantSnippetHead(t, inner, 0, "s", "", 0, "s.a.row?.label", "__d.items", "s.a.row?.id")
	nodeCheck(t, inner.JS)
}

// A body that holds a controlled form value says so, as a list meta does: a
// stamp that is kept is not patched, and its controls are set again from a
// list. A body that is not described is stamped every time and says nothing,
// in a row or out of one.
func TestSnippetWithAControl(t *testing.T) {
	const control = "<label><input type=\"checkbox\" checked={ row.done }></label>"
	got := compileRows(t, "<Row><Snippet row>"+control+"</Snippet></Row>").JS
	if want := "p: 1,\n        ctrl: true,\n        in: (s, v)"; !strings.Contains(got, want) {
		t.Errorf("expected %q:\n%s", want, got)
	}

	got = compileRows(t, "{#for group in groups}<Row><Snippet row>"+control+
		"<b @click={ pick(row.id, mode) }>x</b></Snippet></Row>{/for}").JS
	if want := "params: __P0,\n        fn: (s1) => (["; !strings.Contains(got, want) {
		t.Errorf("a body that is not described: expected %q:\n%s", want, got)
	}
}

// A marker that hands over arguments names a cell for the state of the
// snippet that fills it: on the row around it, from the row's cache counter,
// or on the view. A marker with no arguments has none. One inside a loop that
// is not a list has none either: every pass of the loop would share it.
func TestMarkerCell(t *testing.T) {
	for _, tc := range []struct{ name, src, want string }{
		{
			name: "on the view",
			src:  "<Slot name=\"cell\" row={ lead } />",
			want: "new ViewNode(SLOT_TAG, { name: 'cell', args: { row: __d.lead }, st: (this.__c[0] ??= {}) })",
		},
		{
			name: "on the row, after the row's other caches",
			src:  "{#for row in rows}<li><p><b>a</b><i>b</i></p><Children row={ row } /></li>{/for}",
			want: "new ViewNode(SLOT_TAG, { args: { row: s.item }, st: (s.c[1] ??= {}) })",
		},
		{name: "no arguments", src: "<Slot name=\"cell\" />", want: "new ViewNode(SLOT_TAG, { name: 'cell' })"},
		{
			name: "in a range loop",
			src:  "{#for 1...3, n}<li><Slot name=\"cell\" n={ n } /></li>{/for}",
			want: "new ViewNode(SLOT_TAG, { name: 'cell', args: { n: n } })",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := compileRows(t, tc.src).JS; !strings.Contains(got, tc.want) {
				t.Errorf("expected %q:\n%s", tc.want, got)
			}
		})
	}
}
