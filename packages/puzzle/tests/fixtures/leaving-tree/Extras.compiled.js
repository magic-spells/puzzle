












        
import { PuzzleView } from '@magic-spells/puzzle';
import Panel from './Panel.compiled.js';
import Item from './Item.compiled.js';
import { heard } from './log.js';

// Tabs.pzl with rows that hold a <Portal>, and rows that are islands.
export default class Extras extends PuzzleView {
  created() {
    this.setState({ tab: 'one' });
  }

  data() {
    return { todos: this.ctx.store.findMany('todo') };
  }

  events = { away: (id) => heard.push(id) };
}

import { ViewNode, PORTAL_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };
const __L1 = { key: ViewNode.keyOf };

Extras.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'tabs' }, [
    new ViewNode(Panel, { key: __d.tab }, [
      ...__l(this, this, 0, __d.todos, (s) =>
        new ViewNode('li', {
          key: s.k,
          class: 'far',
        }, [
          new ViewNode(PORTAL_TAG, {}, [
            new ViewNode('p', { class: 'remote' }, [
              new ViewNode(Item, { todo: s.item }, []),
            ]),
          ]),
        ])
      , __L0, (s, v) => (v[0] = s.item)),
      ...__l(this, this, 1, __d.todos, (s) =>
        new ViewNode('li', {
          key: s.k,
          class: 'isle',
          island: true,
          '@click:outside': (s.h0 ??= (event) => this.events.away(s.item?.id)),
        }, [
          new ViewNode('i', {}, [
            new ViewNode('text', { value: __s(s.item?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'todo.name' : 0) }),
          ]),
        ])
      , __L1),
    ]),
  ]);
};
