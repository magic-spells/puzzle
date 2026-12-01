







        
import { PuzzleView } from '@magic-spells/puzzle';

// The wrapper row of plan 9.3: each row of this list stamps the caller's `row`
// snippet with the row's item as its argument.
export default class RowList extends PuzzleView {
	data({ props }) {
		return { items: props.items };
	}
}

import { ViewNode, SLOT_TAG, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

RowList.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('ul', { class: 'row-list' }, __l(this, this, 0, __d.items, (s) =>
    new ViewNode('li', { key: s.k }, [
      new ViewNode(SLOT_TAG, { name: 'row', args: { item: s.item }, st: (s.c[0] ??= {}) }),
    ])
  , __L0, (s, v) => (v[0] = s.item)));
};
