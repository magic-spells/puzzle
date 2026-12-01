














        
import { PuzzleView } from '@magic-spells/puzzle';

// Conditionals in a row: {#if}/{:else}, {#case}, the && ?: ?? operators with
// view data on one side, and a condition that is a function call.
export default class IfRows extends PuzzleView {}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, roots: 1, fields: ['detail', 'kind', 'n', 'note', 'open', 'summary'] };

IfRows.prototype.render = function () {
  const __d = this.getData();
  const __f = this.ctx.formatters;

  return new ViewNode('ul', {}, __l(this, this, 0, __d.rows, (s) =>
    new ViewNode('li', { key: s.k }, [
      s.item?.open
        ? new ViewNode('p', {}, [
            new ViewNode('text', { value: __s(s.item?.detail, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.detail' : 0) }),
          ])
        : new ViewNode('p', {}, [
            new ViewNode('text', { value: __s(s.item?.summary, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.summary' : 0) }),
          ]),
      ((__c) =>
        __c === ('a') || __c === ('b')
          ? new ViewNode('i', {}, [
              new ViewNode('text', { value: 'ab' }),
            ])
          : __c === ('c')
          ? new ViewNode('i', {}, [
              new ViewNode('text', { value: 'c ' + __s(s.item?.detail, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.detail' : 0) }),
            ])
          : new ViewNode('i', {}, [
              new ViewNode('text', { value: 'other' }),
            ]))(s.item?.kind),
      new ViewNode('span', {}, [
        new ViewNode('text', { value: __s(s.item?.open && s.item?.detail, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.open && row.detail' : 0) }),
      ]),
      new ViewNode('span', {}, [
        new ViewNode('text', { value: __s(s.item?.open ? s.item?.detail : __d.mark, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.open ? row.detail : mark' : 0) }),
      ]),
      new ViewNode('span', {}, [
        new ViewNode('text', { value: __s(s.item?.note ?? __d.mark, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.note ?? mark' : 0) }),
      ]),
      __f.get("isBig")(s.item?.n)
        ? new ViewNode('strong', {}, [
            new ViewNode('text', { value: 'big' }),
          ])
        : new ViewNode('#'),
    ])
  , __L0));
};
IfRows.__roots = ['mark'];
