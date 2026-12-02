











        
import { PuzzleView } from '@magic-spells/puzzle';
import Lister from './Lister.compiled.js';
import { record } from './log.js';

// KeylessRows with a second handler that reads view state. The compiler does
// not describe such a body, so it is stamped on a new state every time, and
// the first handler, which is cached on that state, reads the current row.
export default class DeclinedRows extends PuzzleView {
  events = { pick: record('pick') };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: (row) => row?.none };
const __P0 = ['item'];

DeclinedRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, __l(this, this, 0, __d.rows, (s) =>
    new ViewNode('div', { key: s.k }, [
      new ViewNode(Lister, { items: s.item?.cells }, [
        new ViewNode(SNIPPET_TAG, {
          fits: '',
          params: __P0,
          fn: (s1) => ([
              new ViewNode('i', { '@click': (s1.h0 ??= (event) => this.events.pick(s.item, s1.a.item)) }, [
                new ViewNode('text', { value: __s(s1.a.item?.text, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.text' : 0) }),
              ]),
              new ViewNode('u', { '@click': (event) => this.events.pick(s1.a.item, __d.suffix) }, [
                new ViewNode('text', { value: __s(__d.suffix, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'suffix' : 0) }),
              ]),
            ]),
        }),
      ]),
    ])
  , __L0));
};
