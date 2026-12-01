








        
import { PuzzleView } from '@magic-spells/puzzle';
import PickList from './PickList.compiled.js';

// A list of selects with the options drawn here, as a snippet. The fields,
// the options and the title are this view's state.
export default class PickRows extends PuzzleView {
  created() {
    this.setState({ title: 'Rows', fields: [], options: [] });
  }
}

import { ViewNode, SNIPPET_TAG, displayValue as __s, loopItems as __e } from '@magic-spells/puzzle';

const __P0 = ['field'];

PickRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('h1', {}, [
      new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
    ]),
    new ViewNode(PickList, { fields: __d.fields }, [
      new ViewNode(SNIPPET_TAG, {
        fits: 'options',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = __d.options, v[1] = s.a.field?.id),
        fn: (s) => (__e(__d.options).map((option) =>
            new ViewNode('option', {
              value: option?.value,
              key: option?.key,
            }, [
              new ViewNode('text', { value: __s(s.a.field?.id, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'field.id' : 0) + ': ' + __s(option?.value, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'option.value' : 0) }),
            ])
          )),
      }),
    ]),
  ]);
};
