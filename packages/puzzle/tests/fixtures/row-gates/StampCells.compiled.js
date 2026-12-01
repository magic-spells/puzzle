








        
import { PuzzleView } from '@magic-spells/puzzle';
import CellList from './CellList.compiled.js';
import Cell from './Cell.compiled.js';

// Each row is a snippet that a child list stamps: a row component handed the
// item and a handler, with the selection in its content. The selection is this
// view's state.
export default class StampCells extends PuzzleView {
  created() {
    this.setState({ selected: null, title: 'Rows' });
  }

  events = { pick: (id) => this.setState({ selected: id }) };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['item'];

StampCells.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('h1', {}, [
      new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
    ]),
    new ViewNode(CellList, { items: __d.rows }, [
      new ViewNode(SNIPPET_TAG, {
        fits: 'row',
        params: __P0,
        o: this,
        p: 1,
        in: (s, v) => (v[0] = s.a.item, v[1] = s.a.item?.label, v[2] = s.a.item?.id === __d.selected ? 'on' : null),
        fn: (s) => ([
            new ViewNode(Cell, {
              row: s.a.item,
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
