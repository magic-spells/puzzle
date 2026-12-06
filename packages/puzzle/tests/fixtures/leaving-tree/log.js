// What the leaving-tree fixtures record for the test: every component instance
// they create, in order, and each outside click a row heard. While the test
// sets `hold.until` to a promise, a Card's data() waits for it.
export const made = [];
export const heard = [];
export const hold = { until: null };
