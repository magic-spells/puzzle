










        
import { PuzzleView } from '@magic-spells/puzzle';

// The planted fault of tests/list-proof.test.js: a store-record row that calls
// `stamp`, an app function the test registers, which does not give the same
// answer twice.
export default class Inbox extends PuzzleView {
  data() {
    return { messages: this.ctx.store.findMany('message') };
  }
}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };

Inbox.prototype.render = function () {
  const __d = this.getData();
  const __f = this.ctx.formatters;

  return new ViewNode('puzzle-view', {}, [
    new ViewNode('table', {}, __l(this, this, 0, __d.messages, (s) =>
      new ViewNode('tr', { key: s.k }, [
        new ViewNode('td', {}, [
          new ViewNode('text', { value: __s(s.item?.subject, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'message.subject' : 0) }),
        ]),
        new ViewNode('td', {}, [
          new ViewNode('text', { value: __s(__f.get("stamp")(s.item?.subject), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'stamp(message.subject)' : 0) }),
        ]),
      ])
    , __L0, (s, v) => (v[0] = s.item?.subject))),
  ]);
};
