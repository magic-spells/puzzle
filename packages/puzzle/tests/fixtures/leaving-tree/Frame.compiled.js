



        
import { PuzzleView } from '@magic-spells/puzzle';
import Panel from './Panel.compiled.js';
import { made } from './log.js';

// A wrapper whose root is another wrapper, each with its own out animation.
export default class Frame extends PuzzleView {
  animations = { out: { from: { opacity: 1 }, to: { opacity: 0 }, duration: 150 } };

  created() {
    made.push(this);
  }
}

import { ViewNode, SLOT_TAG } from '@magic-spells/puzzle';

Frame.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode(Panel, {}, [
    new ViewNode(SLOT_TAG),
  ]);
};
