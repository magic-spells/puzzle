







        
import { PuzzleView } from '@magic-spells/puzzle';
import Checker from './Checker.compiled.js';
import { record } from './log.js';

// A row that holds both a slot marker and a bound control, over plain items.
export default class CheckRows extends PuzzleView {
  events = { pick: record('pick') };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

CheckRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode(Checker, { items: __d.rows }, [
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
