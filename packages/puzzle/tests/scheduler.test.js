// @vitest-environment jsdom
//
// D63: when a scheduled store flush or view render runs. The first job after a
// quiet frame runs as soon as the code that scheduled it is done; every job
// scheduled after it starts waits for the next frame.
//
// Each test loads its own copy of the scheduler, so the gate always starts
// open. Frames are fired by hand; fake timers drive the fallbacks. jsdom runs
// no microtasks between two listeners of one event, so the tests that need an
// event still being dispatched put one on `globalThis.event` themselves. The
// real thing is covered in tests-browser/scheduler.spec.js.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** @type {typeof import('../client-runtime/scheduler.js')} */
let scheduler;
/** @type {(() => void)[]} */
let frames;
/** @type {string[]} */
let ran;

/** A job that records its name. */
const job = (name, then) => () => {
	ran.push(name);
	then?.();
};
/** Let the current task end: run the microtasks it queued. */
const endOfTask = () => Promise.resolve();
/** Fire the frame: every requestAnimationFrame callback armed so far. */
const frame = () => frames.splice(0).forEach((callback) => callback());

beforeEach(async () => {
	vi.resetModules();
	scheduler = await import('../client-runtime/scheduler.js');
	frames = [];
	ran = [];
	vi.useFakeTimers();
	vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
	vi.stubGlobal('requestAnimationFrame', (callback) => frames.push(callback));
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('schedule() (D63)', () => {
	it('runs the first job at the end of the task that scheduled it', async () => {
		scheduler.schedule(job('a'));
		expect(ran).toEqual([]);
		expect(scheduler.scheduled()).toBe(1);
		await endOfTask();
		expect(ran).toEqual(['a']);
		expect(scheduler.scheduled()).toBe(0);
	});

	it('runs the jobs of one task together, in the order they were scheduled', async () => {
		scheduler.schedule(job('view'));
		scheduler.schedule(job('store'));
		await endOfTask();
		expect(ran).toEqual(['view', 'store']);
	});

	it('holds a job that a running job schedules until the frame', async () => {
		scheduler.schedule(job('a', () => scheduler.schedule(job('b'))));
		await endOfTask();
		expect(ran).toEqual(['a']);
		frame();
		expect(ran).toEqual(['a', 'b']);
	});

	it('holds a job scheduled later in the same task, after the first one ran', async () => {
		scheduler.schedule(job('before the await'));
		await endOfTask();
		scheduler.schedule(job('after the await'));
		await endOfTask();
		expect(ran).toEqual(['before the await']);
		frame();
		expect(ran).toEqual(['before the await', 'after the await']);
	});

	it('runs three tasks in one frame as two batches', async () => {
		for (const name of ['task 1', 'task 2', 'task 3']) {
			scheduler.schedule(job(name));
			await endOfTask();
		}
		expect(ran).toEqual(['task 1']);
		frame();
		expect(ran).toEqual(['task 1', 'task 2', 'task 3']);
	});

	it('runs a job that schedules itself once a frame', async () => {
		const loop = () => {
			ran.push('render');
			scheduler.schedule(loop);
		};
		scheduler.schedule(loop);
		await endOfTask();
		expect(ran).toHaveLength(1);
		for (let i = 2; i <= 5; i++) {
			frame();
			await endOfTask();
			expect(ran).toHaveLength(i);
		}
	});

	it('lets a job run early again after a frame that found none waiting', async () => {
		scheduler.schedule(job('a'));
		await endOfTask();
		frame(); // nothing waiting: the next job may run early
		scheduler.schedule(job('b'));
		await endOfTask();
		expect(ran).toEqual(['a', 'b']);
	});

	it('keeps the next job for the frame after a frame that ran jobs', async () => {
		scheduler.schedule(job('a'));
		await endOfTask();
		scheduler.schedule(job('b'));
		frame(); // runs b, so this frame does not open the gate
		expect(ran).toEqual(['a', 'b']);
		scheduler.schedule(job('c'));
		await endOfTask();
		expect(ran).toEqual(['a', 'b']);
		frame();
		expect(ran).toEqual(['a', 'b', 'c']);
		frame(); // a frame with nothing waiting
		scheduler.schedule(job('d'));
		await endOfTask();
		expect(ran).toEqual(['a', 'b', 'c', 'd']);
	});
});

describe('schedule() inside an event (D63)', () => {
	it('runs when the event being dispatched reaches window, after its other listeners', async () => {
		// what a browser shows a microtask that runs between two listeners of a click
		vi.stubGlobal('event', new Event('click'));
		window.addEventListener('click', job('a listener on window'), { once: true });
		scheduler.schedule(job('render'));
		await endOfTask();
		expect(ran).toEqual([]);
		window.dispatchEvent(new Event('click'));
		expect(ran).toEqual(['a listener on window', 'render']);
		// the frame it also armed finds the job done
		frame();
		vi.runAllTimers();
		expect(ran).toHaveLength(2);
	});

	it('runs at the frame when the event never reaches window, and leaves no listener there', async () => {
		const add = vi.fn();
		const remove = vi.fn();
		vi.stubGlobal('addEventListener', add);
		vi.stubGlobal('removeEventListener', remove);
		vi.stubGlobal('event', new Event('focus')); // focus does not bubble
		scheduler.schedule(job('render'));
		await endOfTask();
		expect(ran).toEqual([]);
		expect(add).toHaveBeenCalledWith('focus', expect.any(Function));
		frame();
		expect(ran).toEqual(['render']);
		expect(remove).toHaveBeenCalledWith('focus', add.mock.calls[0][1]);
	});

	it('takes its listener off window when the event gets there', async () => {
		const add = vi.spyOn(globalThis, 'addEventListener');
		const remove = vi.spyOn(globalThis, 'removeEventListener');
		vi.stubGlobal('event', new Event('click'));
		scheduler.schedule(job('render'));
		await endOfTask();
		const listener = add.mock.calls.find(([type]) => type === 'click')[1];
		window.dispatchEvent(new Event('click'));
		expect(ran).toEqual(['render']);
		expect(remove).toHaveBeenCalledWith('click', listener);
		window.dispatchEvent(new Event('click'));
		expect(ran).toEqual(['render']);
	});

	it('holds a job scheduled inside an event that script dispatched until the frame', async () => {
		// button.click() from a timer or a test: over before the task ends
		vi.stubGlobal('event', new Event('click'));
		scheduler.schedule(job('in the handler'));
		vi.stubGlobal('event', undefined);
		// the same task, after the dispatch returned: it must not pass the first job
		scheduler.schedule(job('after the dispatch'));
		await endOfTask();
		expect(ran).toEqual([]);
		frame();
		expect(ran).toEqual(['in the handler', 'after the dispatch']);
	});
});

describe('schedule() without a frame (D63)', () => {
	it('uses timers, never requestAnimationFrame, in a hidden tab', async () => {
		vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
		const raf = vi.fn();
		vi.stubGlobal('requestAnimationFrame', raf);
		scheduler.schedule(job('a'));
		await endOfTask();
		scheduler.schedule(job('b'));
		await endOfTask();
		expect(ran).toEqual(['a']);
		vi.advanceTimersByTime(0);
		expect(ran).toEqual(['a', 'b']);
		expect(raf).not.toHaveBeenCalled();
	});

	it('runs on the 220ms timer when the tab hides before the frame', async () => {
		scheduler.schedule(job('a'));
		await endOfTask();
		scheduler.schedule(job('b')); // visible: a frame is asked for, and never comes
		vi.advanceTimersByTime(219);
		expect(ran).toEqual(['a']);
		vi.advanceTimersByTime(1);
		expect(ran).toEqual(['a', 'b']);
		// the late frame does nothing, and every fallback timer has been cleared
		frame();
		vi.runAllTimers();
		frame();
		expect(ran).toEqual(['a', 'b']);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('clears the fallback timer when the frame comes first', async () => {
		scheduler.schedule(job('a'));
		await endOfTask();
		scheduler.schedule(job('b'));
		frame();
		expect(ran).toEqual(['a', 'b']);
		frame(); // the quiet frame that opens the gate
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe('tick() and scheduled() (D185, D188)', () => {
	it('resolves once no job is waiting, the ones a job schedules included', async () => {
		let done = false;
		scheduler.schedule(job('a', () => scheduler.schedule(job('b'))));
		scheduler.tick().then(() => (done = true));
		await endOfTask();
		await endOfTask();
		expect(ran).toEqual(['a']);
		expect(done).toBe(false);
		expect(scheduler.scheduled()).toBe(1);
		frame();
		await endOfTask();
		await endOfTask();
		expect(done).toBe(true);
		expect(scheduler.scheduled()).toBe(0);
	});

	it('releases the count of a job that throws, and still runs the next one', async () => {
		scheduler.schedule(job('first'));
		await endOfTask();
		scheduler.schedule(() => {
			throw new Error('job failed');
		});
		scheduler.schedule(job('next'));
		expect(scheduler.scheduled()).toBe(2);
		// the frame: the gate's own check, then one callback per job
		const [gate, failing, next] = frames.splice(0);
		gate();
		expect(failing).toThrow('job failed');
		next();
		expect(ran).toEqual(['first', 'next']);
		expect(scheduler.scheduled()).toBe(0);
	});
});
