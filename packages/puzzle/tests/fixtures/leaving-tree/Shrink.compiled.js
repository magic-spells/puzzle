












        
import { PuzzleView } from '@magic-spells/puzzle';
import Panel from './Panel.compiled.js';
import Item from './Item.compiled.js';

// A list of strings has no keys, and neither has the wrapper after it, so the
// patch pairs these children by index. When the last note goes, a new wrapper
// mounts in its place before the old wrapper is removed.
export default class Shrink extends PuzzleView {
  created() {
    this.setState({ notes: ['note'] });
  }

  data() {
    return { todos: this.ctx.store.findMany('todo') };
  }
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };
const __L1 = { key: ViewNode.keyOf, p: 1 };

Shrink.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'shrink' }, [
    ...__l(this, this, 0, __d.notes, (s) =>
      new ViewNode('p', {
        key: s.k,
        class: 'note',
      }, [
        new ViewNode('text', { value: __s(s.item, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'note' : 0) }),
      ])
    , __L0, (s, v) => (v[0] = s.item)),
    new ViewNode(Panel, {}, __l(this, this, 1, __d.todos, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode(Item, { todo: s.item }, []),
      ])
    , __L1, (s, v) => (v[0] = s.item))),
  ]);
};
