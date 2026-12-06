











        
import { PuzzleView } from '@magic-spells/puzzle';
import { record } from './log.js';

// The benchmark shape: plain objects in view state, a selection compared in
// the row, the loop counter, and handlers that read only loop variables.
export default class PlainRows extends PuzzleView {
  events = { pick: record('pick'), remove: record('remove') };
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };

PlainRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('table', {}, __l(this, this, 0, __d.rows, (s) =>
    new ViewNode('tr', {
      key: s.k,
      class: s.item?.id === __d.selected ? 'danger' : null,
      '@click': (s.h0 ??= (event) => this.events.pick(s.item)),
    }, [
      new ViewNode('td', {}, [
        new ViewNode('text', { value: __s(s.i, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'i' : 0) }),
      ]),
      new ViewNode('td', {}, [
        new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
      ]),
      (s.c[0] ??= new ViewNode('td', {}, [
        new ViewNode('button', { '@click': (s.h1 ??= (event) => this.events.remove(s.item, s.i)) }, [
          new ViewNode('text', { value: 'x' }),
        ]),
      ])),
    ])
  , __L0, (s, v) => (v[0] = s.item?.id === __d.selected ? 'danger' : null, v[1] = s.i, v[2] = s.item?.label)));
};
