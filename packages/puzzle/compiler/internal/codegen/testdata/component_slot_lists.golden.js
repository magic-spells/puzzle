
import Card from './Card.pzl';
const cards = { card: Card };
let current = Card;
export default class Slots extends Object {}

import { ViewNode, listRows as __l, dynamicComponent as __dc } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf, p: 1 };
const __L1 = { key: (row) => row?.slug };
const __L2 = { key: ViewNode.keyOf, p: 1 };

Slots.prototype.render = function () {
  const __d = this.getData();

  return new ViewNode('puzzle-view', {}, [
    ...__l(this, this, 0, __d.rows, (s) =>
      __dc(cards?.[s.item?.type], {
        ...(s.item?.props),
        title: s.item?.title,
        key: s.k,
      }, [])
    , __L0, (s, v) => (v[0] = s.item?.title, v[1] = s.item?.type, v[2] = s.item?.props)),
    ...__l(this, this, 1, __d.rows, (s) =>
      __dc(current, {
        ...(s.item?.props),
        key: s.k,
      }, [])
    , __L1),
    ...__l(this, this, 2, __d.rows, (s) =>
      new ViewNode(Card, {
        ...(s.item?.props),
        title: s.item?.title,
        key: s.k,
      }, [])
    , __L2, (s, v) => (v[0] = s.item?.title, v[1] = s.item?.props)),
  ]);
};
