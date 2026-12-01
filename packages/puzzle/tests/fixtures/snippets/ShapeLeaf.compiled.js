



        
import { PuzzleView } from '@magic-spells/puzzle';

export default class ShapeLeaf extends PuzzleView {}

import { ViewNode, SLOT_TAG } from '@magic-spells/puzzle';

ShapeLeaf.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('p', { class: 'shape-leaf' }, [
    new ViewNode(SLOT_TAG, { name: 'mark', args: { at: 'leaf' }, st: (this.__c[0] ??= {}) }),
  ]);
};
