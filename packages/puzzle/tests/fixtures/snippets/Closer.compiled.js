



        
import { PuzzleView } from '@magic-spells/puzzle';

// Calls its `closed` prop when it is torn down, and once more when `wait`
// settles, which can be after it is gone.
export default class Closer extends PuzzleView {
  data({ props }) {
    return { id: props.id };
  }

  async mounted() {
    await this.props.wait;
    this.props.closed();
  }

  destroyed() {
    this.props.closed();
  }
}

import { ViewNode, displayValue as __s } from '@magic-spells/puzzle';

Closer.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('b', { class: 'closer' }, [
    new ViewNode('text', { value: __s(__d.id, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'id' : 0) }),
  ]);
};
