














        
import { PuzzleView } from '@magic-spells/puzzle';
import Lister from './Lister.compiled.js';
import Ranger from './Ranger.compiled.js';
import { record } from './log.js';

// Snippets: one stamped per row by a child list, whose argument the test
// edits in place, and one declared inside a row of this view, closing over
// the outer row and view state. The child in the row takes only a primitive,
// so nothing but the snippet makes that row rebuild.
export default class SnippetRows extends PuzzleView {
  events = { pick: record('pick') };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, roots: 1, fields: ['label', 'n'] };

SnippetRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode(Lister, { items: __d.rows }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: ['item'],
        fn: ({ item }) => ([
            new ViewNode('button', { '@click': (event) => this.events.pick(item, __d.suffix) }, [
              new ViewNode('text', { value: __s(item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) + ':' + __s(__d.suffix, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'suffix' : 0) }),
            ]),
          ]),
      }),
    ]),
    ...__l(this, this, 0, __d.rows, (s) =>
      new ViewNode('div', { key: s.k }, [
        new ViewNode(Ranger, { count: s.item?.n }, [
          new ViewNode(SNIPPET_TAG, {
            fits: '',
            params: ['n'],
            fn: ({ n }) => ([
                new ViewNode('i', { '@click': (event) => this.events.pick(s.item, n) }, [
                  new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) + '/' + __s(n, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'n' : 0) + '/' + __s(__d.suffix, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'suffix' : 0) }),
                ]),
              ]),
          }),
        ]),
      ])
    , __L0),
  ]);
};
SnippetRows.__roots = ['suffix'];
