





















        
import { PuzzleView } from '@magic-spells/puzzle';

export default class SnippetList extends PuzzleView {
  data({ props }) {
    return { users: props.users, group: props.group };
  }

  events = {
    renameFirst: () => {
      const users = this.getData().users.map((user, index) => (
        index === 0 ? { ...user, name: `${user.name}!` } : user
      ));
      this.setState('users', users);
    },
  };
}

import { ViewNode, SLOT_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: (user) => user?.id, p: 2 };

SnippetList.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('section', { class: 'snippet-list' }, [
    new ViewNode('h2', { class: 'snippet-heading' }, [
      new ViewNode(SLOT_TAG, { name: 'heading', args: { group: __d.group }, st: (this.__c[0] ??= {}), fallback: () => [
        new ViewNode('text', { value: 'Fallback heading' }),
      ] }),
    ]),
    new ViewNode('ul', {}, __l(this, this, 0, __d.users, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode(SLOT_TAG, { name: 'row', args: { user: s.item, group: __d.group }, st: (s.c[0] ??= {}), fallback: () => [
          new ViewNode('text', { value: __s(s.item?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'user.name' : 0) }),
        ] }),
      ])
    , __L0, (s, v) => (v[0] = s.item, v[1] = __d.group, v[2] = s.item?.name))),
    new ViewNode('p', { class: 'snippet-default' }, [
      new ViewNode(SLOT_TAG, { args: { group: __d.group }, st: (this.__c[1] ??= {}), fallback: () => [
        new ViewNode('text', { value: 'Fallback default' }),
      ] }),
    ]),
    new ViewNode('button', {
      class: 'component-update',
      '@click': ((this.__h ??= {})[0] ??= (event) => this.events.renameFirst(event)),
    }, [
      new ViewNode('text', { value: 'Update inside component' }),
    ]),
  ]);
};
