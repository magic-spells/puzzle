











        
import { PuzzleView } from '@magic-spells/puzzle';
import RelayLeaf from './RelayLeaf.compiled.js';

export const picks = [];

// Two of these, one inside the other, around a RelayLeaf. The outer one
// declares the snippet. The inner one forwards it while `pass` is set on the
// outer one, and declares the same snippet itself when it is not.
export default class Relay extends PuzzleView {
  created() {
    this.setState({ pass: !this.props.inner });
  }

  data({ props }) {
    return props.inner ? { next: RelayLeaf, forward: props.forward } : { next: Relay, forward: false };
  }

  events = { pick: (value) => picks.push([this.props.inner ? 'inner' : 'outer', value]) };
}

import { ViewNode, SLOT_TAG, SNIPPET_TAG, dynamicComponent as __dc } from '@magic-spells/puzzle';

const __P0 = ['value'];

Relay.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', { class: 'relay' }, [
    __d.forward
      ? __dc(__d.next, {}, [
          new ViewNode(SLOT_TAG),
        ])
      : __dc(__d.next, {
          inner: true,
          forward: __d.pass,
        }, [
          new ViewNode(SNIPPET_TAG, {
            fits: 'cell',
            params: __P0,
            o: this,
            in: () => {},
            fn: (s) => ([
                new ViewNode('button', { '@click': (s.h0 ??= (event) => this.events.pick(s.a.value)) }, [
                  new ViewNode('text', { value: 'Pick' }),
                ]),
              ]),
          }),
        ]),
  ]);
};
