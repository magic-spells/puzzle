package codegen

import (
	"slices"
	"strconv"
	"strings"

	"github.com/magic-spells/puzzle/packages/puzzle-lang/expr"
	"github.com/magic-spells/puzzle/packages/puzzle-lang/parser"
)

// rowinputs.go — what each list row shows
// (DECISION-D170-INCREMENTAL-VDOM-LISTS, row inputs).
//
// For every lowered item-form {#for} the compiler lists the values a row
// shows, as the text of one function, the last argument of the list call. The
// runtime runs it to learn whether a row changed since it was built:
//
//	(s, v) => (v[0] = s.item, v[1] = s.item?.id === __d.selected)
//
// The list is recorded where a row's render code is written: a value position
// (valueInto) and a two-way bind target (autoBindKV). A handler adds nothing
// to it: it is cached and reads its arguments when it fires, or the row is not
// described (attrKV). A value cannot reach the render function any other way.
//
// One rule decides what is listed. From each value position the row takes the
// LARGEST sub-expressions it can evaluate by itself and compare: no call, no
// arrow function, no object or array literal, every name view data or a loop
// variable of this row or a row around it, and at least one name read. Where
// an expression does not qualify, its parts are looked at the same way. So a
// call is never run by the check; its operands are listed.
//
// There are two kinds of input. A value the row SHOWS is compared by value. A
// value the row HANDS ON (a component prop, a slot marker's argument, a bind
// target) is compared the way its receiver compares it, by identity. Handed-on
// inputs come first. The same expression is listed once, and as shown when it
// is both.
//
// A value under a condition is listed under that condition, so the check reads
// what the row would read:
//
//	// {#if row.open}{ row.detail }{:else}{ row.summary }{/if}
//	v[0] = s.item?.open,
//	v[1] = (s.item?.open) && s.item?.detail,
//	v[2] = !(s.item?.open) && s.item?.summary
//
// Some rows depend on more than the values they show. Such a row is not
// described: it has a reason in place of a list, and it is built on every
// update.
//
// A <Snippet> body is listed by the same rule, as its `in` function
// (emitSnippet). Its parameters are to it what the loop variables are to a
// row, and a body that is not described has no `in`.

// Why a row is not described.
const (
	// When the outer row is reused, the list inside it does not run. The rows
	// of the inner list are described like any other.
	declineNestedList = "holds another list"
	// These four run later, with the view data of the render that built them.
	declineSnippet  = "declares a snippet"
	declineHandler  = "holds a handler that is not cached"
	declineFallback = "holds slot fallback content that reads view data"
	declineArrow    = "passes an arrow function to an app function"
	// Its value changes with no input changing.
	declineClock    = "calls a clock function"
	declineSelector = "selects a component from a mutable module binding"
	// A mounted island keeps its first content, so a remount needs a fresh
	// seed, and a reused row does not build one.
	declineIsland = "holds an island whose content is not fixed"
	// A snippet only. Its body can show the variable of a range loop or a
	// `.map` loop around it, and no list holds that variable.
	declineLoopVariable = "is declared inside a loop that is not a list"
)

// rowInput is one value position of a row body: the expression, the guard it
// sits under (compiler.guard), and whether its value is handed on.
type rowInput struct {
	n      expr.Node
	guard  string
	handed bool
}

// decline marks the row as not described. The first reason stands.
func (s *loopSite) decline(why string) {
	if s.declined == "" {
		s.declined = why
	}
}

// decline marks the innermost row being emitted as not described.
func (c *compiler) decline(why string) {
	if len(c.loops) > 0 {
		c.loops[len(c.loops)-1].decline(why)
	}
}

// addInput lists one value. The same text is listed once, and a value that is
// both shown and handed on is listed as shown.
func (s *loopSite) addInput(js string, handed bool) {
	if slices.Contains(s.shown, js) {
		return
	}
	i := slices.Index(s.handed, js)
	if handed {
		if i < 0 {
			s.handed = append(s.handed, js)
		}
		return
	}
	if i >= 0 {
		s.handed = slices.Delete(s.handed, i, i+1)
	}
	s.shown = append(s.shown, js)
}

// inputsJS is the row's inputs function. It fills the array it is given, the
// len(s.handed) handed-on values first. A row that shows nothing that can
// change fills nothing.
func (s *loopSite) inputsJS() string {
	if len(s.handed)+len(s.shown) == 0 {
		return "() => {}"
	}
	var b strings.Builder
	b.WriteString("(" + s.scope + ", v) => (")
	for i, js := range slices.Concat(s.handed, s.shown) {
		if i > 0 {
			b.WriteString(", ")
		}
		b.WriteString("v[" + strconv.Itoa(i) + "] = " + js)
	}
	b.WriteString(")")
	return b.String()
}

// lister lists what a value position shows, for the innermost row being
// emitted. Its lowerer resolves and writes names exactly as the row's render
// code does, and touches no compiler state.
type lister struct {
	*lowerer
	loops []*loopSite
}

func (c *compiler) lister(scope scopeMap) *lister {
	return &lister{newLowerer(nil, targetRender, scope, nil), c.loops}
}

// list adds what one value position shows to the innermost row's inputs.
func (c *compiler) list(in rowInput, scope scopeMap) {
	if len(c.loops) > 0 {
		c.lister(scope).list(in.n, in.guard, in.handed)
	}
}

// liftable reports whether the row can evaluate n by itself and compare the
// result: n holds no call, no arrow function and no object or array literal,
// and every name in it is view data or a loop variable of this row or a row
// around it. reads reports that it reads at least one name.
func (ls *lister) liftable(n expr.Node) (ok, reads bool) {
	ok = true
	expr.Walk(n, func(n expr.Node) bool {
		switch n := n.(type) {
		case *expr.Call, *expr.Arrow, *expr.Array, *expr.Object:
			ok = false
		case *expr.Identifier:
			kind, _ := ls.resolve(n.Name)
			if kind == refData || kind == refBinding && owned(ls.loops, ls.scope, n.Name) {
				reads = true
			} else {
				ok = false
			}
		}
		return ok
	})
	return ok, ok && reads
}

// js writes a liftable n as the row's render code writes it, grouped when it
// binds looser than minPrec.
func (ls *lister) js(n expr.Node, minPrec int) string {
	w := &textWriter{}
	ls.w = w
	ls.write(n, minPrec)
	return w.String()
}

// guard is the prefix that lists a value under cond: `(cond) && ` where the
// value is reached when cond holds (op "&&"), `!(cond) && ` when it does not
// ("||"), and `(cond) == null && ` when it is missing ("??"). A cond the row
// cannot evaluate by itself guards nothing, so the value is listed unguarded.
func (ls *lister) guard(cond expr.Node, op string) string {
	if ok, _ := ls.liftable(cond); !ok {
		return ""
	}
	js := "(" + ls.js(cond, precArrow) + ")"
	switch op {
	case "||":
		return "!" + js + " && "
	case "??":
		return js + " == null && "
	}
	return js + " && "
}

// list lists n whole when it is liftable, and its liftable parts when it is
// not. handed is the kind of n itself; a part of it is always shown.
func (ls *lister) list(n expr.Node, guard string, handed bool) {
	row := ls.loops[len(ls.loops)-1]
	expr.Walk(n, func(m expr.Node) bool {
		if ok, reads := ls.liftable(m); ok {
			if reads {
				minPrec := precArrow
				if guard != "" {
					minPrec = precAnd
				}
				row.addInput(guard+ls.js(m, minPrec), handed && m == n)
			}
			return false
		}
		switch m := m.(type) {
		case *expr.Call:
			switch callee := m.Callee.(type) {
			case *expr.Identifier:
				// A library or app function, taken as pure, with two exceptions.
				if clockFunctions[callee.Name] {
					row.decline(declineClock)
				}
				if hasArrowArg(m.Args) {
					row.decline(declineArrow)
				}
			case *expr.Member:
				ls.list(callee.Object, guard, false)
			}
			for _, a := range m.Args {
				ls.list(a, guard, false)
			}
		case *expr.Arrow:
			// The row cannot see an arrow's parameters. What else its body reads
			// is listed.
			mark := len(ls.params)
			for _, p := range m.Params {
				ls.params = append(ls.params, paramBinding{name: p.Name})
			}
			ls.list(m.Body, guard, false)
			ls.params = ls.params[:mark]
		case *expr.Logical:
			// The left side guards the right.
			ls.list(m.Left, guard, false)
			ls.list(m.Right, guard+ls.guard(m.Left, m.Op), false)
		case *expr.Conditional:
			ls.list(m.Test, guard, false)
			ls.list(m.Consequent, guard+ls.guard(m.Test, "&&"), false)
			ls.list(m.Alternate, guard+ls.guard(m.Test, "||"), false)
		default:
			return true
		}
		return false
	})
}

// guardOf is lister.guard for the position being emitted. It is empty where
// nothing is listed.
func (c *compiler) guardOf(cond expr.Node, scope scopeMap, op string) string {
	if c.factSink() == nil {
		return ""
	}
	return c.lister(scope).guard(cond, op)
}

// condGuards returns the guards the two branches of a condition are listed
// under: the first is reached when cond holds, the second when it does not.
func (c *compiler) condGuards(cond expr.Node, scope scopeMap) []string {
	return []string{c.guard + c.guardOf(cond, scope, "&&"), c.guard + c.guardOf(cond, scope, "||")}
}

// caseGuards returns the guards a {#case} is listed under. A `when` value is
// read only while nothing before it has matched. An arm is reached when its
// clause is the first to match, and the last arm when none does.
func (c *compiler) caseGuards(n *parser.Case, scope scopeMap) (whens [][]string, arms []string) {
	none := c.guard
	for _, cl := range n.Clauses {
		before, guards := none, make([]string, len(cl.ValuesAST))
		var match expr.Node
		for k, v := range cl.ValuesAST {
			guards[k] = none
			var eq expr.Node = &expr.Binary{Op: "===", Left: n.ExprAST, Right: v}
			none += c.guardOf(eq, scope, "||")
			if match != nil {
				eq = &expr.Logical{Op: "||", Left: match, Right: eq}
			}
			match = eq
		}
		whens = append(whens, guards)
		arms = append(arms, before+c.guardOf(match, scope, "&&"))
	}
	return whens, append(arms, none)
}
