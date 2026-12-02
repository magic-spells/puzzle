











        
import { PuzzleView } from '@magic-spells/puzzle';

// A list of slot markers under an {#if}: while it is closed no marker is
// stamped, and the rows keep their state.
export default class Shelf extends PuzzleView {
  data({ props }) {
    return { items: props.items, open: props.open };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

Shelf.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    __d.open
      ? new ViewNode('ul', {}, __l(this, this, 0, __d.items, (s) =>
          new ViewNode('li', { key: s.k }, [
            new ViewNode(SLOT_TAG, { args: { item: s.item }, st: (s.c[0] ??= {}), fallback: () => [
              new ViewNode('text', { value: __s(s.item?.id, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.id' : 0) }),
            ] }),
          ])
        , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.id)))
      : new ViewNode('#'),
  ]);
};
