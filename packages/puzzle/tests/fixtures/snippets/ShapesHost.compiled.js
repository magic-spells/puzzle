














        
import { PuzzleView } from '@magic-spells/puzzle';
import ShapeList from './ShapeList.compiled.js';

export default class ShapesHost extends PuzzleView {
  calls = [];

  created() {
    this.setState({
      items: [{ id: 1, label: 'Ada' }, { id: 2, label: 'Grace' }],
      prefix: 'k',
      title: 'v1',
    });
  }

  events = {
    bump: () => this.calls.push(['bump']),
    pick: (id) => this.calls.push(['pick', id]),
    mark: (at) => this.calls.push(['mark', at]),
  };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = [];
const __P1 = ['item'];
const __P2 = ['item'];
const __P3 = ['at'];

ShapesHost.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('puzzle-view', { class: 'shapes-host' }, [
    new ViewNode(ShapeList, {
      items: __d.items,
      prefix: __d.prefix,
    }, [
      new ViewNode(SNIPPET_TAG, {
        fits: 'title',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = __d.title),
        fn: (s) => ([
            new ViewNode('b', {
              class: 'title',
              '@click': ((this.__h ??= {})[0] ??= (event) => this.events.bump(event)),
            }, [
              new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
            ]),
          ]),
      }),
      new ViewNode(SNIPPET_TAG, {
        fits: 'row',
        params: __P1,
        o: this,
        in: (s, v) => (v[0] = s.a.item?.label, v[1] = __d.title),
        fn: (s) => ([
            (s.c[0] ??= new ViewNode('span', { class: 'deco' }, [
              new ViewNode('i', {}, [
                new ViewNode('text', { value: '*' }),
              ]),
              new ViewNode('b', {}, [
                new ViewNode('text', { value: '*' }),
              ]),
            ])),
            new ViewNode('button', {
              class: 'row',
              '@click': (s.h0 ??= (event) => this.events.pick(s.a.item?.id)),
            }, [
              new ViewNode('text', { value: __s(s.a.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) + '/' + __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
            ]),
          ]),
      }),
      new ViewNode(SNIPPET_TAG, {
        fits: 'keyed',
        params: __P2,
        o: this,
        in: (s, v) => (v[0] = s.a.item?.label),
        fn: (s) => ([
            new ViewNode('i', { class: 'keyed' }, [
              new ViewNode('text', { value: __s(s.a.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
            ]),
          ]),
      }),
      new ViewNode(SNIPPET_TAG, {
        fits: 'mark',
        params: __P3,
        o: this,
        in: (s, v) => (v[0] = s.a.at, v[1] = __d.title),
        fn: (s) => ([
            new ViewNode('em', {
              class: 'mark',
              '@click': (s.h0 ??= (event) => this.events.mark(s.a.at)),
            }, [
              new ViewNode('text', { value: __s(s.a.at, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'at' : 0) + ':' + __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
            ]),
          ]),
      }),
    ]),
  ]);
};
