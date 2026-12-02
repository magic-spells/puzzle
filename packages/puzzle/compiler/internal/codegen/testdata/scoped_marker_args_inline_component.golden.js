
import { PuzzleView } from '@magic-spells/puzzle';

export default class ScopedMarkerArgs extends PuzzleView {
  data() { return { lead: null, users: [], group: null }; }
}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 2 };

ScopedMarkerArgs.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'list' }, [
    new ViewNode(SLOT_TAG, { args: { user: __d.lead }, st: (this.__c[0] ??= {}), fallback: () => [
      new ViewNode('text', { value: 'No lead' }),
    ] }),
    ...__l(this, this, 0, __d.users, (s) =>
      new ViewNode('div', {
        key: s.k,
        class: 'row',
      }, [
        new ViewNode(SLOT_TAG, { name: 'row', args: { user: s.item, group: __d.group }, st: (s.c[0] ??= {}), fallback: () => [
          new ViewNode('span', {}, [
            new ViewNode('text', { value: __s(s.item?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'user.name' : 0) }),
          ]),
        ] }),
      ])
    , __L0, (s, v) => (v[0] = s.item, v[1] = __d.group, v[2] = s.item?.name)),
  ]);
};
