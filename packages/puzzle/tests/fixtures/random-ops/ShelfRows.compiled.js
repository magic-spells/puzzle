







        
import { PuzzleView } from '@magic-spells/puzzle';
import Shelf from './Shelf.compiled.js';
import RowItem from './RowItem.compiled.js';
import { record } from './log.js';

// A snippet body that hands a plain object and a handler to a child, stamped
// by markers that sit out the renders while the shelf is closed.
export default class ShelfRows extends PuzzleView {
  events = { pick: record('pick') };
}

import { ViewNode, SNIPPET_TAG } from '@magic-spells/puzzle';

const __P0 = ['item'];

ShelfRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode(Shelf, {
      items: __d.rows,
      open: __d.open,
    }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P0,
        o: this,
        p: 1,
        in: (s, v) => (v[0] = s.a.item?.meta),
        fn: (s) => ([
            new ViewNode(RowItem, {
              item: s.a.item?.meta,
              pick: (s.h0 ??= (event) => this.events.pick(s.a.item)),
            }, []),
          ]),
      }),
    ]),
  ]);
};
