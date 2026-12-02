// @vitest-environment jsdom
//
// One flush, one data() run (D161, D170).
//
// A child that both RECEIVES a record prop and QUERIES that record is woken
// twice by a single store flush: once by its parent's applyParentUpdate (the
// parent is delivered first and re-renders inside the delivery loop), and once
// by its own onStoreChange later in that same loop. Both wake-ups carry the same
// data, so the second is pure waste — and before the revision-aware prop compare
// the first one did not even exist.
//
// The mechanism is D161's: a refresh reads `Store._notifySeq` before data()
// runs and stamps it onto `_settleMark` when it commits, and a later
// `onStoreChange(seq)` for an already-seen batch takes the `seq <= _settleMark`
// early return.
import { afterEach, describe, expect, it } from 'vitest';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';
import { PuzzleView } from '../client-runtime/views/PuzzleView.js';
import { ViewNode } from '../client-runtime/views/ViewNode.js';
import { listRows } from '../client-runtime/views/listBlock.js';
import { mountView, settled } from '../client-runtime/testing/index.js';

class User extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		name: Puzzle.string(),
	};
}

class Todo extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		text: Puzzle.string(),
	};
}

// A row that hands its item to the child and shows nothing itself.
const KEY = { key: (item) => ViewNode.keyOf(item), p: 1 };
const handles = [];
let dataRuns = {};

afterEach(() => {
	for (const handle of handles.splice(0)) handle.destroy();
	dataRuns = {};
});

/** A row that takes the record as a prop AND re-queries it — the D62 idiom. */
class Row extends PuzzleView {
	data() {
		const id = this.props.todo.id;
		dataRuns[id] = (dataRuns[id] ?? 0) + 1;
		// Subscribes this view to the record key in its own right, which is what
		// makes it a target of the very same flush that woke its parent.
		return { text: this.ctx.store.findOne('todo', id).text };
	}

	render() {
		return new ViewNode('li', { 'data-id': this.props.todo.id }, [
			new ViewNode('text', { value: this.getData().text }),
		]);
	}
}

/** A row that takes the todo as a prop and queries a RELATED record. */
class OwnerRow extends Row {
	data() {
		dataRuns.owner = (dataRuns.owner ?? 0) + 1;
		return { text: this.ctx.store.findOne('user', 'u').name };
	}
}

class List extends PuzzleView {
	static Row = Row;

	data() {
		return { todos: this.ctx.store.findMany('todo') };
	}

	render() {
		return new ViewNode(
			'ul',
			{},
			listRows(
				this,
				this,
				0,
				this.getData().todos,
				(s) => new ViewNode(this.constructor.Row, { key: s.k, todo: s.item }, []),
				KEY,
				(s, v) => (v[0] = s.item)
			)
		);
	}
}

describe('notification dedupe', () => {
	it('runs a prop-and-query child\'s data() exactly once per flush', async () => {
		const store = new Store({ todo: Todo });
		for (const id of ['a', 'b']) store.createRecord('todo', { id, text: id });
		const view = await mountView(List, { store });
		handles.push(view);
		dataRuns = {};

		store.findOne('todo', 'a').update({ text: 'changed' });
		await settled();

		// Without the stamp this is 2: the parent's prop push, then the child's own
		// notification re-running an evaluation whose result is already on screen.
		expect(dataRuns).toEqual({ a: 1 });
		expect(view.find('[data-id="a"]').textContent).toBe('changed');
	});

	it('stamps the notification sequence onto the child that refreshed', async () => {
		const store = new Store({ todo: Todo });
		store.createRecord('todo', { id: 'a', text: 'a' });
		const view = await mountView(List, { store });
		handles.push(view);

		store.findOne('todo', 'a').update({ text: 'changed' });
		await settled();

		const row = view.instance._vnodeTree().children[0].component;
		expect(row._settleMark).toBeGreaterThan(0);
		expect(row._settleMark).toBeLessThanOrEqual(store._notifySeq);
	});

	it('runs data() once for a mutation followed by refresh() before the flush', async () => {
		const store = new Store({ todo: Todo });
		store.createRecord('todo', { id: 'a', text: 'a' });
		const view = await mountView(List, { store });
		handles.push(view);
		dataRuns = {};

		// The handler idiom: mutate, then refresh(). The refresh already saw the
		// change, so the flush that delivers it must not re-run the row.
		store.findOne('todo', 'a').update({ text: 'changed' });
		view.instance.refresh();
		await settled();

		expect(dataRuns).toEqual({ a: 1 });
		expect(view.find('[data-id="a"]').textContent).toBe('changed');
	});

	it('still delivers to a child the parent did NOT refresh', async () => {
		const store = new Store({ todo: Todo });
		for (const id of ['a', 'b']) store.createRecord('todo', { id, text: id });
		const view = await mountView(List, { store });
		handles.push(view);
		dataRuns = {};

		// Two records in one batch: each row is prop-pushed for its own record and
		// must land exactly one data() run — the dedupe suppresses the redundant
		// second wake-up, never a first one.
		store.findOne('todo', 'a').update({ text: 'A!' });
		store.findOne('todo', 'b').update({ text: 'B!' });
		await settled();

		expect(dataRuns).toEqual({ a: 1, b: 1 });
		expect(view.find('[data-id="a"]').textContent).toBe('A!');
		expect(view.find('[data-id="b"]').textContent).toBe('B!');
	});

	it('runs a related-record row once when its own notification is delivered first', async () => {
		const store = new Store({ user: User, todo: Todo });
		const user = store.createRecord('user', { id: 'u', name: 'Ann' });
		const todo = store.createRecord('todo', { id: 'a', text: 'a' });
		const view = await mountView(class extends List { static Row = OwnerRow; }, { store });
		handles.push(view);
		dataRuns = {};

		// The user key is gathered before the list's todo key, so the row refreshes
		// itself first; the list's re-render must not push the todo prop again.
		user.update({ name: 'Bob' });
		todo.update({ text: 'changed' });
		await settled();

		expect(dataRuns).toEqual({ owner: 1 });
		expect(view.find('[data-id="a"]').textContent).toBe('Bob');
	});
});
