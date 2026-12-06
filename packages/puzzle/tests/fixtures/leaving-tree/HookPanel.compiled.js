



        
import { PuzzleView } from '@magic-spells/puzzle';
import { made } from './log.js';

// A wrapper with a hide hook and no animation: its removal still waits a tick.
export default class HookPanel extends PuzzleView {
  created() {
    made.push(this);
  }

  viewDidHide() {}
}

import { ViewNode, SLOT_TAG } from '@magic-spells/puzzle';

HookPanel.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('section', { class: 'panel' }, [
    new ViewNode(SLOT_TAG),
  ]);
};
