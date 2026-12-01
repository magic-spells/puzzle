



















        
import { PuzzleView } from '@magic-spells/puzzle';

// Calls in a row: an app function, a method, a built-in, and t() with an
// object literal around a row field. The array field has a list of its own:
// an array always counts as changed, so beside the calls it would hide them.
export default class CallRows extends PuzzleView {}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };
const __L1 = { key: ViewNode.keyOf };

CallRows.prototype.render = function () {
  const __d = this.getData();
  const __f = this.ctx.formatters;

  return new ViewNode('div', {}, [
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('span', {}, [
          new ViewNode('text', { value: __s(__f.get("money")(s.item?.price), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'money(row.price)' : 0) }),
        ]),
        new ViewNode('span', {}, [
          new ViewNode('text', { value: __s(s.item?.name?.toUpperCase(), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.name.toUpperCase()' : 0) }),
        ]),
        new ViewNode('span', {}, [
          new ViewNode('text', { value: __s(__f.get("round")(s.item?.score, 1), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'round(row.score, 1)' : 0) }),
        ]),
        new ViewNode('span', {}, [
          new ViewNode('text', { value: __s(__f.get("t")('items', { count: s.item?.count }), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 't(\'items\', { count: row.count })' : 0) }),
        ]),
      ])
    , __L0, (s, v) => (v[0] = s.item?.price, v[1] = s.item?.name, v[2] = s.item?.score, v[3] = s.item?.count))),
    new ViewNode('ol', {}, __l(this, this, 1, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('text', { value: __s(s.item?.tags?.join(', '), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.tags.join(\', \')' : 0) }),
      ])
    , __L1, (s, v) => (v[0] = s.item?.tags))),
  ]);
};
