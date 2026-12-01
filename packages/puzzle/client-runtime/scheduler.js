// D63: the scheduler shared by store flushes, view renders and app.idle().
//
// frame(run) waits for the next frame. Chrome suspends rAF in hidden tabs, so a
// hidden tab (or a runtime without rAF) takes a timer directly; a visible one
// also arms a 220ms fallback in case the tab hides before the frame. Whichever
// fires first runs `run`; the other does nothing. Returns the function that
// runs it, for a caller with one more way to get there.
/** @param {() => void} run */
export function frame(run) {
	let done = 0;
	const go = () => done++ || (clearTimeout(timer), run());
	const visible = !(typeof document !== 'undefined' && document.hidden) && typeof requestAnimationFrame === 'function';
	const timer = setTimeout(go, visible ? 220 : 0);
	if (visible) requestAnimationFrame(go);
	return go;
}

// Jobs still waiting to run, and the tick() callers waiting for none.
let pending = 0;
/** @type {(() => void)[]} */
const waiters = [];
// Whether a job has started since the last frame that found none waiting: the
// jobs scheduled from then on wait for the frame. And whether one of the jobs
// that came before it was scheduled while an event was being dispatched.
let shut = false;
let inside = false;
const reopen = () => (pending ? frame(reopen) : (shut = inside = false));

/**
 * Run render work that tick() observes (D188): a store flush or a view render.
 * A job scheduled when nothing has run since the last frame runs as soon as
 * the code that scheduled it is done, so a click renders in its own task.
 * Every job scheduled after the first of those starts waits for the frame, so
 * later writes still batch and no job is passed by one scheduled after it. A
 * job queued by a running job keeps the count above zero.
 * @param {() => void} job
 */
export function schedule(job) {
	pending++;
	const run = () => {
		try {
			job();
		} finally {
			if (!--pending) for (const resolve of waiters.splice(0)) resolve();
		}
	};
	if (shut) {
		frame(run);
		return;
	}
	inside ||= !!globalThis.event;
	queueMicrotask(() => {
		if (!shut) frame(reopen);
		shut = true;
		// A browser runs microtasks between two listeners of one event, and a
		// render there would change the listeners the event has yet to reach. So
		// while an event is being dispatched the job runs when the event gets to
		// window, after them all; the frame takes an event that never gets there.
		const event = globalThis.event;
		if (event) {
			const go = frame(() => (removeEventListener(event.type, go), run()));
			addEventListener(event.type, go);
		}
		// An event that script dispatched has ended by now, and the code that
		// dispatched it may be a listener of another event: the frame takes it.
		else if (inside) frame(run);
		else run();
	});
}

/** How many scheduled store flushes and view renders are still pending (D185). */
export const scheduled = () => pending;

/** Resolve once no scheduled store flush or view render is pending (D188). */
export async function tick() {
	while (pending) await new Promise((resolve) => waiters.push(/** @type {() => void} */ (resolve)));
}
