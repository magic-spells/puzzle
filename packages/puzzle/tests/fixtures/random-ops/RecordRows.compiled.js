


















        
import { PuzzleView } from '@magic-spells/puzzle';
import { record } from './log.js';

// Store records. The first list hands each record to a checkbox bound through
// update(), so its rows are compared on the record's render revision too. The
// second reads a getter that throws unless its {#if} guards it (dueLabel is
// due.toUpperCase()), so the row lists the getter under that guard.
export default class RecordRows extends PuzzleView {
  data() {
    return { rows: this.ctx.store.findMany('item').toSorted((a, b) => a.rank - b.rank) };
  }

  events = { pick: record('pick') };
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, ctrl: true, p: 1 };
const __L1 = { key: ViewNode.keyOf };

RecordRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', {
        key: s.k,
        class: s.item?.id === __d.selected ? 'on' : 'off',
        '@click': (s.h0 ??= (event) => this.events.pick(s.item, s.i)),
      }, [
        new ViewNode('input', {
          type: 'checkbox',
          checked: s.item?.done,
          '@change:bind': this.__bind(s.item ?? 0, 'done', 'c'),
        }, []),
        new ViewNode('span', {}, [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
        ]),
        new ViewNode('b', {}, [
          new ViewNode('text', { value: __s(s.item?.rank, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.rank' : 0) }),
        ]),
      ])
    , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.id === __d.selected ? 'on' : 'off', v[2] = s.item?.done, v[3] = s.item?.label, v[4] = s.item?.rank))),
    new ViewNode('ol', {}, __l(this, this, 1, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        s.item?.due
          ? new ViewNode('em', {}, [
              new ViewNode('text', { value: __s(s.item?.dueLabel, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.dueLabel' : 0) }),
            ])
          : new ViewNode('#'),
      ])
    , __L1, (s, v) => (v[0] = s.item?.due, v[1] = (s.item?.due) && s.item?.dueLabel))),
  ]);
};
