
import { PuzzleView } from '@magic-spells/puzzle';
import UserList from '../components/UserList.pzl';

export default class ScopedSnippetShadow extends PuzzleView {
  data() { return { users: [], user: { name: 'data user' }, title: 'People' }; }
}

import { ViewNode, SNIPPET_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: (user) => user?.id };
const __P0 = ['user'];

ScopedSnippetShadow.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('puzzle-view', {}, __l(this, this, 0, __d.users, (s) =>
    new ViewNode(UserList, { key: s.k }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P0,
        o: s,
        in: (s1, v) => (v[0] = s1.a.user?.name, v[1] = __d.title),
        fn: (s1) => ([
            new ViewNode('p', {}, [
              new ViewNode('text', { value: __s(s1.a.user?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'user.name' : 0) + ' — ' + __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
            ]),
          ]),
      }),
    ])
  , __L0));
};
