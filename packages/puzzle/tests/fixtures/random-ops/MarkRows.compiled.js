














        
import { PuzzleView } from '@magic-spells/puzzle';

// A bound checkbox beside a slot marker whose argument is a plain value, over
// plain items and over records. Such a row is reused while it shows the same
// values, and slot expansion clones it on every render, so the patcher never
// gets the row as the same object.
export default class MarkRows extends PuzzleView {
  data() {
    return { recs: this.ctx.store.findMany('item').toSorted((a, b) => a.rank - b.rank) };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, ctrl: true, p: 1 };
const __L1 = { key: ViewNode.keyOf, ctrl: true, p: 1 };

MarkRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('span', {}, [
          new ViewNode('input', {
            type: 'checkbox',
            checked: s.item?.done,
            '@change:bind': this.__bind(s.item ?? 0, 'done', 'c'),
          }, []),
        ]),
        new ViewNode(SLOT_TAG, { name: 'note', args: { label: s.item?.label }, st: (s.c[0] ??= {}), fallback: () => [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
        ] }),
      ])
    , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.done, v[2] = s.item?.label))),
    new ViewNode('ul', {}, __l(this, this, 1, __d.recs, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('span', {}, [
          new ViewNode('input', {
            type: 'checkbox',
            checked: s.item?.done,
            '@change:bind': this.__bind(s.item ?? 0, 'done', 'c'),
          }, []),
        ]),
        new ViewNode(SLOT_TAG, { name: 'tag', args: { label: s.item?.label }, st: (s.c[0] ??= {}), fallback: () => [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
        ] }),
      ])
    , __L1, (s, v) => (v[0] = s.item, v[1] = s.item?.done, v[2] = s.item?.label))),
  ]);
};
