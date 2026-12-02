



        
import { PuzzleView } from '@magic-spells/puzzle';
import { hold } from './log.js';

// A row component with slot content. It reads the record its host keys the
// wrapper by, so the write that swaps the wrapper renders it again. While the
// test holds `hold.until`, its data() is pending.
export default class Card extends PuzzleView {
  data() {
    const { tab } = this.ctx.store.findOne('ui', '1');
    return hold.until ? hold.until.then(() => ({ tab })) : { tab };
  }
}

import { ViewNode, SLOT_TAG } from '@magic-spells/puzzle';

Card.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('li', {
    class: 'card',
    'data-tab': __d.tab,
  }, [
    new ViewNode(SLOT_TAG),
  ]);
};
