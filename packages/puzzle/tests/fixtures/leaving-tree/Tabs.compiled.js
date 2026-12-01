









        
import { PuzzleView } from '@magic-spells/puzzle';
import Panel from './Panel.compiled.js';
import Item from './Item.compiled.js';
import { heard } from './log.js';

// A keyed wrapper over a list: store records, or the plain objects in
// `props.todos`. Changing `tab` replaces the wrapper, and the new one gets the
// same row vnodes while the old one is still leaving.
export default class Tabs extends PuzzleView {
  created() {
    this.setState({ tab: 'one' });
  }

  data({ props }) {
    return { todos: props.todos ?? this.ctx.store.findMany('todo') };
  }

  events = { away: (id) => heard.push(id) };
}

import { ViewNode, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };

Tabs.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'tabs' }, [
    new ViewNode(Panel, { key: __d.tab }, __l(this, this, 0, __d.todos, (s) =>
      new ViewNode('li', {
        key: s.k,
        '@click:outside': (s.h0 ??= (event) => this.events.away(s.item?.id)),
      }, [
        new ViewNode(Item, { todo: s.item }, []),
      ])
    , __L0, (s, v) => (v[0] = s.item))),
  ]);
};
