// D184 — store.observe(): a function linked straight onto a `type` or
// `type id` subscription key, outside any view. No withTracking, so no
// transactional reset and no fetch; delivery is the ordinary batched flush, at
// most once per flush, isolated like every other subscriber.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adapter } from '../client-runtime/datastore/adapter.js';
import { Store } from '../client-runtime/datastore/store.js';
import { Puzzle, PuzzleModel } from '../client-runtime/model.js';

adapter.install();

class Task extends PuzzleModel {
	static schema = {
		id: Puzzle.number().primary(),
		title: Puzzle.string(),
	};
}

class Post extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		title: Puzzle.string(),
	};
	static adapter = { endpoint: '/api/posts' };
}

const makeStore = () => new Store({ task: Task });

describe('store.observe (D184)', () => {
	it('a type observation fires on create, update and remove', () => {
		const store = makeStore();
		const fn = vi.fn();
		store.observe('task', fn);

		const t = store.createRecord('task', { id: 1, title: 'a' });
		store.flush();
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn).toHaveBeenLastCalledWith(); // no arguments

		t.update({ title: 'b' });
		store.flush();
		expect(fn).toHaveBeenCalledTimes(2);

		t.destroy();
		store.flush();
		expect(fn).toHaveBeenCalledTimes(3);
	});

	it('a record observation fires on its own create, update and remove only', () => {
		const store = makeStore();
		const fn = vi.fn();
		// The record does not exist yet; the id is spelled as a string while the
		// primary key is a number — the key matches findOne's.
		store.observe('task', '7', fn);

		store.createRecord('task', { id: 8, title: 'other' });
		store.flush();
		expect(fn).not.toHaveBeenCalled();

		const t = store.createRecord('task', { id: 7, title: 'mine' });
		store.flush();
		expect(fn).toHaveBeenCalledTimes(1);

		store.findOne('task', 8).update({ title: 'still other' });
		store.flush();
		expect(fn).toHaveBeenCalledTimes(1);

		t.update({ title: 'changed' });
		store.flush();
		expect(fn).toHaveBeenCalledTimes(2);

		t.destroy();
		store.flush();
		expect(fn).toHaveBeenCalledTimes(3);
	});

	// Who hears of a change is decided at the flush, not at the write: a changed
	// record waits as itself and its key is only spelled then (D206).
	it('a record observation added after the write, before the flush, is still called', () => {
		const store = makeStore();
		const created = vi.fn();
		const updated = vi.fn();
		const removed = vi.fn();

		const t = store.createRecord('task', { id: 7, title: 'a' });
		store.observe('task', 7, created);
		store.flush();
		expect(created).toHaveBeenCalledTimes(1);

		t.update({ title: 'b' });
		store.observe('task', '7', updated);
		store.flush();
		expect(updated).toHaveBeenCalledTimes(1);

		t.destroy();
		store.observe('task', 7, removed);
		store.flush();
		expect(removed).toHaveBeenCalledTimes(1);
		expect(created).toHaveBeenCalledTimes(3);
	});

	it('a batch larger than the subscription table reaches exactly the records observed', () => {
		const store = new Store({ task: Task, note: Task });
		const all = vi.fn();
		const one = vi.fn();
		const other = vi.fn();
		const note = vi.fn();
		store.observe('task', all);
		store.observe('task', 25, one);
		store.observe('task', 999, other);
		store.observe('note', 25, note);

		for (let id = 1; id <= 50; id++) store.createRecord('task', { id, title: 'a' });
		store.flush();
		expect(all).toHaveBeenCalledTimes(1);
		expect(one).toHaveBeenCalledTimes(1);
		expect(other).not.toHaveBeenCalled();
		expect(note).not.toHaveBeenCalled();

		for (const task of store.findMany('task')) task.destroy();
		store.flush();
		expect(all).toHaveBeenCalledTimes(2);
		expect(one).toHaveBeenCalledTimes(2);
		expect(other).not.toHaveBeenCalled();
		expect(note).not.toHaveBeenCalled();
	});

	it('a large batch of a type nobody observes by id calls only its collection observers', () => {
		const store = new Store({ task: Task, note: Task });
		const tasks = vi.fn();
		const note = vi.fn();
		store.observe('task', tasks);
		store.observe('note', 1, note);

		for (let id = 1; id <= 50; id++) store.createRecord('task', { id, title: 'a' });
		store.flush();
		expect(tasks).toHaveBeenCalledTimes(1);
		expect(note).not.toHaveBeenCalled();
	});

	it('is called once when a record is removed and another created under its id in one batch', () => {
		const store = makeStore();
		const fn = vi.fn();
		store.createRecord('task', { id: 7, title: 'a' });
		store.flush();
		store.observe('task', 7, fn);

		store.findOne('task', 7).destroy();
		store.createRecord('task', { id: 7, title: 'b' });
		store.flush();
		expect(fn).toHaveBeenCalledTimes(1);
	});

	it('is called at most once per flush however many records changed', () => {
		const store = makeStore();
		const fn = vi.fn();
		store.observe('task', fn);
		for (let i = 0; i < 5; i++) store.createRecord('task', { id: i });
		store.findOne('task', 2).update({ title: 'x' });
		expect(fn).not.toHaveBeenCalled(); // nothing before the flush
		store.flush();
		expect(fn).toHaveBeenCalledTimes(1);
		store.flush();
		expect(fn).toHaveBeenCalledTimes(1);
	});

	it('stop() removes exactly that observation and is idempotent', () => {
		const store = makeStore();
		const fn = vi.fn();
		const stop = store.observe('task', fn);
		stop();
		stop();
		store.createRecord('task', { id: 1 });
		store.flush();
		expect(fn).not.toHaveBeenCalled();
		// Nothing left behind in either index.
		expect(store.subscribersByKey.size).toBe(0);
		expect(store.keysBySubscriber.size).toBe(0);
	});

	it('observing the same function twice gives two independent observations', () => {
		const store = makeStore();
		const fn = vi.fn();
		const stopType = store.observe('task', fn);
		store.observe('task', 1, fn);

		store.createRecord('task', { id: 1 });
		store.flush();
		expect(fn).toHaveBeenCalledTimes(2); // one per observation

		stopType();
		store.findOne('task', 1).update({ title: 'x' });
		store.flush();
		expect(fn).toHaveBeenCalledTimes(3); // the record observation survives
	});

	it('isolates a throwing observer from the rest of the batch', () => {
		const store = makeStore();
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const after = vi.fn();
		store.observe('task', () => {
			throw new Error('boom');
		});
		store.observe('task', after);
		store.createRecord('task', { id: 1 });
		store.flush();
		expect(after).toHaveBeenCalledTimes(1);
		expect(err).toHaveBeenCalledWith('[puzzle] store subscriber failed:', expect.any(Error));
		err.mockRestore();
	});

	it('stop() inside a callback stops later deliveries, including a sibling in the same batch', () => {
		const store = makeStore();
		let stopSecond;
		const first = vi.fn(() => stopSecond());
		const second = vi.fn();
		store.observe('task', first);
		stopSecond = store.observe('task', second);
		const self = vi.fn(() => stopSelf());
		const stopSelf = store.observe('task', self);

		store.createRecord('task', { id: 1 });
		store.flush();
		expect(first).toHaveBeenCalledTimes(1);
		expect(second).not.toHaveBeenCalled(); // stopped earlier in this same flush
		expect(self).toHaveBeenCalledTimes(1);

		store.createRecord('task', { id: 2 });
		store.flush();
		expect(first).toHaveBeenCalledTimes(2);
		expect(self).toHaveBeenCalledTimes(1);
	});

	it('is independent of the tracking scope it is called from', () => {
		const store = makeStore();
		const view = { onStoreChange: vi.fn() };
		const fn = vi.fn();
		// Observing inside a tracked run neither subscribes the tracking target nor
		// is dropped when that target's subscriptions reset or go away.
		store.withTracking(view, () => {
			store.observe('task', fn);
		});
		expect(store.keysBySubscriber.has(view)).toBe(false);
		store.unsubscribe(view);
		store.createRecord('task', { id: 1 });
		store.flush();
		expect(fn).toHaveBeenCalledTimes(1);
		expect(view.onStoreChange).not.toHaveBeenCalled();
	});

	it('runs its callback untracked, even while an async data() is paused at an await', async () => {
		const store = new Store({ task: Task, note: Task });
		const view = { onStoreChange: vi.fn() };
		let release;
		const gate = new Promise((r) => (release = r));
		const run = store.withTracking(view, async () => {
			store.findMany('task');
			await gate;
			return 1;
		}, true);
		store.observe('task', () => {
			store.findMany('note');
			store.findOne('note', 1);
		});
		store.createRecord('task', { id: 1 });
		store.flush();
		expect([...store.keysBySubscriber.get(view)]).toEqual(['task']);
		release();
		await run;
		expect([...store.keysBySubscriber.get(view)]).toEqual(['task']);
		view.onStoreChange.mockClear();
		store.createRecord('note', { id: 1 });
		store.flush();
		expect(view.onStoreChange).not.toHaveBeenCalled();
	});

	it('an observer added during a flush is first called on the next flush', () => {
		const store = makeStore();
		const late = vi.fn();
		let added = false;
		store.observe('task', () => {
			if (!added) {
				added = true;
				store.observe('task', late);
			}
		});
		store.createRecord('task', { id: 1 });
		store.flush();
		expect(late).not.toHaveBeenCalled();
		store.createRecord('task', { id: 2 });
		store.flush();
		expect(late).toHaveBeenCalledTimes(1);
	});

	it('a write made by a callback is delivered by the next flush, not dropped with this one', () => {
		const store = new Store({ task: Task, note: Task });
		const notes = vi.fn();
		store.observe('note', notes);
		store.observe('task', () => store.createRecord('note', { id: 1 }));
		store.createRecord('task', { id: 1 });
		store.flush();
		expect(notes).not.toHaveBeenCalled(); // targets were gathered before the write
		store.flush();
		expect(notes).toHaveBeenCalledTimes(1);
	});

	it('logs a rejected async callback without breaking delivery to the others', async () => {
		const store = makeStore();
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failure = new Error('async boom');
		const after = vi.fn();
		store.observe('task', async () => {
			throw failure;
		});
		store.observe('task', after);
		store.createRecord('task', { id: 1 });
		store.flush();
		expect(after).toHaveBeenCalledTimes(1);
		await new Promise((r) => setTimeout(r, 0));
		expect(err).toHaveBeenCalledWith('[puzzle] store subscriber failed:', failure);
		err.mockRestore();
	});

	it('throws a plain Error on invalid arguments', () => {
		const store = makeStore();
		expect(() => store.observe('task')).toThrow(/store\.observe/);
		expect(() => store.observe(1, () => {})).toThrow(/store\.observe/);
		expect(() => store.observe('task', 1, 'nope')).toThrow(/store\.observe/);
		expect(() => store.observe('task', null, () => {})).toThrow(/store\.observe/);
	});

	describe('on an adapter app', () => {
		let fetchMock;
		beforeEach(() => {
			fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => '[]', json: async () => [] }));
			vi.stubGlobal('fetch', fetchMock);
		});
		afterEach(() => vi.unstubAllGlobals());

		const makeAdapterStore = () =>
			new Store({ post: Post }, { apiURL: 'https://x.test', adapter: { d: undefined } });

		it('never fetches, for a missing collection or a missing record', async () => {
			const store = makeAdapterStore();
			const fn = vi.fn();
			store.observe('post', fn);
			store.observe('post', 'p1', fn);
			await Promise.resolve();
			expect(fetchMock).not.toHaveBeenCalled();
		});

		it('works through a view\'s per-view store handle, without fetching', async () => {
			const store = makeAdapterStore();
			const view = {};
			const handle = store._handleFor(view);
			expect(handle).not.toBe(store);
			const fn = vi.fn();
			// Called inside the view's own tracked run, where a findOne miss WOULD fault.
			const requests = new Map();
			let stop;
			store.withTracking(view, () => {
				stop = handle.observe('post', 'p1', fn);
			}, false, {}, requests);
			expect(requests.size).toBe(0);
			await Promise.resolve();
			expect(fetchMock).not.toHaveBeenCalled();

			store._upsert('post', { id: 'p1', title: 'hi' });
			store.flush();
			expect(fn).toHaveBeenCalledTimes(1);
			stop();
			store.findOne('post', 'p1').update({ title: 'again' });
			store.flush();
			expect(fn).toHaveBeenCalledTimes(1);
		});
	});
});
