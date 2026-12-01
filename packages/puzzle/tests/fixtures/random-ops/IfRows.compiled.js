














        
import { PuzzleView } from '@magic-spells/puzzle';

// Conditionals in a row: {#if}/{:else}, {#case}, the && ?: ?? operators with
// view data on one side, and a condition that is a function call. Each
// position shows a field of its own, so a value left out of one shows.
export default class IfRows extends PuzzleView {}

import { ViewNode, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };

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
              new ViewNode('text', { value: 'c ' + __s(s.item?.extra, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.extra' : 0) }),
            ])
          : new ViewNode('i', {}, [
              new ViewNode('text', { value: 'other' }),
            ]))(s.item?.kind),
      new ViewNode('span', {}, [
        new ViewNode('text', { value: __s(s.item?.on && s.item?.left, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.on && row.left' : 0) }),
      ]),
      new ViewNode('span', {}, [
        new ViewNode('text', { value: __s(s.item?.flag ? s.item?.right : __d.mark, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.flag ? row.right : mark' : 0) }),
      ]),
      new ViewNode('span', {}, [
        new ViewNode('text', { value: __s(s.item?.note ?? __d.mark, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.note ?? mark' : 0) }),
      ]),
      __f.get("isBig")(s.item?.n)
        ? new ViewNode('strong', {}, [
            new ViewNode('text', { value: __s(s.item?.big, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.big' : 0) }),
          ])
        : new ViewNode('#'),
    ])
  , __L0, (s, v) => (v[0] = s.item?.open, v[1] = (s.item?.open) && s.item?.detail, v[2] = !(s.item?.open) && s.item?.summary, v[3] = s.item?.kind, v[4] = !(s.item?.kind === 'a') && !(s.item?.kind === 'b') && (s.item?.kind === 'c') && s.item?.extra, v[5] = s.item?.on && s.item?.left, v[6] = s.item?.flag ? s.item?.right : __d.mark, v[7] = s.item?.note ?? __d.mark, v[8] = s.item?.n, v[9] = s.item?.big)));
};
