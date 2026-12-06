













        
import { PuzzleView } from '@magic-spells/puzzle';
import Lister from './Lister.compiled.js';
import { record } from './log.js';

// Two snippet declarations that take turns filling one marker: two <Lister>
// call sites under {#if}, since a <Snippet> cannot sit under {#if} itself.
export default class TurnRows extends PuzzleView {
  events = { pickA: record('pickA'), pickB: record('pickB') };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['item'];
const __P1 = ['item'];

TurnRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    __d.alt
      ? new ViewNode(Lister, { items: __d.rows }, [
          new ViewNode(SNIPPET_TAG, {
            fits: '',
            params: __P0,
            o: this,
            in: (s, v) => (v[0] = s.a.item?.label),
            fn: (s) => ([
                new ViewNode('b', { '@click': (s.h0 ??= (event) => this.events.pickA(s.a.item)) }, [
                  new ViewNode('text', { value: __s(s.a.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
                ]),
              ]),
          }),
        ])
      : new ViewNode(Lister, { items: __d.rows }, [
          new ViewNode(SNIPPET_TAG, {
            fits: '',
            params: __P1,
            o: this,
            in: (s, v) => (v[0] = s.a.item?.label),
            fn: (s) => ([
                new ViewNode('b', { '@click': (s.h0 ??= (event) => this.events.pickB(s.a.item)) }, [
                  new ViewNode('text', { value: __s(s.a.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
                ]),
              ]),
          }),
        ]),
  ]);
};
