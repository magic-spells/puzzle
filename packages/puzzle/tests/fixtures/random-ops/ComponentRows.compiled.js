
































        
import { PuzzleView } from '@magic-spells/puzzle';
import RowItem from './RowItem.compiled.js';
import RowCard from './RowCard.compiled.js';
import { record } from './log.js';

// Rows that hand the item on: to a child with no slot content (compared the
// way the child compares props), and to one with slot content (shown). The
// fourth list's slot content reads only view state, so only the child shows
// the item. The last list's row root is a component over records, so a
// cached row reaches the patcher as an identical component vnode.
export default class ComponentRows extends PuzzleView {
  data() {
    return { recs: this.ctx.store.findMany('item').toSorted((a, b) => a.rank - b.rank) };
  }

  events = { pick: record('pick') };
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };
const __L1 = { key: ViewNode.keyOf, p: 1 };
const __L2 = { key: ViewNode.keyOf, p: 1 };
const __L3 = { key: ViewNode.keyOf, p: 1 };
const __L4 = { key: ViewNode.keyOf, p: 1 };

ComponentRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('section', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode(RowItem, {
        key: s.k,
        item: s.item,
        pick: (s.h0 ??= (event) => this.events.pick(s.item)),
      }, [])
    , __L0, (s, v) => (v[0] = s.item))),
    new ViewNode('section', {}, __l(this, this, 1, __d.recs, (s) =>
      new ViewNode('div', { key: s.k }, [
        new ViewNode(RowItem, {
          item: s.item,
          pick: (s.h0 ??= (event) => this.events.pick(s.item)),
        }, []),
        new ViewNode(RowCard, { item: s.item }, [
          new ViewNode('b', {}, [
            new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) + ':' + __s(__d.mark, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'mark' : 0) }),
          ]),
        ]),
      ])
    , __L1, (s, v) => (v[0] = s.item, v[1] = s.item?.label, v[2] = __d.mark))),
    new ViewNode('section', {}, __l(this, this, 2, __d.rows, (s) =>
      new ViewNode(RowCard, {
        key: s.k,
        item: s.item,
      }, [
        new ViewNode('b', {}, [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
        ]),
      ])
    , __L2, (s, v) => (v[0] = s.item, v[1] = s.item?.label))),
    new ViewNode('section', {}, __l(this, this, 3, __d.rows, (s) =>
      new ViewNode(RowCard, {
        key: s.k,
        item: s.item,
      }, [
        new ViewNode('b', {}, [
          new ViewNode('text', { value: __s(__d.mark, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'mark' : 0) }),
        ]),
      ])
    , __L3, (s, v) => (v[0] = s.item, v[1] = __d.mark))),
    new ViewNode('section', {}, __l(this, this, 4, __d.recs, (s) =>
      new ViewNode(RowItem, {
        key: s.k,
        item: s.item,
        pick: (s.h0 ??= (event) => this.events.pick(s.item)),
      }, [])
    , __L4, (s, v) => (v[0] = s.item))),
  ]);
};
