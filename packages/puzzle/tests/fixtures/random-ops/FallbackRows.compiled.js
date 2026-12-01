







        
import { PuzzleView } from '@magic-spells/puzzle';

// Mounted with nothing filling the marker, so every row shows its fallback,
// which reads view state. The marker's argument is a primitive, so nothing
// else in the row forces a rebuild.
export default class FallbackRows extends PuzzleView {}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, roots: 1, fields: ['label'] };

FallbackRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
    new ViewNode('li', { key: s.k }, [
      new ViewNode(SLOT_TAG, { name: 'row', args: { label: s.item?.label }, fallback: () => [
        new ViewNode('span', {}, [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) + '/' + __s(__d.suffix, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'suffix' : 0) }),
        ]),
      ] }),
    ])
  , __L0));
};
FallbackRows.__roots = ['suffix'];
