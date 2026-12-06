



















        
import { PuzzleView } from '@magic-spells/puzzle';
import RowItem from './RowItem.compiled.js';
import { record } from './log.js';

// Record lists under a toggling {#if}: one row with a bound checkbox and a
// component, and one component row. A list that missed renders comes back.
export default class ToggleRows extends PuzzleView {
  data() {
    return { recs: this.ctx.store.findMany('item').toSorted((a, b) => a.rank - b.rank) };
  }

  events = { pick: record('pick') };
}

import { ViewNode, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, ctrl: true, p: 1 };
const __L1 = { key: ViewNode.keyOf, p: 1 };

ToggleRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, (__d.show
    ? [
        new ViewNode('ul', {}, __l(this, this, 0, __d.recs, (s) =>
          new ViewNode('li', {
            key: s.k,
            class: s.item?.id === __d.selected ? 'on' : null,
            '@click': (s.h0 ??= (event) => this.events.pick(s.item, s.i)),
          }, [
            new ViewNode('input', {
              type: 'checkbox',
              checked: s.item?.done,
              '@change:bind': this.__bind(s.item ?? 0, 'done', 'c'),
            }, []),
            new ViewNode(RowItem, {
              item: s.item,
              pick: (s.h1 ??= (event) => this.events.pick(s.item)),
            }, []),
          ])
        , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.id === __d.selected ? 'on' : null, v[2] = s.item?.done))),
        new ViewNode('ol', {}, __l(this, this, 1, __d.recs, (s) =>
          new ViewNode(RowItem, {
            key: s.k,
            item: s.item,
            pick: (s.h0 ??= (event) => this.events.pick(s.item)),
          }, [])
        , __L1, (s, v) => (v[0] = s.item))),
      ]
    : [
        new ViewNode('#'),
        new ViewNode('#'),
      ]));
};
