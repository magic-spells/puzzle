








        
import { PuzzleView } from '@magic-spells/puzzle';

// A list of strings has no keys, so the marker after it stands at another
// index when the list changes length.
export default class NoteList extends PuzzleView {
  data({ props }) {
    return { notes: props.notes, row: props.row };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };

NoteList.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    ...__l(this, this, 0, __d.notes, (s) =>
      new ViewNode('p', { key: s.k }, [
        new ViewNode('text', { value: __s(s.item, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'note' : 0) }),
      ])
    , __L0, (s, v) => (v[0] = s.item)),
    new ViewNode(SLOT_TAG, { args: { row: __d.row }, st: (this.__c[0] ??= {}) }),
  ]);
};
