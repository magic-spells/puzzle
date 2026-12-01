









        
import { PuzzleView } from '@magic-spells/puzzle';
import Fader from './Fader.compiled.js';
import RowItem from './RowItem.compiled.js';
import { record } from './log.js';

// The component that stamps the snippet leaves with an animation: hidden and
// shown again, or replaced by a new one under another key.
export default class LeaveRows extends PuzzleView {
  created() {
    this.setState({ show: true, turn: 0 });
  }

  events = { pick: record('pick') };
}

import { ViewNode, SNIPPET_TAG } from '@magic-spells/puzzle';

const __P0 = ['item'];

LeaveRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    __d.show
      ? new ViewNode(Fader, {
          key: __d.turn,
          items: __d.rows,
        }, [
          new ViewNode(SNIPPET_TAG, {
            fits: '',
            params: __P0,
            o: this,
            p: 1,
            in: (s, v) => (v[0] = s.a.item),
            fn: (s) => ([
                new ViewNode(RowItem, {
                  item: s.a.item,
                  pick: (s.h0 ??= (event) => this.events.pick(s.a.item)),
                }, []),
              ]),
          }),
        ])
      : new ViewNode('#'),
  ]);
};
