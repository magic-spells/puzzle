







        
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

CheckRecords.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode(Checker, { items: __d.recs }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: ['item'],
        fn: ({ item }) => ([
            new ViewNode('b', { '@click': (event) => this.events.pick(item) }, [
              new ViewNode('text', { value: __s(item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
            ]),
          ]),
      }),
    ]),
  ]);
};
