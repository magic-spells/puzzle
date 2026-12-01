







        
import { PuzzleView } from '@magic-spells/puzzle';

// Lister with an out animation: its removal waits for the animation.
export default class Fader extends PuzzleView {
  animations = { out: { from: { opacity: 1 }, to: { opacity: 0 }, duration: 150 } };

  data({ props }) {
    return { items: props.items };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

Fader.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('ul', {}, __l(this, this, 0, __d.items, (s) =>
    new ViewNode('li', { key: s.k }, [
      new ViewNode(SLOT_TAG, { args: { item: s.item }, st: (s.c[0] ??= {}), fallback: () => [
        new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
      ] }),
    ])
  , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.label)));
};
