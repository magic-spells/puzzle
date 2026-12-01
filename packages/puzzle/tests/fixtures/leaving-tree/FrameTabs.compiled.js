









        
import { PuzzleView } from '@magic-spells/puzzle';
import Frame from './Frame.compiled.js';
import Item from './Item.compiled.js';

// Tabs.pzl with a wrapper inside a wrapper: when Frame's leave ends, its root
// Panel starts a leave of its own.
export default class FrameTabs extends PuzzleView {
  created() {
    this.setState({ tab: 'one' });
  }

  data() {
    return { todos: this.ctx.store.findMany('todo') };
  }
}

import { ViewNode, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

FrameTabs.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'tabs' }, [
    new ViewNode(Frame, { key: __d.tab }, __l(this, this, 0, __d.todos, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode(Item, { todo: s.item }, []),
      ])
    , __L0, (s, v) => (v[0] = s.item))),
  ]);
};
