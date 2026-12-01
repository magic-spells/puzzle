



        
import { PuzzleView } from '@magic-spells/puzzle';

// A row component that holds slot content of its own, and never leaves.
export default class Wrap extends PuzzleView {}

import { ViewNode, SLOT_TAG } from '@magic-spells/puzzle';

Wrap.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('li', { class: 'wrap' }, [
    new ViewNode(SLOT_TAG),
  ]);
};
