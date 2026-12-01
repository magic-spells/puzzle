









        
import { PuzzleView } from '@magic-spells/puzzle';
import Panel from './Panel.compiled.js';
import Card from './Card.compiled.js';
import Item from './Item.compiled.js';

// Tabs.pzl with the tab in the store, over rows that are a component with slot
// content: one write swaps the wrapper and renders the old rows again.
export default class StoreTabs extends PuzzleView {
  data() {
    const { store } = this.ctx;
    return { ui: store.findOne('ui', '1'), todos: store.findMany('todo') };
  }
}

import { ViewNode, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

StoreTabs.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'tabs' }, [
    new ViewNode(Panel, { key: __d.ui?.tab }, __l(this, this, 0, __d.todos, (s) =>
      new ViewNode(Card, { key: s.k }, [
        new ViewNode(Item, { todo: s.item }, []),
      ])
    , __L0, (s, v) => (v[0] = s.item))),
  ]);
};
