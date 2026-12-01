







        
import { PuzzleView } from '@magic-spells/puzzle';

// A list that leaves the content of each row to its caller: one slot marker
// per row, handed the item.
export default class CellList extends PuzzleView {
  data({ props }) {
    return { items: props.items };
  }
}

import { ViewNode, SLOT_TAG, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

CellList.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, __l(this, this, 0, __d.items, (s) =>
    new ViewNode('ul', { key: s.k }, [
      new ViewNode(SLOT_TAG, { name: 'row', args: { item: s.item }, st: (s.c[0] ??= {}) }),
    ])
  , __L0, (s, v) => (v[0] = s.item)));
};
