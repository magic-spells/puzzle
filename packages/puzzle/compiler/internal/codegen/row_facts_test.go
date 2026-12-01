package codegen

import (
	"strings"
	"testing"
)

// row_facts_test.go — which reads reach a row's inputs (D170). A value handed
// to a library function is listed as the row shows it; a handler argument is
// read at fire time off the live row scope and is not listed at all.

// A whole record passed as a function ARGUMENT reaches whatever the function
// reads off it (`byline` reading post.author.name), so the row lists the
// record whole, as a value it shows. That is an object, so the row is always
// built — in every value position.
func TestRowFactsFunctionArgumentIsShownWhole(t *testing.T) {
	cases := []struct {
		name   string
		body   string
		inputs string
	}{
		{"text interpolation", "<p>{ byline('by', post) }</p>", "(s, v) => (v[0] = s.item)"},
		{"brace-only attribute", "<p title={ byline('by', post) }>x</p>", "(s, v) => (v[0] = s.item)"},
		{"quoted attribute", `<p title="a { byline('by', post) }">x</p>`, "(s, v) => (v[0] = s.item)"},
		{"component prop", "<Row label={ byline('by', post) } />", "(s, v) => (v[0] = s.item)"},
		{"markup call", "<p>{ raw(byline('by', post)) }</p>", "(s, v) => (v[0] = s.item)"},
		// A depth-one member as an argument lists the member's value.
		{"member argument", "<p>{ byline('by', post.title) }</p>", "(s, v) => (v[0] = s.item?.title)"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := compileSrc(t, listSrc("  {#for post in posts}<div>"+tc.body+"</div>{/for}"))
			// The record is shown, not handed on, also where the call is a prop
			// value: the meta counts nothing.
			wantListMeta(t, got, 0, "key: ViewNode.keyOf")
			wantListCall(t, got, 0, tc.inputs)
		})
	}
}

// Handler arguments are evaluated when the event fires, against `s.item`/`s.i`,
// which listRows refreshes on a reused row too — so the row lists none of
// them. Without this a handler reading `todo.author.id` would build the row
// again whenever the author changed.
func TestRowFactsHandlerArgumentsAreFireTime(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for todo in todos, i}<li @click={ remove(todo.id, todo.author.id, i) }>{ todo.text }</li>{/for}",
	))
	wantListCall(t, got, 0, "(s, v) => (v[0] = s.item?.text)")
	if !strings.Contains(got, "(s.h0 ??= (event) => this.events.remove(s.item?.id, s.item?.author?.id, s.i))") {
		t.Errorf("the handler must stay row-cached and read the live row scope:\n%s", got)
	}

	// A render-time read of the same members is listed.
	render := compileSrc(t, listSrc(
		"  {#for todo in todos, i}<li @click={ remove(todo.id) }>{ todo.author.id } { i }</li>{/for}",
	))
	wantListCall(t, render, 0, "(s, v) => (v[0] = s.item?.author?.id, v[1] = s.i)")

	// A handler-valued conditional is not cached, so its row is not described.
	cond := compileSrc(t, listSrc(
		"  {#for todo in todos}<li @click={ todo.done ? undo(todo.id) : null }>x</li>{/for}",
	))
	wantListCall(t, cond, 0, "")
}
