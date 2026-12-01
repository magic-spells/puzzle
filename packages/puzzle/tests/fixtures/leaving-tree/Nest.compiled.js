















        
import { PuzzleView } from '@magic-spells/puzzle';
import Panel from './Panel.compiled.js';
import Item from './Item.compiled.js';

// Reopen.pzl with a second animated wrapper around the first, each under its
// own {#if}: the inner one can be leaving while the outer one starts to.
export default class Nest extends PuzzleView {
  created() {
    this.setState({ outer: true, inner: true });
  }

  data() {
    return { todos: this.ctx.store.findMany('todo') };
  }
}

import { ViewNode, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

Nest.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'nest' }, [
    __d.outer
      ? new ViewNode(Panel, {}, [
          __d.inner
            ? new ViewNode(Panel, {}, __l(this, this, 0, __d.todos, (s) =>
                new ViewNode('li', { key: s.k }, [
                  new ViewNode(Item, { todo: s.item }, []),
                ])
              , __L0, (s, v) => (v[0] = s.item)))
            : new ViewNode('#'),
        ])
      : new ViewNode('#'),
  ]);
};
