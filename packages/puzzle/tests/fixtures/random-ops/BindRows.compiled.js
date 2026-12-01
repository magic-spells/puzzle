















        
import { PuzzleView } from '@magic-spells/puzzle';

// Two-way binds in a row: the bind target is the row's item, captured when the
// row is built, so a replaced item must move the bind to the new object.
export default class BindRows extends PuzzleView {}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, ctrl: true, p: 1 };

BindRows.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('div', {}, [
    new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('input', {
          value: s.item?.text,
          '@input:bind': this.__bind(s.item ?? 0, 'text', 'v'),
        }, []),
        new ViewNode('input', {
          type: 'checkbox',
          checked: s.item?.done,
          '@change:bind': this.__bind(s.item ?? 0, 'done', 'c'),
        }, []),
        new ViewNode('select', {
          value: s.item?.size,
          '@change:bind': this.__bind(s.item ?? 0, 'size', 'v'),
        }, [
          new ViewNode('option', { value: 's' }, [
            new ViewNode('text', { value: 's' }),
          ]),
          new ViewNode('option', { value: 'm' }, [
            new ViewNode('text', { value: 'm' }),
          ]),
          new ViewNode('option', { value: 'l' }, [
            new ViewNode('text', { value: 'l' }),
          ]),
        ]),
        new ViewNode('span', {}, [
          new ViewNode('text', { value: __s(s.item?.text, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.text' : 0) + '|' + __s(s.item?.done, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.done' : 0) + '|' + __s(s.item?.size, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.size' : 0) }),
        ]),
      ])
    , __L0, (s, v) => (v[0] = s.item, v[1] = s.item?.text, v[2] = s.item?.done, v[3] = s.item?.size))),
    new ViewNode('input', {
      value: __d.filter,
      '@input:bind': this.__bind(null, 'filter', 'v'),
    }, []),
  ]);
};
