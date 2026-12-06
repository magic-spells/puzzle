



        
import { PuzzleView } from '@magic-spells/puzzle';

export default class RowCard extends PuzzleView {
  data({ props }) {
    return { item: props.item };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s } from '@magic-spells/puzzle';

RowCard.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('article', {}, [
    new ViewNode('h3', {}, [
      new ViewNode('text', { value: __s(__d.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
    ]),
    new ViewNode(SLOT_TAG),
  ]);
};
