



        
import { PuzzleView } from '@magic-spells/puzzle';

export default class RelayLeaf extends PuzzleView {}

import { ViewNode, SLOT_TAG } from '@magic-spells/puzzle';

RelayLeaf.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'leaf' }, [
    new ViewNode(SLOT_TAG, { name: 'cell', args: { value: 'x' }, st: (this.__c[0] ??= {}) }),
  ]);
};
