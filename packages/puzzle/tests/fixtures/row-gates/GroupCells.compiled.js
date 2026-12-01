












        
import { PuzzleView } from '@magic-spells/puzzle';
import CellList from './CellList.compiled.js';
import Cell from './Cell.compiled.js';

// StampCells with the snippet declared in a row: each group has a list of its
// own, and the row's content and handler read the group.
export default class GroupCells extends PuzzleView {
  created() {
    this.setState({ title: 'Groups' });
  }

  events = { pick: () => {} };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };
const __P0 = ['item'];

GroupCells.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('h1', {}, [
      new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
    ]),
    ...__l(this, this, 0, __d.groups, (s) =>
      new ViewNode('section', { key: s.k }, [
        new ViewNode(CellList, { items: s.item?.rows }, [
          new ViewNode(SNIPPET_TAG, {
            fits: 'row',
            params: __P0,
            o: s,
            p: 1,
            in: (s1, v) => (v[0] = s1.a.item, v[1] = s.item?.name, v[2] = s1.a.item?.label),
            fn: (s1) => ([
                new ViewNode(Cell, {
                  row: s1.a.item,
                  pick: (s1.h0 ??= (event) => this.events.pick(s.item?.id, s1.a.item?.id)),
                }, [
                  new ViewNode('b', {}, [
                    new ViewNode('text', { value: __s(s.item?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'group.name' : 0) + ': ' + __s(s1.a.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
                  ]),
                ]),
              ]),
          }),
        ]),
      ])
    , __L0),
  ]);
};
