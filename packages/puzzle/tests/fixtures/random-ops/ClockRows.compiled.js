







        
import { PuzzleView } from '@magic-spells/puzzle';

// A clock function in a row: its value can change with no input changing.
export default class ClockRows extends PuzzleView {}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, fields: ['at', 'label'], volatile: true };

ClockRows.prototype.render = function () {
  const __d = this.getData();
  const __f = this.ctx.formatters;

  return new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
    new ViewNode('li', { key: s.k }, [
      new ViewNode('span', {}, [
        new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
      ]),
      new ViewNode('text', { value: ' ' }),
      new ViewNode('time', {}, [
        new ViewNode('text', { value: __s(__f.get("timeago")(s.item?.at), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'timeago(row.at)' : 0) }),
      ]),
    ])
  , __L0));
};
