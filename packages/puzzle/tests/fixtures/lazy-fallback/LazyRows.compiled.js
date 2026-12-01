



















        
import { PuzzleView } from '@magic-spells/puzzle';

// The VirtualList piece's row shape (puzzle-pieces registry/ui/virtual-list):
// an args-bearing marker inside a keyed, list-block-lowered {#for} whose
// fallback prints the whole item. `note` counts its fallback evaluations
// through the `probe` formatter the tests register.
//
// Those rows wrap each item in a plain object, and `names` loops over
// primitives. A row of either loop is handed back cached while the values it
// shows are the same, and `probeName` counts the `name` marker's fallback builds.
export default class LazyRows extends PuzzleView {
  data({ props }) {
    const items = Array.isArray(props.items) ? props.items : [];
    return {
      rows: items.map((item, index) => ({ item, index, key: item?.id ?? index })),
      names: Array.isArray(props.names) ? props.names : [],
    };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: (row) => row?.key, p: 1 };
const __L1 = { key: (name) => name };

LazyRows.prototype.render = function () {
  const __d = this.getData();
  const __f = this.ctx.formatters;

  return new ViewNode('div', { class: 'lazy-lists' }, [
    new ViewNode('ul', { class: 'lazy-rows' }, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode(SLOT_TAG, { name: 'row', args: { item: s.item?.item, index: s.item?.index }, st: (s.c[0] ??= {}), fallback: () => [
          new ViewNode('text', { value: __s(s.item?.item, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.item' : 0) }),
        ] }),
        new ViewNode(SLOT_TAG, { name: 'note', args: { item: s.item?.item }, st: (s.c[1] ??= {}), fallback: () => [
          new ViewNode('em', { class: 'lazy-note' }, [
            new ViewNode('text', { value: __s(__f.get("probe")(s.item?.item), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'probe(row.item)' : 0) }),
          ]),
        ] }),
      ])
    , __L0, (s, v) => (v[0] = s.item?.index, v[1] = s.item?.item))),
    new ViewNode('ol', { class: 'lazy-names' }, __l(this, this, 1, __d.names, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode(SLOT_TAG, { name: 'name', args: { value: s.item }, st: (s.c[0] ??= {}), fallback: () => [
          new ViewNode('i', { class: 'lazy-name' }, [
            new ViewNode('text', { value: __s(__f.get("probeName")(s.item), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'probeName(name)' : 0) }),
          ]),
        ] }),
      ])
    , __L1, (s, v) => (v[0] = s.item))),
  ]);
};
