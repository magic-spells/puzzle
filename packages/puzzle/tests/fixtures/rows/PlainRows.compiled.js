





























































        
import { PuzzleView } from '@magic-spells/puzzle';
import RowList from './RowList.compiled.js';

// Plain-object rows held in view state (plan 9.3). Each {#for} is one case on
// its own site, so a row shape the new rule declines (a nested list, a handler
// that reads view data) never declines the other cases.
// tests/list-rows-contract.test.js drives it; RecordRows.pzl is the store twin.
export const SEED = [
	{ id: 'r1', label: 'Ada', kind: 'a', owner: 'ann', price: 1234.5, qty: 1 },
	{ id: 'r2', label: 'Bea', kind: 'b', owner: null, price: 20, qty: 2 },
	{ id: 'r3', label: 'Cy', kind: 'z', owner: 'cal', price: 3000000, qty: 3 },
];

// The getter assumes the {#if row.owner} or {#case} arm around it, as a model
// getter would.
const row = (fields) => ({
	...fields,
	get ownerName() {
		if (!this.owner) throw new Error(`row ${this.id} has no owner`);
		return this.owner.toUpperCase();
	},
});

export default class PlainRows extends PuzzleView {
	created() {
		this.seen = [];
		this.setState({
			rows: SEED.map(row),
			selected: null,
			title: 'Rows',
			mode: 'a',
			columns: ['label', 'kind'],
			sortBy: 'label',
			suffix: 'v1',
		});
	}

	data() {
		return { modeTag: this.getState().mode.toUpperCase() };
	}

	events = {
		select: (id) => this.setState({ selected: id }),
		tag: (id, mode) => this.seen.push(['tag', id, mode]),
		at: (i, id) => this.seen.push(['at', i, id]),
		pick: (id) => this.seen.push(['pick', id]),
	};
}

import { ViewNode, SNIPPET_TAG, displayValue as __s, listRows as __l } from '@magic-spells/puzzle';

const __L0 = { key: ViewNode.keyOf };
const __L1 = { key: ViewNode.keyOf, ctrl: true, p: 1 };
const __L2 = { key: ViewNode.keyOf };
const __L3 = { key: ViewNode.keyOf };
const __L4 = { key: ViewNode.keyOf };
const __L5 = { key: ViewNode.keyOf };
const __L6 = { key: (col) => col };
const __L7 = { key: ViewNode.keyOf };
const __L8 = { key: ViewNode.keyOf };
const __P0 = ['item'];

PlainRows.prototype.render = function () {
  const __d = this.getData();
  const __f = this.ctx.formatters;

  return new ViewNode('puzzle-view', { class: 'plain-rows' }, [
    new ViewNode('h1', { class: 'title' }, [
      new ViewNode('text', { value: __s(__d.title, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'title' : 0) }),
    ]),
    new ViewNode('ul', { class: 'select' }, __l(this, this, 0, __d.rows, (s) =>
      new ViewNode('li', {
        key: s.k,
        class: s.item?.id === __d.selected ? 'on' : null,
        '@click': (s.h0 ??= (event) => this.events.select(s.item?.id)),
      }, [
        new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
      ])
    , __L0, (s, v) => (v[0] = s.item?.label, v[1] = s.item?.id === __d.selected ? 'on' : null))),
    new ViewNode('ul', { class: 'edit' }, __l(this, this, 1, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('input', {
          value: s.item?.label,
          '@input:bind': this.__bind(s.item ?? 0, 'label', 'v'),
        }, []),
      ])
    , __L1, (s, v) => (v[0] = s.item, v[1] = s.item?.label))),
    new ViewNode('ul', { class: 'tag' }, __l(this, this, 2, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('button', { '@click': (event) => this.events.tag(s.item?.id, __d.modeTag) }, [
          new ViewNode('text', { value: __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
        ]),
      ])
    , __L2)),
    new ViewNode('ul', { class: 'owner' }, __l(this, this, 3, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        s.item?.owner
          ? new ViewNode('text', { value: __s(s.item?.ownerName, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.ownerName' : 0) })
          : new ViewNode('text', { value: 'none' }),
      ])
    , __L3, (s, v) => (v[0] = s.item?.owner, v[1] = (s.item?.owner) && s.item?.ownerName))),
    new ViewNode('ul', { class: 'kind' }, __l(this, this, 4, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        ((__c) =>
          __c === ('a')
            ? new ViewNode('text', { value: 'Alpha:' + __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) })
            : __c === ('b') || __c === ('c')
            ? new ViewNode('text', { value: 'Beta' })
            : new ViewNode('text', { value: 'Other:' + __s(s.item?.ownerName, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.ownerName' : 0) }))(s.item?.kind),
      ])
    , __L4, (s, v) => (v[0] = s.item?.kind, v[1] = (s.item?.kind === 'a') && s.item?.label, v[2] = !(s.item?.kind === 'a') && !(s.item?.kind === 'b') && !(s.item?.kind === 'c') && s.item?.ownerName))),
    new ViewNode('table', { class: 'grid' }, __l(this, this, 5, __d.rows, (s) =>
      new ViewNode('tr', { key: s.k }, __l(this, s, 6, __d.columns, (s1) =>
        new ViewNode('td', {
          key: s1.k,
          class: s1.item === __d.sortBy ? 'sorted' : null,
        }, [
          new ViewNode('text', { value: __s(s.item?.[s1.item], typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row[col]' : 0) }),
        ])
      , __L6, (s1, v) => (v[0] = s.item?.[s1.item], v[1] = s1.item === __d.sortBy ? 'sorted' : null)))
    , __L5)),
    new ViewNode('ol', { class: 'order' }, __l(this, this, 7, __d.rows, (s) =>
      new ViewNode('li', {
        key: s.k,
        '@click': (s.h0 ??= (event) => this.events.at(s.i, s.item?.id)),
      }, [
        new ViewNode('text', { value: __s(s.i, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'i' : 0) + ':' + __s(s.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'row.label' : 0) }),
      ])
    , __L7, (s, v) => (v[0] = s.i, v[1] = s.item?.label))),
    new ViewNode('ul', { class: 'locale' }, __l(this, this, 8, __d.rows, (s) =>
      new ViewNode('li', { key: s.k }, [
        new ViewNode('text', { value: __s(__f.get("t")('rows.qty', { n: s.item?.qty }), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 't(\'rows.qty\', { n: row.qty })' : 0) + ' / ' + __s(__f.get("number_with_delimiter")(s.item?.price), typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'number_with_delimiter(row.price)' : 0) }),
      ])
    , __L8, (s, v) => (v[0] = s.item?.qty, v[1] = s.item?.price))),
    new ViewNode(RowList, { items: __d.rows }, [
      new ViewNode(SNIPPET_TAG, {
        fits: 'row',
        params: __P0,
        o: this,
        in: (s, v) => (v[0] = s.a.item?.label, v[1] = __d.suffix),
        fn: (s) => ([
            new ViewNode('button', {
              class: 'snip',
              '@click': (s.h0 ??= (event) => this.events.pick(s.a.item?.id)),
            }, [
              new ViewNode('text', { value: __s(s.a.item?.label, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'item.label' : 0) + '/' + __s(__d.suffix, typeof __PUZZLE_DEV__ === 'undefined' || __PUZZLE_DEV__ ? 'suffix' : 0) }),
            ]),
          ]),
      }),
    ]),
  ]);
};
