



        
import { PuzzleView } from '@magic-spells/puzzle';

export default class RowItem extends PuzzleView {
  data({ props }) {
    return { item: props.item };
  }

  events = { fire: () => this.props.pick() };
}

import { ViewNode, displayValue as __s } from '@magic-spells/puzzle';

RowItem.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('p', { '@click': ((this.__h ??= {})[0] ??= (event) => this.events.fire(event)) }, [
    new ViewNode('text', { value: __s(__d.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) }),
  ]);
};
