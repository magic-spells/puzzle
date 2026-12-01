











        
import { PuzzleView } from '@magic-spells/puzzle';
import Lister from './Lister.compiled.js';
import { record } from './log.js';

// A snippet declared in a row that has no key, so the row gets a new state on
// every pass while the child below it stays by position. The body's handler
// reads the row.
export default class KeylessRows extends PuzzleView {
  events = { pick: record('pick') };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: (row) => row?.none };
const __P0 = ['item'];

KeylessRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, __l(this, this, 0, __d.rows, (s) =>
    new ViewNode('div', { key: s.k }, [
      new ViewNode(Lister, { items: s.item?.cells }, [
        new ViewNode(SNIPPET_TAG, {
          fits: '',
          params: __P0,
          o: s,
          in: (s1, v) => (v[0] = s1.a.item?.text),
          fn: (s1) => ([
              new ViewNode('i', { '@click': (s1.h0 ??= (event) => this.events.pick(s.item, s1.a.item)) }, [
                new ViewNode('text', { value: __s(s1.a.item?.text, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.text' : 0) }),
              ]),
            ]),
        }),
      ]),
    ])
  , __L0));
};
