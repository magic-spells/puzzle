



        
import { PuzzleView } from '@magic-spells/puzzle';
import { made } from './log.js';

// A wrapper with an out animation: its removal waits for the animation.
export default class Panel extends PuzzleView {
  animations = { out: { from: { opacity: 1 }, to: { opacity: 0 }, duration: 150 } };

  created() {
    made.push(this);
  }
}

import { ViewNode, SLOT_TAG } from '@magic-spells/puzzle';

Panel.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('section', { class: 'panel' }, [
    new ViewNode(SLOT_TAG),
  ]);
};
