



        
import { PuzzleView } from '@magic-spells/puzzle';
import { made } from './log.js';

// The component a row holds.
export default class Item extends PuzzleView {
  created() {
    made.push(this);
  }

  data({ props }) {
    return { todo: props.todo };
  }
}

import { ViewNode, displayValue as __s } from '@magic-spells/puzzle';

Item.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('b', { class: 'item' }, [
    new ViewNode('text', { value: __s(__d.todo?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'todo.name' : 0) }),
  ]);
};
