











        
import { PuzzleView } from '@magic-spells/puzzle';

// Rows by columns: the shape of a data table. Plain rows in view state.
export default class GridRows extends PuzzleView {
  created() {
    this.setState({ rows: [], columns: ['a', 'b', 'c'] });
  }
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };
const __L1 = { key: (col) => col };

GridRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('table', {}, __l(this, this, 0, __d.rows, (s) =>
    new ViewNode('tr', { key: s.k }, __l(this, s, 1, __d.columns, (s1) =>
      new ViewNode('td', { key: s1.k }, [
        new ViewNode('text', { value: __s(s.item?.[s1.item], typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row[col]' : 0) }),
      ])
    , __L1, (s1, v) => (v[0] = s.item?.[s1.item])))
  , __L0));
};
