







        
import { PuzzleView } from '@magic-spells/puzzle';
import Lister from './Lister.compiled.js';
import { record } from './log.js';

// A snippet body that holds bound controls below one of its roots. A stamp
// that is kept is not patched, so its root answers for the controls under it.
export default class ControlRows extends PuzzleView {
  events = { pick: record('pick') };
}

import { ViewNode, SNIPPET_TAG, displayValue as __s } from '@magic-spells/puzzle';

const __P0 = ['item'];

ControlRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode(Lister, { items: __d.rows }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P0,
        o: this,
        p: 1,
        ctrl: true,
        in: (s, v) => (v[0] = s.a.item, v[1] = s.a.item?.done, v[2] = s.a.item?.text),
        fn: (s) => ([
            new ViewNode('span', {}, [
              new ViewNode('input', {
                type: 'checkbox',
                checked: s.a.item?.done,
                '@change:bind': this.__bind(s.a.item ?? 0, 'done', 'c'),
              }, []),
              new ViewNode('input', {
                value: s.a.item?.text,
                '@input:bind': this.__bind(s.a.item ?? 0, 'text', 'v'),
              }, []),
            ]),
            new ViewNode('b', { '@click': (s.h0 ??= (event) => this.events.pick(s.a.item)) }, [
              new ViewNode('text', { value: __s(s.a.item?.text, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.text' : 0) }),
            ]),
          ]),
      }),
    ]),
  ]);
};
