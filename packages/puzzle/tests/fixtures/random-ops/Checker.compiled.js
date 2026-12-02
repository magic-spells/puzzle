







        
import { PuzzleView } from '@magic-spells/puzzle';

// Each row holds a bound checkbox beside a slot marker.
export default class Checker extends PuzzleView {
  data({ props }) {
    return { items: props.items };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, ctrl: true, p: 1 };

Checker.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('ul', {}, __l(this, this, 0, __d.items, (s) =>
    new ViewNode('li', { key: s.k }, [
      new ViewNode('span', {}, [
        new ViewNode('input', {
          type: 'checkbox',
          checked: s.item?.done,
          '@change:bind': this.__bind(s.item ?? 0, 'done', 'c'),
        }, []),
      ]),
      new ViewNode(SLOT_TAG, { args: { item: s.item }, st: (s.c[0] ??= {}), fallback: () => [
        new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
      ] }),
    ])
  , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.done, v[2] = s.item?.label)));
};
