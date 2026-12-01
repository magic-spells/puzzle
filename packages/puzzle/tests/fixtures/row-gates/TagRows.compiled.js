










        
import { PuzzleView } from '@magic-spells/puzzle';

// Plain rows whose handler reads view data (`mode`). Such a handler is not
// cached on the row, so the compiler does not describe the row.
export default class TagRows extends PuzzleView {
  created() {
    this.seen = [];
    this.setState({ rows: [], mode: 'a', title: 'Rows' });
  }

  events = { tag: (id, mode) => this.seen.push([id, mode]) };
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };

TagRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('h1', {}, [
      new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
    ]),
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('button', { '@click': (event) => this.events.tag(s.item?.id, __d.mode) }, [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
        ]),
      ])
    , __L0)),
  ]);
};
