










        
import { PuzzleView } from '@magic-spells/puzzle';

// Record rows that show a field of a related record and a getter.
export default class RelatedRows extends PuzzleView {
  created() {
    this.setState({ title: 'Rows' });
  }

  data() {
    return { rows: this.ctx.store.findMany('row') };
  }
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };

RelatedRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('h1', {}, [
      new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
    ]),
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('text', { value: __s(s.item?.author?.name, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.author.name' : 0) + ': ' + __s(s.item?.shout, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.shout' : 0) }),
      ])
    , __L0, (s, v) => (v[0] = s.item?.author?.name, v[1] = s.item?.shout))),
  ]);
};
