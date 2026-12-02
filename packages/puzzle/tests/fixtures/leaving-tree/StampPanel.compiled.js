









        
import { PuzzleView } from '@magic-spells/puzzle';
import Panel from './Panel.compiled.js';

// A keyed wrapper over a list of slot markers. A marker keeps the nodes of its
// snippet while the todo is the same, so the wrapper that replaces a leaving
// one gets the same vnodes.
export default class StampPanel extends PuzzleView {
  data({ props }) {
    return { todos: props.todos, tab: props.tab };
  }
}

import { ViewNode, SLOT_TAG, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

StampPanel.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'tabs' }, [
    new ViewNode(Panel, { key: __d.tab }, __l(this, this, 0, __d.todos, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode(SLOT_TAG, { args: { todo: s.item }, st: (s.c[0] ??= {}) }),
      ])
    , __L0, (s, v) => (v[0] = s.item))),
  ]);
};
