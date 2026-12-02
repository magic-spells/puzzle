







        
import { PuzzleView } from '@magic-spells/puzzle';
import NoteList from './NoteList.compiled.js';
import Cell from './Cell.compiled.js';

// A snippet that holds a row component and an input the page does not
// control, stamped by a marker that stands after a list with no keys.
export default class NoteCells extends PuzzleView {
  created() {
    this.setState({ notes: ['one'], row: { id: 'r0', label: 'row 0', note: 'note 0' } });
  }
}

import { ViewNode, SNIPPET_TAG } from '@magic-spells/puzzle';

const __P0 = ['row'];

NoteCells.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode(NoteList, {
      notes: __d.notes,
      row: __d.row,
    }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P0,
        o: this,
        p: 1,
        in: (s, v) => (v[0] = s.a.row),
        fn: (s) => ([
            new ViewNode(Cell, { row: s.a.row }, []),
            new ViewNode('input', { class: 'draft' }, []),
          ]),
      }),
    ]),
  ]);
};
