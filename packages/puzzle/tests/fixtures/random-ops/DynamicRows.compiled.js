



















        
import { PuzzleView } from '@magic-spells/puzzle';
import KindA from './KindA.compiled.js';
import KindB from './KindB.compiled.js';
import { record } from './log.js';

const kinds = { a: KindA, b: KindB };
let current = KindA;
export const swapCurrent = () => {
  current = current === KindA ? KindB : KindA;
};

// <Component is> picked by a row field from a constant map, and, in lists of
// their own, by a mutable module binding the test reassigns before a refresh().
export default class DynamicRows extends PuzzleView {
  data() {
    return { recs: this.ctx.store.findMany('item').toSorted((a, b) => a.rank - b.rank) };
  }

  events = { pick: record('pick') };
}

import { ViewNode, listRows as __l, dynamicComponent as __dc } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };
const __L1 = { key: ViewNode.keyOf };
const __L2 = { key: ViewNode.keyOf };

DynamicRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        __dc(kinds?.[s.item?.kind], {
          item: s.item,
          pick: (s.h0 ??= (event) => this.events.pick(s.item)),
        }, []),
      ])
    , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.kind))),
    new ViewNode('ol', {}, __l(this, this, 1, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        __dc(current, {
          item: s.item,
          pick: (s.h0 ??= (event) => this.events.pick(s.item)),
        }, []),
      ])
    , __L1)),
    new ViewNode('menu', {}, __l(this, this, 2, __d.recs, (s) =>
      new ViewNode('li', { key: s.k }, [
        __dc(current, {
          item: s.item,
          pick: (s.h0 ??= (event) => this.events.pick(s.item)),
        }, []),
      ])
    , __L2)),
  ]);
};
