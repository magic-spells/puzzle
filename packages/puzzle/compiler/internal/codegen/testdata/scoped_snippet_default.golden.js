
import { PuzzleView } from '@magic-spells/puzzle';
import UserList from '../components/UserList.pzl';

export default class ScopedSnippetDefault extends PuzzleView {
  data() { return { users: [], title: 'People' }; }
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['user'];

ScopedSnippetDefault.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('puzzle-view', {}, [
    new ViewNode(UserList, { users: __d.users }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = s.a.user?.name, v[1] = __d.title),
        fn: (s) => ([
            new ViewNode('p', {}, [
              new ViewNode('text', { value: __s(s.a.user?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'user.name' : 0) + ' — ' + __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
            ]),
          ]),
      }),
    ]),
  ]);
};
