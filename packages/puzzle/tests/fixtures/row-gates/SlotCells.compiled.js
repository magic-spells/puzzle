










        
import { PuzzleView } from '@magic-spells/puzzle';
import Cell from './Cell.compiled.js';

// Each row hands its item to a row component and shows the selection in the
// content it passes. Plain objects in `plain`, or the store's records.
export default class SlotCells extends PuzzleView {
  created() {
    this.setState({ selected: null, title: 'Rows' });
  }

  data() {
    return { rows: this.getState().plain ?? this.ctx.store.findMany('row') };
  }
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

SlotCells.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('h1', {}, [
      new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
    ]),
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode(Cell, {
        key: s.k,
        row: s.item,
      }, [
        new ViewNode('b', { class: s.item?.id === __d.selected ? 'on' : null }, [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
        ]),
      ])
    , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.label, v[2] = s.item?.id === __d.selected ? 'on' : null))),
  ]);
};
