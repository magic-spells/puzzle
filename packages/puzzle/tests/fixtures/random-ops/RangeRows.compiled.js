












        
import { PuzzleView } from '@magic-spells/puzzle';
import Ranger from './Ranger.compiled.js';
import { record } from './log.js';

// A range loop inside a row (rating stars), and a snippet stamped by a child
// whose slot marker sits inside a range loop.
export default class RangeRows extends PuzzleView {
  events = { pick: record('pick') };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };
const __P0 = ['n'];

RangeRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', {
        key: s.k,
        '@click': (s.h0 ??= (event) => this.events.pick(s.item)),
      }, [1, 2, 3].map((n) =>
        new ViewNode('i', {
          key: n,
          class: n <= s.item?.rating ? 'on' : null,
        }, [
          new ViewNode('text', { value: __s(n, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'n' : 0) + __s(__d.mark, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'mark' : 0) }),
        ])
      ))
    , __L0, (s, v) => (v[0] = __d.mark, v[1] = s.item?.rating))),
    new ViewNode(Ranger, { count: __d.count }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = __d.mark),
        fn: (s) => ([
            new ViewNode('b', { '@click': (s.h0 ??= (event) => this.events.pick(s.a.n)) }, [
              new ViewNode('text', { value: __s(__d.mark, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'mark' : 0) }),
            ]),
          ]),
      }),
    ]),
  ]);
};
