package codegen

import (
	"strings"
	"testing"
)

// listblock_test.go — item-form {#for} lowering to a persistent list block
// (D170, list blocks). The list call and the site meta const are the contract
// between the compiler and the runtime block, so both are pinned here: the
// meta holds `key`, `ctrl` and `p` and nothing else, and the call ends with
// the row's inputs function, or at the meta for a row that is not described
// (rowinputs_test.go holds the listing rule itself).

// listSrc wraps a template body in a compilable view whose data() names the
// roots these tests read.
func listSrc(body string) string {
	return viewSrc(body,
		"import { PuzzleView } from '@magic-spells/puzzle';\n"+
			"import Row from './Row.pzl';\n"+
			"export default class T extends PuzzleView {}")
}

func TestListBlockSyntheticKey(t *testing.T) {
	got := compileSrc(t, listSrc("  {#for todo in todos}<li>{ todo.text }</li>{/for}"))
	// The site meta hoists the D58 resolver out of render(); the row root's
	// FIRST attribute is the block's resolved key.
	wantListMeta(t, got, 0, "key: ViewNode.keyOf")
	if !strings.Contains(got, "__l(this, this, 0, __d.todos, (s) =>\n") {
		t.Errorf("expected the list call with `this` as owner and site 0:\n%s", got)
	}
	if !strings.Contains(got, "new ViewNode('li', { key: s.k }") {
		t.Errorf("expected `key: s.k` as the row root's first attr:\n%s", got)
	}
	// The meta and the row's inputs function close the list call.
	wantListCall(t, got, 0, "(s, v) => (v[0] = s.item?.text)")
	if strings.Contains(got, ".map((todo)") {
		t.Errorf("an item-form loop must not keep the .map emission:\n%s", got)
	}
}

// The block is reached through an IMPORT, not through a PuzzleView method, so a
// module that lowers no loop never names views/listBlock.js and the bundler
// drops it — the same tree-shaking contract `displayValue as __s` carries.
func TestListBlockImportOnlyWhenLowered(t *testing.T) {
	got := compileSrc(t, listSrc("  {#for todo in todos}<li>{ todo.text }</li>{/for}"))
	if !strings.Contains(got, "import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';") {
		t.Errorf("a lowered loop must add `listRows as __l` after `displayValue as __s`:\n%s", got)
	}
	// No loop at all: the import line is byte-identical to pre-D170 output.
	none := compileSrc(t, listSrc("  <li>plain</li>"))
	if strings.Contains(none, "listRows") || strings.Contains(none, "__l(") {
		t.Errorf("a loop-free module must not import the list block:\n%s", none)
	}
	// A loop that is NOT lowered (range form) must not import it either.
	ranged := compileSrc(t, listSrc("  {#for 1...3, n}<span>{ n }</span>{/for}"))
	if strings.Contains(ranged, "listRows") || strings.Contains(ranged, "__l(") {
		t.Errorf("a range loop must not import the list block:\n%s", ranged)
	}
}

// An explicit key moves INTO the meta with the loop local left bare; the row
// root still carries `key: s.k`, so the block owns row identity either way.
func TestListBlockExplicitKey(t *testing.T) {
	got := compileSrc(t, listSrc("  {#for todo in todos}<li key={ todo.slug }>{ todo.text }</li>{/for}"))
	wantListMeta(t, got, 0, "key: (todo) => todo?.slug")
	if !strings.Contains(got, "new ViewNode('li', { key: s.k }") {
		t.Errorf("the row root must carry the block key, not the author's expression:\n%s", got)
	}
	if strings.Contains(got, "key: todo.slug,") {
		t.Errorf("the author's key must not also stay on the row root:\n%s", got)
	}
}

// A hoisted key whose expression opens with an object literal is wrapped in
// parentheses, or the arrow would read its `{` as a block (the rule arrow()
// applies to an arrow body).
func TestListBlockExplicitKeyStartingWithObject(t *testing.T) {
	got := compileSrc(t, listSrc("  {#for item in items}<li key={ ({ a: item.id }).a }>{ item.text }</li>{/for}"))
	wantListMeta(t, got, 0, "key: (item) => ({ a: item?.id }?.a)")
	nodeCheck(t, got)
}

// An explicit key that reads the counter takes the second arrow parameter.
func TestListBlockExplicitKeyReadsCounter(t *testing.T) {
	got := compileSrc(t, listSrc("  {#for todo in todos, i}<li key={ i }>{ todo.text }</li>{/for}"))
	wantListMeta(t, got, 0, "key: (todo, i) => i")
}

// The site meta const sits at MODULE scope, where `__d` and `__f` do not
// exist, so a key expression reading render state cannot be hoisted. Such a
// site keeps today's `.map(…)` emission rather than emitting an arrow that
// throws on its first call.
func TestListBlockKeyReadingDataKeepsMap(t *testing.T) {
	got := compileSrc(t, listSrc("  {#for todo in todos}<li key={ prefix + todo.id }>{ todo.text }</li>{/for}"))
	if !strings.Contains(got, "__e(__d.todos).map((todo) =>") {
		t.Errorf("a data-reading explicit key must keep the .map emission:\n%s", got)
	}
	if strings.Contains(got, "__L0") || strings.Contains(got, "__l(") {
		t.Errorf("a data-reading explicit key must not produce a list block:\n%s", got)
	}
	if !strings.Contains(got, "key: __d.prefix + todo?.id") {
		t.Errorf("the author's key must stand verbatim on the row root:\n%s", got)
	}
}

// The counter is a value like any other: a row that shows it lists it, so the
// row is built again when it moves to another index. A row that does not show
// it is not.
func TestListBlockCounterIsAnInput(t *testing.T) {
	with := compileSrc(t, listSrc("  {#for todo in todos, i}<li>{ i }. { todo.text }</li>{/for}"))
	wantListCall(t, with, 0, "(s, v) => (v[0] = s.i, v[1] = s.item?.text)")
	if !strings.Contains(with, "__s(s.i,") {
		t.Errorf("the counter must resolve to the row scope:\n%s", with)
	}
	without := compileSrc(t, listSrc("  {#for todo in todos, i}<li>{ todo.text }</li>{/for}"))
	wantListCall(t, without, 0, "(s, v) => (v[0] = s.item?.text)")
}

// `ctrl: true` marks a row holding a controlled form value, which a clean pass
// must still re-assert against the live DOM.
func TestListBlockCtrlFlag(t *testing.T) {
	cases := []struct {
		name string
		body string
		want bool
	}{
		{"dynamic checked", "  {#for todo in todos}<li><input type=\"checkbox\" checked={ todo.done } /></li>{/for}", true},
		{"static value", "  {#for todo in todos}<li><input value=\"x\" /></li>{/for}", true},
		{"textarea value", "  {#for todo in todos}<li><textarea value={ todo.body }></textarea></li>{/for}", true},
		{"select value", "  {#for todo in todos}<li><select value={ todo.mode }></select></li>{/for}", true},
		{"no control", "  {#for todo in todos}<li><input type=\"text\" /></li>{/for}", false},
		{"non-control value attr", "  {#for todo in todos}<li><option value=\"x\">a</option></li>{/for}", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := compileSrc(t, listSrc(tc.body))
			if strings.Contains(got, "ctrl: true") != tc.want {
				t.Errorf("ctrl: true = %v, want %v:\n%s", !tc.want, tc.want, got)
			}
		})
	}
}

// A handler that reads view data stays a fresh closure over the render's `__d`
// (D62 unchanged), so a reused row would fire it with old data. Such a row is
// not described: its call has no inputs function, and it is built on every
// update.
func TestListBlockHandlerReadingViewDataIsNotDescribed(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for todo in todos}\n"+
			"    <li class=\"{#if todo.id === selectedId}on{/if}\" @click={ pick(todo, mode) }>{ todo.text }</li>\n"+
			"  {/for}",
	))
	wantListMeta(t, got, 0, "key: ViewNode.keyOf")
	wantListCall(t, got, 0, "")
	if !strings.Contains(got, "'@click': (event) => this.events.pick(s.item, __d.mode)") {
		t.Errorf("a data-reading row handler must stay a fresh closure:\n%s", got)
	}
}

// The meta holds the site's fixed facts and nothing else: `key`, `ctrl` when
// the body holds a controlled form value, and `p`, the count of handed-on
// inputs. What a row reads is in its inputs function, so no body adds a field,
// and no module is stamped with the view data its rows read.
func TestListBlockMeta(t *testing.T) {
	for _, tc := range []struct{ name, body, meta string }{
		{"the counter, view data, a relation and a call", "<li>{ i }{ mode }{ todo.author.name }{ byline(todo) }</li>", "key: ViewNode.keyOf"},
		{"a clock function", "<li>{ timeago(todo.at) }</li>", "key: ViewNode.keyOf"},
		{"a control", "<li><input value=\"x\" /></li>", "key: ViewNode.keyOf, ctrl: true"},
		{"two props", "<Row todo={ todo } on={ todo.id === selectedId } />", "key: ViewNode.keyOf, p: 2"},
		{"a bound control", "<li><input value={ todo.text } /></li>", "key: ViewNode.keyOf, ctrl: true, p: 1"},
		{"a row that is not described counts nothing", "<Row todo={ todo } @pick={ pick(mode) } />", "key: ViewNode.keyOf"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := compileSrc(t, listSrc("  {#for todo in todos, i}"+tc.body+"{/for}"))
			wantListMeta(t, got, 0, tc.meta)
			if strings.Contains(got, "__roots") {
				t.Errorf("no module is stamped with the view data its rows read:\n%s", got)
			}
		})
	}
}

// View data a row shows is one of that row's inputs. View data read outside
// every loop is nobody's input.
func TestListBlockViewDataIsAnInput(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  <h1>{ pageTitle }</h1>\n"+
			"  {#for todo in todos}<li>{ todo.text } { mode }</li>{/for}",
	))
	wantListCall(t, got, 0, "(s, v) => (v[0] = s.item?.text, v[1] = __d.mode)")
}

// Every read of the item is listed as the value the row shows, once, in the
// order it is first read: a field, a relation, a deeper path. A record's own
// revision is not what decides, so none of them needs a rule of its own. The
// item passed WHOLE to a function is shown whole, an object, so that row is
// always built. Handed to a component it is compared as the child compares
// it, and as a handler argument it is read when the handler fires.
func TestListBlockItemReads(t *testing.T) {
	cases := []struct {
		name   string
		body   string
		meta   string
		inputs string
	}{
		{"depth one", "<li>{ todo.text } { todo.author }</li>", "", "(s, v) => (v[0] = s.item?.text, v[1] = s.item?.author)"},
		{"listed once, in first-read order", "<li>{ todo.b } { todo.a } { todo.b }</li>", "", "(s, v) => (v[0] = s.item?.b, v[1] = s.item?.a)"},
		{"deep path", "<li>{ todo.author.name }</li>", "", "(s, v) => (v[0] = s.item?.author?.name)"},
		{"a size field of the item", "<li>{ todo.size }</li>", "", "(s, v) => (v[0] = s.item?.size)"},
		{"count of a member", "<li>{ todo.tags.length }</li>", "", "(s, v) => (v[0] = s.item?.tags?.length)"},
		{"dynamic member", "<li>{ todo[key] }</li>", "", "(s, v) => (v[0] = s.item?.[__d.key])"},
		{"item into a function", "<li>{ byline(todo) }</li>", "", "(s, v) => (v[0] = s.item)"},
		{"whole item as a prop", "<Row todo={ todo } />", ", p: 1", "(s, v) => (v[0] = s.item)"},
		{"whole item as a handler arg", "<li @click={ del(todo) }>x</li>", "", "() => {}"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := compileSrc(t, listSrc("  {#for todo in todos}"+tc.body+"{/for}"))
			wantListMeta(t, got, 0, "key: ViewNode.keyOf"+tc.meta)
			wantListCall(t, got, 0, tc.inputs)
		})
	}
}

// Nested loops: the inner factory parameter is `s1`, the inner call's owner is
// the enclosing scope object, and an inner body reads the outer item through
// the outer scope's name.
func TestListBlockNestedLoops(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for group in groups}\n"+
			"    <div>\n"+
			"      {#for item in group.items}<p @click={ pick(item, group) }>{ item.name }</p>{/for}\n"+
			"    </div>\n"+
			"  {/for}",
	))
	for _, want := range []string{
		"const __L0 = { key: ViewNode.keyOf };\nconst __L1 = { key: ViewNode.keyOf };\n",
		"__l(this, this, 0, __d.groups, (s) =>\n",
		"__l(this, s, 1, s.item?.items, (s1) =>\n",
		"new ViewNode('p', {\n        key: s1.k,",
		"'@click': (s1.h0 ??= (event) => this.events.pick(s1.item, s.item)),",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("expected %q:\n%s", want, got)
		}
	}
	// The outer row holds a list, so it is not described. The inner row is: its
	// function takes the inner scope, and its handler lists nothing.
	wantListCall(t, got, 0, "")
	wantListCall(t, got, 1, "(s1, v) => (v[0] = s1.item?.name)")
}

// A loop inside a <Snippet> body keeps today's `.map(…)`: the body is stamped
// fresh per expansion, so a block keyed by site id would be shared between
// stamps.
func TestListBlockSnippetBodyKeepsMap(t *testing.T) {
	got := compileSrc(t, listSrc("  <Row><Snippet rows>{#for r in rows}<li>{ r.name }</li>{/for}</Snippet></Row>"))
	if !strings.Contains(got, "__e(rows).map((r) =>") {
		t.Errorf("a loop inside a snippet body must keep the .map emission:\n%s", got)
	}
	if strings.Contains(got, "__L0") || strings.Contains(got, "__l(") {
		t.Errorf("a snippet body must produce no list block:\n%s", got)
	}
	if !strings.Contains(got, "key: ViewNode.keyOf(r)") {
		t.Errorf("a snippet-body row must keep the inline D58 key:\n%s", got)
	}
}

// Range loops are never lowered, with or without a counter: they map the
// guarded number list (`__r`, D173 V12).
func TestListBlockRangeUnchanged(t *testing.T) {
	got := compileSrc(t, listSrc("  {#for 1...count, n}<span key={ n }>{ n }</span>{/for}"))
	if !strings.Contains(got, "__r(1, __d.count).map((n) =>") {
		t.Errorf("range form must map the loopRange list:\n%s", got)
	}
	if strings.Contains(got, "__L0") || strings.Contains(got, "__l(") {
		t.Errorf("a range loop must produce no list block:\n%s", got)
	}
}

// A range loop nested in a row still keeps its own emission, and a handler
// capturing the RANGE variable must not be cached on the row scope — that
// binding is re-made per iteration, so a cached closure would freeze it.
func TestListBlockRangeInsideRowNotRowCached(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for todo in todos}<li>{#for 1...3, n}<b @click={ pick(n) }>{ n }</b>{/for}</li>{/for}",
	))
	if !strings.Contains(got, "'@click': (event) => this.events.pick(n)") {
		t.Errorf("a range-variable handler must stay a fresh closure:\n%s", got)
	}
	if strings.Contains(got, "s.h0") {
		t.Errorf("a range-variable handler must not cache on the row scope:\n%s", got)
	}
}

// The conditional-arity gate is unchanged: an item-form site is still unstable
// occupancy (its keys may resolve null), a range site is still provable.
func TestListBlockConditionalArityUnchanged(t *testing.T) {
	item := compileSrc(t, listSrc("  {#if show}{#for todo in todos}<li>{ todo.text }</li>{/for}{/if}\n  <input placeholder=\"n\" />"))
	if strings.Contains(item, "new ViewNode('#')") {
		t.Errorf("an item-form branch must still block arity padding:\n%s", item)
	}
	rangeForm := compileSrc(t, listSrc("  {#if show}{#for 1...3}<li>x</li>{/for}{/if}\n  <input placeholder=\"n\" />"))
	if !strings.Contains(rangeForm, ": []),") {
		t.Errorf("a range-only branch has static length 0 and must stay empty:\n%s", rangeForm)
	}
}

// Site ids and scope names are deterministic, so recompiling unchanged source
// is byte-stable.
func TestListBlockByteStable(t *testing.T) {
	src := listSrc("  {#for a in xs}<li>{ a.n }</li>{/for}\n  {#for b in ys}<li>{ b.n }</li>{/for}")
	got := compileSrc(t, src)
	if !strings.Contains(got, "const __L0 = { key: ViewNode.keyOf };\nconst __L1 = { key: ViewNode.keyOf };\n") {
		t.Errorf("site metas must be emitted in source order:\n%s", got)
	}
	wantListCall(t, got, 0, "(s, v) => (v[0] = s.item?.n)")
	wantListCall(t, got, 1, "(s, v) => (v[0] = s.item?.n)")
	if again := compileSrc(t, src); again != got {
		t.Error("recompiling the same source must be byte-stable; outputs differ")
	}
}

// The key arrow lives at module scope, so it may close over NOTHING but its own
// parameters. A key reading an enclosing row's local would compile to `s.item…`
// outside render() — a ReferenceError on the block's first key call — so such a
// site keeps its `.map(…)` emission instead.
func TestListBlockKeyReadingEnclosingRowKeepsMap(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for todo in todos}\n"+
			"    <div>{#for tag in todo.tags}<li key={ todo.id + tag.id }>{ tag.n }</li>{/for}</div>\n"+
			"  {/for}",
	))
	if !strings.Contains(got, "__e(s.item?.tags).map((tag) =>") {
		t.Errorf("the inner loop must keep the .map emission:\n%s", got)
	}
	if strings.Contains(got, "__L1") {
		t.Errorf("the inner loop must produce no site meta:\n%s", got)
	}
	for _, line := range strings.Split(got, "\n") {
		if strings.HasPrefix(line, "const __L") && (strings.Contains(line, "s.item") || strings.Contains(line, "__d.")) {
			t.Errorf("a module-scope key arrow must close over nothing from render():\n%s", line)
		}
	}
}

// A key reading a <Snippet> parameter is the same hazard by another route.
func TestListBlockKeyReadingSnippetParamKeepsMap(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  <Row><Snippet prefix>{#for todo in todos}<li key={ prefix + todo.id }>{ todo.text }</li>{/for}</Snippet></Row>",
	))
	if strings.Contains(got, "__l(") {
		t.Errorf("a snippet body must produce no list block at all:\n%s", got)
	}
}

// --- C1: nothing inside a NON-LOWERED loop body may lower ---

// A range body is emitted once and evaluated per iteration, so an item-form loop
// inside it would take one site id and one block shared by every iteration — the
// same row vnode objects mounted at two DOM positions, so updating the source
// array only reaches the last one.
func TestListBlockNeverLowersInsideRangeBody(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for 1...2, n}\n"+
			"    <ul key={ n }>\n"+
			"      {#for item in items}<li>{ item.name }</li>{/for}\n"+
			"    </ul>\n"+
			"  {/for}",
	))
	if strings.Contains(got, "__l(") || strings.Contains(got, "__L0") {
		t.Errorf("a loop inside a range body must not lower:\n%s", got)
	}
	if !strings.Contains(got, "__e(__d.items).map((item) =>") {
		t.Errorf("it must keep the .map emission:\n%s", got)
	}
	if strings.Contains(got, "listRows") {
		t.Errorf("a file that lowers nothing must not import the list block:\n%s", got)
	}
}

// The explicit-key `.map` fallback is a non-lowered body for exactly the same
// reason — it is emitted once and evaluated per iteration — so a loop nested
// inside one keeps `.map` too, and no static subtree inside it takes a slot.
func TestListBlockNeverLowersInsideMapFallbackBody(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for group in groups}\n"+
			"    <section key={ prefix + group.id }>\n"+
			"      <div class=\"chrome\"><span>A</span><b>B</b></div>\n"+
			"      {#for item in group.items}<li>{ item.name }</li>{/for}\n"+
			"    </section>\n"+
			"  {/for}",
	))
	if strings.Contains(got, "__l(") || strings.Contains(got, "__L0") {
		t.Errorf("neither loop may lower (the outer key reads render scope):\n%s", got)
	}
	if !strings.Contains(got, "__e(group?.items).map((item) =>") {
		t.Errorf("the nested loop must keep the .map emission:\n%s", got)
	}
	if strings.Contains(got, "this.__c[") || strings.Contains(got, ".c[") {
		t.Errorf("a static subtree inside a .map fallback body must take no slot:\n%s", got)
	}
}

// A range nested inside a LOWERED row is the same hazard one level in: the range
// body is still emitted once and evaluated per iteration, so an item loop inside
// it must not lower even though a row scope is available to own it.
func TestListBlockRangeInsideRowDoesNotLowerNestedItemLoop(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for todo in todos}\n"+
			"    <li>\n"+
			"      {#for 1...2, n}\n"+
			"        <ul key={ n }>\n"+
			"          {#for tag in todo.tags}<em>{ tag.name }</em>{/for}\n"+
			"        </ul>\n"+
			"      {/for}\n"+
			"    </li>\n"+
			"  {/for}",
	))
	if n := strings.Count(got, "__l(this,"); n != 1 {
		t.Errorf("exactly one lowered site (the outer loop), got %d:\n%s", n, got)
	}
	if strings.Contains(got, "__L1") {
		t.Errorf("the loop inside the range must produce no site meta:\n%s", got)
	}
	if !strings.Contains(got, "__e(s.item?.tags).map((tag) =>") {
		t.Errorf("it must keep the .map emission, reading the row through the scope:\n%s", got)
	}
}

// --- C2: an authored bare binding must never shadow the row scope object ---

// The row scope object is `s`, so a range counter spelled `s` inside a row used
// to emit `.map((s) => … s.item.text …)` — a TypeError on the first iteration.
// The authored binding is mangled instead; the row scope name never moves.
func TestListBlockRangeCounterShadowingRowScope(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for todo in todos}\n"+
			"    <li>{#for 1...2, s}<i key={ s }>{ s }: { todo.text }</i>{/for}</li>\n"+
			"  {/for}",
	))
	if strings.Contains(got, ".map((s) =>") {
		t.Errorf("a range counter must not shadow the row scope object:\n%s", got)
	}
	if !strings.Contains(got, ".map((__pzls) =>") {
		t.Errorf("the colliding counter must be mangled:\n%s", got)
	}
	if !strings.Contains(got, "key: __pzls") {
		t.Errorf("the counter's reads must be rewritten to the mangled name:\n%s", got)
	}
	if !strings.Contains(got, "__s(s.item?.text,") {
		t.Errorf("the row local must still read off the row scope:\n%s", got)
	}
	// The row cannot see the range counter, so only the row local is listed.
	wantListCall(t, got, 0, "(s, v) => (v[0] = s.item?.text)")
}

// The `.map` fallback binds its item and counter bare too.
func TestListBlockFallbackItemShadowingRowScope(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for todo in todos}\n"+
			"    <ul>{#for s in todo.tags}<li key={ prefix + s.id }>{ s.name }{ todo.text }</li>{/for}</ul>\n"+
			"  {/for}",
	))
	if strings.Contains(got, ".map((s) =>") {
		t.Errorf("a fallback loop item must not shadow the row scope object:\n%s", got)
	}
	if !strings.Contains(got, "__e(s.item?.tags).map((__pzls) =>") {
		t.Errorf("the colliding item must be mangled:\n%s", got)
	}
	if !strings.Contains(got, "__pzls?.name") {
		t.Errorf("the item's reads must be rewritten to the mangled name:\n%s", got)
	}
	if !strings.Contains(got, "__s(s.item?.text,") {
		t.Errorf("the row local must still read off the row scope:\n%s", got)
	}
	// The row cannot see the fallback loop's item: it lists the collection, the
	// view data the key reads, and its own local.
	wantListCall(t, got, 0, "(s, v) => (v[0] = s.item?.tags, v[1] = s.item?.text, v[2] = __d.prefix)")
}

// Nested rows are `s`, `s1`, …, so the collision test is per live scope name.
func TestListBlockNestedRangeCounterShadowingInnerRowScope(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for group in groups}\n"+
			"    <ul>{#for item in group.items}\n"+
			"      <li>{#for 1...2, s1}<i key={ s1 }>{ s1 }{ item.name }</i>{/for}</li>\n"+
			"    {/for}</ul>\n"+
			"  {/for}",
	))
	if strings.Contains(got, ".map((s1) =>") {
		t.Errorf("a range counter must not shadow the inner row scope object:\n%s", got)
	}
	if !strings.Contains(got, ".map((__pzls1) =>") {
		t.Errorf("the colliding counter must be mangled:\n%s", got)
	}
	if !strings.Contains(got, "__s(s1.item?.name,") {
		t.Errorf("the inner row local must still read off `s1`:\n%s", got)
	}
	wantListCall(t, got, 1, "(s1, v) => (v[0] = s1.item?.name)")
}

// A <Snippet> parameter is destructured by its AUTHORED name — the marker
// argument contract — but binds a mangled local when it would shadow a row.
func TestListBlockSnippetParamShadowingRowScope(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for todo in todos}<li><Row><Snippet s>{ s }{ todo.text }</Snippet></Row></li>{/for}",
	))
	if !strings.Contains(got, "params: ['s']") {
		t.Errorf("the snippet's declared parameter name must stay authored:\n%s", got)
	}
	if !strings.Contains(got, "fn: ({ s: __pzls }) =>") {
		t.Errorf("the colliding parameter must bind a mangled local:\n%s", got)
	}
	if !strings.Contains(got, "__s(__pzls,") {
		t.Errorf("the parameter's reads must be rewritten to the mangled name:\n%s", got)
	}
	if !strings.Contains(got, "__s(s.item?.text,") {
		t.Errorf("the row local must still read off the row scope:\n%s", got)
	}
	// A row that declares a snippet is not described.
	wantListCall(t, got, 0, "")
}

// --- C3: an inner row is built again when a value of the row around it changes ---

// An inner row that shows a value of the row around it lists that value, read
// through the outer scope, so it is built again when the value changes and
// reused when it does not. The outer row holds a list, so it is not described
// and the inner list runs on every update.
func TestListBlockInnerRowListsTheEnclosingRowsValue(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for group in groups}\n"+
			"    <section>\n"+
			"      {#for item in group.items}<p>{ group.label }: { item.name }</p>{/for}\n"+
			"    </section>\n"+
			"  {/for}",
	))
	wantListCall(t, got, 0, "")
	wantListCall(t, got, 1, "(s1, v) => (v[0] = s.item?.label, v[1] = s1.item?.name)")
}

// The counter of the row around it is the same kind of value.
func TestListBlockInnerRowListsTheEnclosingCounter(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for group in groups, gi}\n"+
			"    <section>{#for item in group.items}<p>{ gi }: { item.name }</p>{/for}</section>\n"+
			"  {/for}",
	))
	wantListCall(t, got, 0, "")
	wantListCall(t, got, 1, "(s1, v) => (v[0] = s.i, v[1] = s1.item?.name)")
}

// Three levels: every row that holds a list is not described, so the innermost
// list always runs, and its rows list the outermost row's value themselves.
func TestListBlockInnermostRowListsThroughAMiddleSite(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for a in as}\n"+
			"    <ul>{#for b in a.bs}\n"+
			"      <li>{#for c in b.cs}<em>{ a.label }{ c.n }</em>{/for}</li>\n"+
			"    {/for}</ul>\n"+
			"  {/for}",
	))
	wantListCall(t, got, 0, "")
	wantListCall(t, got, 1, "")
	wantListCall(t, got, 2, "(s2, v) => (v[0] = s.item?.label, v[1] = s2.item?.n)")
}

// A handler ARGUMENT that reads the row around it is read when the handler
// fires, so the inner row does not list it.
func TestListBlockHandlerArgumentOfAnEnclosingRowIsNotListed(t *testing.T) {
	got := compileSrc(t, listSrc(
		"  {#for group in groups}\n"+
			"    <section>{#for item in group.items}<p @click={ pick(item, group) }>{ item.name }</p>{/for}</section>\n"+
			"  {/for}",
	))
	wantListCall(t, got, 1, "(s1, v) => (v[0] = s1.item?.name)")
}

// --- C4: a record the row shows whole ---

// A record is listed whole only where the row shows it whole: passed to a
// function, or displayed. That is an object, so the row is always built, which
// is right: the function can read through it to a related record. Anywhere a
// member is read, the member's value is listed. Handed to a component the
// record is compared by identity and revision, and a handler argument is read
// when the handler fires.
func TestListBlockRecordReads(t *testing.T) {
	cases := []struct {
		name   string
		body   string
		meta   string
		inputs string
	}{
		{"function call", "<li>{ authorName(post) }</li>", "", "(s, v) => (v[0] = s.item)"},
		{"parenthesised member access", "<li>{ (post).author.name }</li>", "", "(s, v) => (v[0] = s.item?.author?.name)"},
		{"function argument", "<li>{ byline('by', post) }</li>", "", "(s, v) => (v[0] = s.item)"},
		{"operand of a larger expression", "<li>{ 'by ' + post }</li>", "", "(s, v) => (v[0] = 'by ' + s.item)"},
		{"deep path", "<li>{ post.author.name }</li>", "", "(s, v) => (v[0] = s.item?.author?.name)"},
		{"display of the record", "<li>{ post }</li>", "", "(s, v) => (v[0] = s.item)"},
		{"depth-one member", "<li>{ post.title }</li>", "", "(s, v) => (v[0] = s.item?.title)"},
		{"function over a member", "<li>{ capitalize(post.title) }</li>", "", "(s, v) => (v[0] = s.item?.title)"},
		{"whole record as a prop", "<Row post={ post } />", ", p: 1", "(s, v) => (v[0] = s.item)"},
		{"whole record as a handler arg", "<li @click={ del(post) }>x</li>", "", "() => {}"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := compileSrc(t, listSrc("  {#for post in posts}"+tc.body+"{/for}"))
			wantListMeta(t, got, 0, "key: ViewNode.keyOf"+tc.meta)
			wantListCall(t, got, 0, tc.inputs)
		})
	}
}

// --- C5: a clock function ---

// A row that calls a clock function is not described: its value changes with
// no input changing, so the row is built on every update. The expression
// language reaches no other mutable global (DESIGN-expr-v2 §1: no Date or
// Math.random, and a browser global such as `window` read as a value is a
// compile error) and no view instance; the Math globals it has are pure.
func TestListBlockClockFunctionIsNotDescribed(t *testing.T) {
	cases := []struct {
		name   string
		body   string
		inputs string
	}{
		{"Math.PI stays pure", "<li>{ Math.PI * todo.a }</li>", "(s, v) => (v[0] = Math.PI * s.item?.a)"},
		{"Math.round stays pure", "<li>{ Math.round(todo.a) }</li>", "(s, v) => (v[0] = s.item?.a)"},
		{"timeago call", "<li>{ timeago(todo.createdAt) }</li>", ""},
		// Every other shipped function is a pure function of its input.
		{"a pure built-in", "<li>{ date(todo.createdAt) }</li>", "(s, v) => (v[0] = s.item?.createdAt)"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			wantListCall(t, compileSrc(t, listSrc("  {#for todo in todos}"+tc.body+"{/for}")), 0, tc.inputs)
		})
	}
	// A clock read in a HANDLER ARGUMENT happens at fire time, not during
	// render, so it is not the clock that decides. A handler that calls a
	// library function is not cached, and that is why its row is not described.
	handler := compileRows(t, "{#for todo in todos}<li @click={ go(timeago(todo.at)) }>{ todo.text }</li>{/for}")
	if got := handler.sites[0].declined; got != declineHandler {
		t.Errorf("declined = %q, want %q", got, declineHandler)
	}
}
