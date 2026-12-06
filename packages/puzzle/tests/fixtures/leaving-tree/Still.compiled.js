







        
import { PuzzleView } from '@magic-spells/puzzle';
import Panel from './Panel.compiled.js';

// A keyed wrapper over content with no data in it. The compiler keeps such a
// subtree on the view, so each wrapper gets the same vnodes, `ref` included.
export default class Still extends PuzzleView {
  created() {
    this.setState({ tab: 'one' });
  }
}

import { ViewNode } from '@magic-spells/puzzle';

Still.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'tabs' }, [
    new ViewNode(Panel, { key: __d.tab }, [
      (this.__c[0] ??= new ViewNode('p', {
        class: 'still',
        ref: this.__ref("still"),
      }, [
        new ViewNode('b', {}, [
          new ViewNode('text', { value: 'one' }),
        ]),
        new ViewNode('i', {}, [
          new ViewNode('text', { value: 'two' }),
        ]),
      ])),
    ]),
  ]);
};
