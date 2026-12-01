







        
import { PuzzleView } from '@magic-spells/puzzle';
import StampPanel from './StampPanel.compiled.js';
import Item from './Item.compiled.js';

// StoreTabs.pzl with the rows as a snippet: the wrapper is inside the
// component that stamps it.
export default class StampTabs extends PuzzleView {
  data() {
    const { store } = this.ctx;
    return { ui: store.findOne('ui', '1'), todos: store.findMany('todo') };
  }
}

import { ViewNode, SNIPPET_TAG } from '@magic-spells/puzzle';

const __P0 = ['todo'];

StampTabs.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode(StampPanel, {
      todos: __d.todos,
      tab: __d.ui?.tab,
    }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P0,
        o: this,
        p: 1,
        in: (s, v) => (v[0] = s.a.todo),
        fn: (s) => ([
            new ViewNode(Item, { todo: s.a.todo }, []),
          ]),
      }),
    ]),
  ]);
};
