







        
import { PuzzleView } from '@magic-spells/puzzle';
import Pane from './Pane.compiled.js';
import Closer from './Closer.compiled.js';

// A snippet whose child is replaced when the marker's argument changes, beside
// a cell that never changes. `log` is every id `closed` was called with, and
// `go()` settles `wait`.
export default class PaneHost extends PuzzleView {
  log = [];

  created() {
    this.setState({ id: 'A', wait: new Promise((resolve) => (this.go = resolve)) });
  }

  events = { closed: (id) => this.log.push(id) };
}

import { ViewNode, SNIPPET_TAG } from '@magic-spells/puzzle';

const __P0 = ['id'];

PaneHost.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode(Pane, { id: __d.id }, [
      new ViewNode(SNIPPET_TAG, {
        fits: '',
        params: __P0,
        o: this,
        p: 2,
        in: (s, v) => (v[0] = s.a.id, v[1] = __d.wait),
        fn: (s) => ([
            (s.c[0] ??= new ViewNode('p', {}, [
              new ViewNode('i', { '@click': (s.h0 ??= (event) => this.events.closed(s.a.id)) }, [
                new ViewNode('text', { value: 'close' }),
              ]),
            ])),
            new ViewNode(Closer, {
              key: s.a.id,
              id: s.a.id,
              wait: __d.wait,
              closed: (s.h1 ??= (event) => this.events.closed(s.a.id)),
            }, []),
          ]),
      }),
    ]),
  ]);
};
