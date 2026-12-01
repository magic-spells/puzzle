













        
import { PuzzleView } from '@magic-spells/puzzle';
import Lister from './Lister.compiled.js';
import { record } from './log.js';

// Two snippet declarations that take turns filling one marker: two <Lister>
// call sites under {#if}, since a <Snippet> cannot sit under {#if} itself.
export default class TurnRows extends PuzzleView {
  events = { pickA: record('pickA'), pickB: record('pickB') };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

TurnRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    __d.alt
      ? new ViewNode(Lister, { items: __d.rows }, [
          new ViewNode(SNIPPET_TAG, {
            fits: '',
            params: ['item'],
            fn: ({ item }) => ([
                new ViewNode('b', { '@click': (event) => this.events.pickA(item) }, [
                  new ViewNode('text', { value: __s(item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
                ]),
              ]),
          }),
        ])
      : new ViewNode(Lister, { items: __d.rows }, [
          new ViewNode(SNIPPET_TAG, {
            fits: '',
            params: ['item'],
            fn: ({ item }) => ([
                new ViewNode('b', { '@click': (event) => this.events.pickB(item) }, [
                  new ViewNode('text', { value: __s(item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
                ]),
              ]),
          }),
        ]),
  ]);
};
