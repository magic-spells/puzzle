



















        
import { PuzzleView } from '@magic-spells/puzzle';
import { record } from './log.js';

// Rows inside rows: inner cells read the outer row's variable and view state,
// and a record row loops over one of its own array fields.
export default class NestedRows extends PuzzleView {
  data() {
    return { recs: this.ctx.store.findMany('item').toSorted((a, b) => a.rank - b.rank) };
  }

  events = { pick: record('pick') };
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, roots: 1, fields: ['cells', 'id', 'label'] };
const __L1 = { key: ViewNode.keyOf, roots: 1, fields: ['text'], volatile: true };
const __L2 = { key: ViewNode.keyOf, roots: 1, fields: ['tags'] };
const __L3 = { key: (tag) => tag, roots: 1 };

NestedRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('table', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('tr', { key: s.k }, [
        new ViewNode('th', {}, [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
        ]),
        ...__l(this, s, 1, s.item?.cells, (s1) =>
          new ViewNode('td', {
            key: s1.k,
            class: s1.item?.text === __d.highlight ? 'hl' : null,
            '@click': (s1.h0 ??= (event) => this.events.pick(s.item?.id, s1.item?.id)),
          }, [
            new ViewNode('text', { value: __s(s1.item?.text, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'cell.text' : 0) + ':' + __s(s.item?.id, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.id' : 0) }),
          ])
        , __L1),
      ])
    , __L0)),
    new ViewNode('ul', {}, __l(this, this, 2, __d.recs, (s) =>
      new ViewNode('li', { key: s.k }, __l(this, s, 3, s.item?.tags, (s1) =>
        new ViewNode('i', { key: s1.k }, [
          new ViewNode('text', { value: __s(s1.item, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'tag' : 0) + __s(__d.highlight, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'highlight' : 0) }),
        ])
      , __L3))
    , __L2)),
  ]);
};
NestedRows.__roots = ['highlight'];
