







        
import { PuzzleView } from '@magic-spells/puzzle';

// A slot marker inside a range loop.
export default class Ranger extends PuzzleView {
  data({ props }) {
    return { count: props.count };
  }
}

import { ViewNode, SLOT_TAG, displayValue as __s, loopRange as __r } from '@magic-spells/puzzle';

Ranger.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('ol', {}, __r(1, __d.count).map((n) =>
    new ViewNode('li', { key: n }, [
      new ViewNode(SLOT_TAG, { args: { n: n }, fallback: () => [
        new ViewNode('text', { value: __s(n, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'n' : 0) }),
      ] }),
    ])
  ));
};
