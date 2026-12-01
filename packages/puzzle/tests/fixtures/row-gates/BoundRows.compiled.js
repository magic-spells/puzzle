







        
import { PuzzleView } from '@magic-spells/puzzle';

// Plain rows with a two-way bound input. The bind writes to the row's item.
export default class BoundRows extends PuzzleView {
  created() {
    this.setState({ rows: [] });
  }
}

import { ViewNode, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, ctrl: true, p: 1 };

BoundRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
    new ViewNode('li', { key: s.k }, [
      new ViewNode('input', {
        value: s.item?.label,
        '@input:bind': this.__bind(s.item ?? 0, 'label', 'v'),
      }, []),
    ])
  , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.label)));
};
