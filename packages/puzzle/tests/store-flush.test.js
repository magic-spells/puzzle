// @vitest-environment jsdom
//
// D63 — when a store flush runs. The first write after a quiet frame is
// delivered at the end of its task. A write made after that flush waits for the
// next frame, and Chrome suspends rAF entirely in hidden tabs, so that wait has
// a timer behind it: these tests drive its three branches through
// Store._notify — hidden at notify time (timer only), the visibility-boundary
// race (rAF armed but frozen → the 220ms fallback delivers), and the visible
// happy path (rAF flushes, fallback cleared, once).
//
// jsdom gives us a real `document` whose `.hidden` we shadow with an own
// property; `requestAnimationFrame` is stubbed per test for full control, and
// fake timers drive the setTimeout fallbacks deterministically. The scheduler's
// own rule is covered in tests/scheduler.test.js.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Store } from '../client-runtime/datastore/store.js';
import { PuzzleModel, Puzzle } from '../client-runtime/model.js';

class Todo extends PuzzleModel {
	static schema = {
		id: Puzzle.string().primary(),
		text: Puzzle.string().required(),
		completed: Puzzle.boolean().default(false),
	};
}

// Shadow document.hidden with a configurable own property (jsdom's is a
// prototype getter). afterEach removes it, restoring the default (visible).
const setHidden = (v) => {
	Object.defineProperty(document, 'hidden', { value: v, configurable: true });
};

/** Let the current task end: run the microtasks it queued. */
const endOfTask = () => Promise.resolve();

// A store holding one todo, and a subscriber to it. The create is flushed by
// hand, so nothing is waiting to be delivered when the test makes its write.
function makeStore() {
	const store = new Store({ todo: Todo });
	store.createRecord('todo', { id: 't1', text: 'x' });
	store.flush();
	const component = { onStoreChange: vi.fn() };
	store.withTracking(component, () => store.findOne('todo', 't1'));
	return { store, component, write: (text) => store.findOne('todo', 't1').update({ text }) };
}

describe('Store — flush scheduling (D63)', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		// run the scheduler's own timers out, so the next test starts after a quiet frame
		vi.runAllTimers();
		vi.useRealTimers();
		vi.unstubAllGlobals();
		delete document.hidden; // drop the own-property shadow → prototype getter (false)
	});

	it('delivers the first write after a quiet frame at the end of its task', async () => {
		vi.stubGlobal('requestAnimationFrame', vi.fn());
		const { component, write } = makeStore();

		write('y');
		write('z');
		expect(component.onStoreChange).not.toHaveBeenCalled(); // still batched, not sync

		await endOfTask(); // no frame, no timer
		expect(component.onStoreChange).toHaveBeenCalledTimes(1);
	});

	it('takes the timer queue directly (no rAF) when the tab is hidden at notify time', async () => {
		// A frozen rAF spy: if the store ever reached for it while hidden this would
		// register a call. It never should — hidden goes straight to setTimeout.
		const rafSpy = vi.fn();
		vi.stubGlobal('requestAnimationFrame', rafSpy);
		const { component, write } = makeStore();
		setHidden(true);

		write('y'); // the first write: delivered at the end of the task, hidden or not
		await endOfTask();
		expect(component.onStoreChange).toHaveBeenCalledTimes(1);

		write('z'); // _notify while hidden, after that flush
		await endOfTask();
		expect(rafSpy).not.toHaveBeenCalled(); // hidden → timer path, rAF untouched
		expect(component.onStoreChange).toHaveBeenCalledTimes(1); // waiting for its timer

		vi.runAllTimers(); // fire the setTimeout(0) fallback
		expect(component.onStoreChange).toHaveBeenCalledTimes(2);
	});

	it('delivers via the ~220ms fallback when rAF is armed but frozen (visibility-boundary race)', async () => {
		// A rAF that swallows its callback — models the tab hiding AFTER we schedule
		// but before the next frame, where Chrome freezes the pending rAF.
		const frozenRaf = vi.fn(); // never invokes cb
		vi.stubGlobal('requestAnimationFrame', frozenRaf);
		const { component, write } = makeStore();
		setHidden(false); // visible at notify time → arms rAF AND the fallback timer

		write('y');
		await endOfTask();
		expect(component.onStoreChange).toHaveBeenCalledTimes(1);
		frozenRaf.mockClear();

		write('z'); // after that flush: it waits for the frame
		expect(frozenRaf).toHaveBeenCalledTimes(1); // rAF was the primary scheduler
		await endOfTask();
		expect(component.onStoreChange).toHaveBeenCalledTimes(1); // rAF frozen, no delivery

		vi.advanceTimersByTime(219);
		expect(component.onStoreChange).toHaveBeenCalledTimes(1); // fallback not due yet

		vi.advanceTimersByTime(1); // cross the ~220ms boundary
		expect(component.onStoreChange).toHaveBeenCalledTimes(2); // fallback delivered

		vi.runAllTimers();
		expect(vi.getTimerCount()).toBe(0); // and every timer cleared itself on the way out
	});

	it('flushes via rAF on the happy path and clears the fallback (delivered exactly once)', async () => {
		// A rAF that CAPTURES its callbacks so we fire the "frame" by hand, after
		// _notify has finished arming the fallback timer.
		const frames = [];
		vi.stubGlobal('requestAnimationFrame', (cb) => frames.push(cb));
		const frame = () => frames.splice(0).forEach((cb) => cb());
		const { component, write } = makeStore();
		setHidden(false);

		write('y');
		await endOfTask();
		expect(component.onStoreChange).toHaveBeenCalledTimes(1);

		const timers = vi.getTimerCount();
		write('z'); // after that flush: it waits for the frame
		await endOfTask();
		expect(component.onStoreChange).toHaveBeenCalledTimes(1); // frame not fired yet
		expect(vi.getTimerCount()).toBe(timers + 1); // fallback armed alongside the rAF

		frame(); // the frame fires → rAF flush
		expect(component.onStoreChange).toHaveBeenCalledTimes(2);
		expect(vi.getTimerCount()).toBe(timers); // the frame cleared the fallback

		// Advancing every remaining timer must NOT re-deliver: the fallback was
		// cleared, and flush() is idempotent even if a stray timer fired.
		vi.runAllTimers();
		expect(component.onStoreChange).toHaveBeenCalledTimes(2);
	});
});
