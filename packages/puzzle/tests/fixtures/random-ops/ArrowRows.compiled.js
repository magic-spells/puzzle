










        
import { PuzzleView } from '@magic-spells/puzzle';
import { record } from './log.js';

// Arrows that read view data inside a row, and a handler that reads view data
// (showDone), which the compiler cannot cache on the row.
export default class ArrowRows extends PuzzleView {
  events = { pick: record('pick') };
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, roots: 7, deep: true };

ArrowRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
    new ViewNode('li', {
      key: s.k,
      '@click': (event) => this.events.pick(s.item?.id, __d.showDone),
    }, [
      new ViewNode('span', {}, [
        new ViewNode('text', { value: __s(__d.items?.filter((x) => x?.done === __d.showDone)?.length, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'items.filter(x => x.done === showDone).length' : 0) }),
      ]),
      new ViewNode('span', {}, [
        new ViewNode('text', { value: __s(s.item?.parts?.map((p) => p * __d.scale)?.join('-'), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.parts.map(p => p * scale).join(\'-\')' : 0) }),
      ]),
    ])
  , __L0));
};
ArrowRows.__roots = ['showDone', 'items', 'scale'];
