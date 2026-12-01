















        
import { PuzzleView } from '@magic-spells/puzzle';
import WrapperChain from './WrapperChain.compiled.js';

export default class SnippetChainHost extends PuzzleView {
  data() {
    return {
      users: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Grace' }],
      group: { title: 'Core' },
    };
  }
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['group'];
const __P1 = ['user', 'group'];
const __P2 = ['group'];

SnippetChainHost.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('puzzle-view', { class: 'snippets-chain-host' }, [
    new ViewNode(WrapperChain, {
      users: __d.users,
      group: __d.group,
    }, [
      new ViewNode(SNIPPET_TAG, {
        fits: 'heading',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = s.a.group?.title),
        fn: (s) => ([
            new ViewNode('text', { value: 'chain-heading:' + __s(s.a.group?.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'group.title' : 0) }),
          ]),
      }),
      new ViewNode(SNIPPET_TAG, {
        fits: 'row',
        params: __P1,
        o: this,
        in: (s, v) => (v[0] = s.a.group?.title, v[1] = s.a.user?.name),
        fn: (s) => ([
            new ViewNode('span', { class: 'chain-person' }, [
              new ViewNode('text', { value: 'chain-row:' + __s(s.a.group?.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'group.title' : 0) + ':' + __s(s.a.user?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'user.name' : 0) }),
            ]),
          ]),
      }),
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P2,
        o: this,
        in: (s, v) => (v[0] = s.a.group?.title),
        fn: (s) => ([
            new ViewNode('span', { class: 'chain-default' }, [
              new ViewNode('text', { value: 'chain-default:' + __s(s.a.group?.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'group.title' : 0) }),
            ]),
          ]),
      }),
    ]),
  ]);
};
