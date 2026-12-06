



        
import { PuzzleView } from '@magic-spells/puzzle';

export default class Pane extends PuzzleView {
  data({ props }) {
    return { id: props.id };
  }
}

import { ViewNode, SLOT_TAG } from '@magic-spells/puzzle';

Pane.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'pane' }, [
    new ViewNode(SLOT_TAG, { args: { id: __d.id }, st: (this.__c[0] ??= {}) }),
  ]);
};
