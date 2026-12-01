
import { PuzzleView } from '@magic-spells/puzzle';
import GroupedList from '../components/GroupedList.pzl';

export default class ScopedSnippetNamed extends PuzzleView {
  data() { return { groups: [] }; }
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['group'];
const __P1 = ['user', 'group'];

ScopedSnippetNamed.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('puzzle-view', {}, [
    new ViewNode(GroupedList, { groups: __d.groups }, [
      new ViewNode(SNIPPET_TAG, {
        fits: 'heading',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = s.a.group?.title),
        fn: (s) => ([
            new ViewNode('h2', {}, [
              new ViewNode('text', { value: __s(s.a.group?.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'group.title' : 0) }),
            ]),
          ]),
      }),
      new ViewNode(SNIPPET_TAG, {
        fits: 'row',
        params: __P1,
        o: this,
        in: (s, v) => (v[0] = s.a.group?.title, v[1] = s.a.user?.name),
        fn: (s) => ([
            new ViewNode('p', {}, [
              new ViewNode('text', { value: __s(s.a.group?.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'group.title' : 0) + ': ' + __s(s.a.user?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'user.name' : 0) }),
            ]),
          ]),
      }),
      new ViewNode('button', { slot: 'actions' }, [
        new ViewNode('text', { value: 'Done' }),
      ]),
    ]),
  ]);
};
