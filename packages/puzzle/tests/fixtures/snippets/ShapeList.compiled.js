




















        
import { PuzzleView } from '@magic-spells/puzzle';
import ShapeLeaf from './ShapeLeaf.compiled.js';

export default class ShapeList extends PuzzleView {
  data({ props }) {
    return { items: props.items, prefix: props.prefix };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l, loopItems as __e } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 3 };

ShapeList.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'shape-list' }, [
    new ViewNode('h2', { class: 'shape-title' }, [
      new ViewNode(SLOT_TAG, { name: 'title', fallback: () => [
        new ViewNode('text', { value: 'no title' }),
      ] }),
    ]),
    new ViewNode('ul', { class: 'shape-rows' }, __l(this, this, 0, __d.items, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode(SLOT_TAG, { name: 'row', args: { item: s.item, index: s.i, total: __d.items?.length }, st: (s.c[0] ??= {}), fallback: () => [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
        ] }),
      ])
    , __L0, (s, v) => (v[0] = s.item, v[1] = s.i, v[2] = __d.items?.length, v[3] = s.item?.label))),
    new ViewNode('ol', { class: 'shape-keyed' }, __e(__d.items).map((item) =>
      new ViewNode('li', { key: __d.prefix + item?.id }, [
        new ViewNode(SLOT_TAG, { name: 'keyed', args: { item: item }, fallback: () => [
          new ViewNode('text', { value: __s(item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
        ] }),
      ])
    )),
    new ViewNode('p', { class: 'shape-own' }, [
      new ViewNode(SLOT_TAG, { name: 'mark', args: { at: 'list' }, st: (this.__c[0] ??= {}) }),
    ]),
    new ViewNode(ShapeLeaf, {}, [
      new ViewNode(SLOT_TAG),
    ]),
  ]);
};
