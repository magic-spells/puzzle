

















        
import { PuzzleView } from '@magic-spells/puzzle';
import Wrapper from './Wrapper.compiled.js';

export default class SnippetsHost extends PuzzleView {
  created() {
    this.setState({
      users: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Grace' }],
      group: { title: 'Core' },
      suffix: 'v1',
    });
  }

  events = {
    rename: (id) => {
      const users = this.getData().users.map((user) => (
        user.id === id ? { ...user, name: `${user.name}?` } : user
      ));
      this.setState({ users, suffix: 'v2' });
    },
  };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['group'];
const __P1 = ['user', 'group'];
const __P2 = ['group'];

SnippetsHost.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('puzzle-view', { class: 'snippets-host' }, [
    new ViewNode(Wrapper, {
      users: __d.users,
      group: __d.group,
    }, [
      new ViewNode(SNIPPET_TAG, {
        fits: 'heading',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = s.a.group?.title, v[1] = __d.suffix),
        fn: (s) => ([
            new ViewNode('text', { value: __s(s.a.group?.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'group.title' : 0) + ' / ' + __s(__d.suffix, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'suffix' : 0) }),
          ]),
      }),
      new ViewNode(SNIPPET_TAG, {
        fits: 'row',
        params: __P1,
        o: this,
        in: (s, v) => (v[0] = s.a.group?.title, v[1] = s.a.user?.name, v[2] = __d.suffix),
        fn: (s) => ([
            new ViewNode('button', {
              class: 'person',
              '@click': (s.h0 ??= (event) => this.events.rename(s.a.user?.id)),
            }, [
              new ViewNode('text', { value: __s(s.a.group?.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'group.title' : 0) + ':' + __s(s.a.user?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'user.name' : 0) + ':' + __s(__d.suffix, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'suffix' : 0) }),
            ]),
          ]),
      }),
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P2,
        o: this,
        in: (s, v) => (v[0] = s.a.group?.title, v[1] = __d.suffix),
        fn: (s) => ([
            new ViewNode('text', { value: 'default:' + __s(s.a.group?.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'group.title' : 0) + ':' + __s(__d.suffix, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'suffix' : 0) }),
          ]),
      }),
    ]),
  ]);
};
