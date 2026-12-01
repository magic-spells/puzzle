









        
import { PuzzleView } from '@magic-spells/puzzle';
import HookPanel from './HookPanel.compiled.js';
import Wrap from './Wrap.compiled.js';
import Item from './Item.compiled.js';

// Tabs.pzl with a wrapper that has a hide hook and no animation, over rows
// that are a component with slot content of its own.
export default class HookTabs extends PuzzleView {
  created() {
    this.setState({ tab: 'one' });
  }

  data() {
    return { todos: this.ctx.store.findMany('todo') };
  }
}

import { ViewNode, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

HookTabs.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'tabs' }, [
    new ViewNode(HookPanel, { key: __d.tab }, __l(this, this, 0, __d.todos, (s) =>
      new ViewNode(Wrap, { key: s.k }, [
        new ViewNode(Item, { todo: s.item }, []),
      ])
    , __L0, (s, v) => (v[0] = s.item))),
  ]);
};
