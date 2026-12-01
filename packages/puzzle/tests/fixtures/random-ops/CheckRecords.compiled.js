







        
import { PuzzleView } from '@magic-spells/puzzle';
import Checker from './Checker.compiled.js';
import { record } from './log.js';

// CheckRows over store records: a cached row with a slot marker and a bound
// control.
export default class CheckRecords extends PuzzleView {
  data() {
    return { recs: this.ctx.store.findMany('item').toSorted((a, b) => a.rank - b.rank) };
  }

  events = { pick: record('pick') };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['item'];

CheckRecords.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode(Checker, { items: __d.recs }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = s.a.item?.label),
        fn: (s) => ([
            new ViewNode('b', { '@click': (s.h0 ??= (event) => this.events.pick(s.a.item)) }, [
              new ViewNode('text', { value: __s(s.a.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
            ]),
          ]),
      }),
    ]),
  ]);
};
