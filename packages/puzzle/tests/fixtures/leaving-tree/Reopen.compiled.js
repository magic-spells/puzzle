











        
import { PuzzleView } from '@magic-spells/puzzle';
import Panel from './Panel.compiled.js';
import Item from './Item.compiled.js';

// A list (store records, or the plain objects in `props.todos`) inside an
// animated wrapper under an {#if}: close it and open it again before the out
// animation ends, and the new wrapper gets the same row vnodes.
export default class Reopen extends PuzzleView {
  created() {
    this.setState({ open: true });
  }

  data({ props }) {
    return { todos: props.todos ?? this.ctx.store.findMany('todo') };
  }
}

import { ViewNode, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

Reopen.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'reopen' }, [
    __d.open
      ? new ViewNode(Panel, {}, __l(this, this, 0, __d.todos, (s) =>
          new ViewNode('li', { key: s.k }, [
            new ViewNode(Item, { todo: s.item }, []),
          ])
        , __L0, (s, v) => (v[0] = s.item)))
      : new ViewNode('#'),
  ]);
};
