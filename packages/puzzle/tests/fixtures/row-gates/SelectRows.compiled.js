










        
import { PuzzleView } from '@magic-spells/puzzle';

// Rows that show the selection, which the view holds in its own state
// (tests/list-gates.test.js). The rows are the plain objects in `plain`, or
// the store's records while there are none.
export default class SelectRows extends PuzzleView {
  created() {
    this.setState({ selected: null, title: 'Rows' });
  }

  data() {
    return { rows: this.getState().plain ?? this.ctx.store.findMany('row') };
  }

  events = { select: (id) => this.setState({ selected: id }) };
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };

SelectRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('h1', {}, [
      new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
    ]),
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', {
        key: s.k,
        class: s.item?.id === __d.selected ? 'on' : null,
        '@click': (s.h0 ??= (event) => this.events.select(s.item?.id)),
      }, [
        new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
      ])
    , __L0, (s, v) => (v[0] = s.item?.label, v[1] = s.item?.id === __d.selected ? 'on' : null))),
  ]);
};
