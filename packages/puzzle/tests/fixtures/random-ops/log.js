// The one sink every random-ops fixture's handlers write to. The test fires
// every listener on a page and reads back exactly what each one received.
export const fired = [];
export const record = (name) => (...args) => {
	fired.push([name, ...args]);
};
