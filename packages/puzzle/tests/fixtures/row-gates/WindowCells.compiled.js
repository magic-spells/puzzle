








        
import { PuzzleView } from '@magic-spells/puzzle';
import VirtualList from './VirtualList.compiled.js';
import Cell from './Cell.compiled.js';

// StampCells over the registry's virtual-list piece, which shows 28 rows at
// these sizes. The row component is also handed the row's index.
export default class WindowCells extends PuzzleView {
  created() {
    this.setState({ selected: null, title: 'Rows' });
  }

  events = { pick: (id) => this.setState({ selected: id }) };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['item', 'index'];

WindowCells.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('h1', {}, [
      new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
    ]),
    new ViewNode(VirtualList, {
      items: __d.rows,
      rowHeight: 40,
      height: 680,
      itemKey: 'id',
      label: 'Rows',
    }, [
      new ViewNode(SNIPPET_TAG, {
        fits: 'row',
        params: __P0,
        o: this,
        p: 2,
        in: (s, v) => (v[0] = s.a.item, v[1] = s.a.index, v[2] = s.a.item?.label, v[3] = s.a.item?.id === __d.selected ? 'on' : null),
        fn: (s) => ([
            new ViewNode(Cell, {
              row: s.a.item,
              at: s.a.index,
              pick: (s.h0 ??= (event) => this.events.pick(s.a.item?.id)),
            }, [
              new ViewNode('b', { class: s.a.item?.id === __d.selected ? 'on' : null }, [
                new ViewNode('text', { value: __s(s.a.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
              ]),
            ]),
          ]),
      }),
    ]),
  ]);
};
