



        
import { PuzzleView } from '@magic-spells/puzzle';

// A row component. It shows two fields of the item it is handed, and whatever
// the row passes as content.
export default class Cell extends PuzzleView {
  data({ props }) {
    return { row: props.row, on: props.on };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s } from '@magic-spells/puzzle';

Cell.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('li', { class: __d.on ? 'on' : null }, [
    new ViewNode('text', { value: __s(__d.row?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) + '/' + __s(__d.row?.note, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.note' : 0) }),
    new ViewNode(SLOT_TAG),
  ]);
};
