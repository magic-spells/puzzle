











        
import { PuzzleView } from '@magic-spells/puzzle';
import LazyRows from './LazyRows.compiled.js';

export default class LazyHost extends PuzzleView {
  data() {
    return { items: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Grace' }] };
  }
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['item', 'index'];
const __P1 = ['item'];

LazyHost.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('puzzle-view', { class: 'lazy-host' }, [
    new ViewNode(LazyRows, { items: __d.items }, [
      new ViewNode(SNIPPET_TAG, {
        fits: 'row',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = s.a.index, v[1] = s.a.item?.name),
        fn: (s) => ([
            new ViewNode('span', { class: 'lazy-row' }, [
              new ViewNode('text', { value: __s(s.a.index, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'index' : 0) + ':' + __s(s.a.item?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.name' : 0) }),
            ]),
          ]),
      }),
      new ViewNode(SNIPPET_TAG, {
        fits: 'note',
        params: __P1,
        o: this,
        in: (s, v) => (v[0] = s.a.item?.name),
        fn: (s) => ([
            new ViewNode('b', { class: 'lazy-note-filled' }, [
              new ViewNode('text', { value: __s(s.a.item?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.name' : 0) }),
            ]),
          ]),
      }),
    ]),
  ]);
};
