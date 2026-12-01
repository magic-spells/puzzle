







        
import { PuzzleView } from '@magic-spells/puzzle';

// A list of selects whose options the caller draws. Each row is the <select>
// itself, and its handler turns every pick down.
export default class PickList extends PuzzleView {
  data({ props }) {
    return { fields: props.fields };
  }

  events = { keep: () => {} };
}

import { ViewNode, SLOT_TAG, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, ctrl: true, p: 1 };

PickList.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, __l(this, this, 0, __d.fields, (s) =>
    new ViewNode('select', {
      key: s.k,
      value: s.item?.value,
      '@change': ((this.__h ??= {})[0] ??= (event) => this.events.keep(event)),
    }, [
      new ViewNode(SLOT_TAG, { name: 'options', args: { field: s.item }, st: (s.c[0] ??= {}) }),
    ])
  , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.value)));
};
