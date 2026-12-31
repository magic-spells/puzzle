/**
 * devfields — typed text across a dev reload or a template swap (D209, D57).
 *
 * The text in a form control that no `value` or `checked` binding owns lives only
 * in the DOM, so view state cannot bring it back when the control is made again.
 * This reads such controls beforehand and refills their counterparts afterwards.
 * Nothing is dispatched: the page looks as it did, and no handler runs.
 *
 * Development only, reached through devstate.js.
 */

/** @typedef {HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement} Control */
/** @typedef {string | boolean | string[]} FieldValue a checkbox's state, the values a select has chosen, or text */

/**
 * One control as it was. `value` is absent when nobody changed it; `held` is what
 * it showed either way.
 * @typedef {{ key: string, value?: FieldValue, held?: FieldValue, el?: Control, selection?: [number, number] | null, focused?: boolean }} Field
 */

const SKIPPED = new Set(['hidden', 'file', 'button', 'submit', 'reset', 'image']);

/** Controls whose `value`, and whose `checked`, the template writes. */
/** @type {WeakSet<Element>} */
const boundValue = new WeakSet();
/** @type {WeakSet<Element>} */
const boundChecked = new WeakSet();

/** Inputs that have been a password field, even if the page shows the text now. */
/** @type {WeakSet<Element>} */
const passwords = new WeakSet();

/** @param {Element} el @param {string} name the property the template wrote @param {boolean} [bound] */
export function noteBoundField(el, name, bound = true) {
	const set = name === 'value' ? boundValue : name === 'checked' ? boundChecked : null;
	if (bound) set?.add(el);
	else set?.delete(el);
}

/** @param {Element} el whose `type` the template wrote */
export function noteFieldType(el) {
	if (/** @type {Control} */ (el).type === 'password') passwords.add(el);
}

const PRIVATE_AUTOCOMPLETE = /(^|\s)(cc-\S+|one-time-code|(current|new)-password)(\s|$)/i;
const PRIVATE_NAME =
	/pass(word|code|phrase)|pwd|card.?(number|num|no)\b|cc.?(number|num|exp|csc|cvc)|\bcv[cv]2?\b|security.?code|one.?time|\b(otp|pin|ssn)\b|secret|token/i;

/**
 * Whether a control may hold something that must not be written to storage. A
 * wrong yes loses a little typed text, so names count too.
 * @param {Control} el
 */
function isPrivate(el) {
	if (el.type === 'password' || passwords.has(el)) return true;
	if (PRIVATE_AUTOCOMPLETE.test(el.getAttribute('autocomplete') ?? '')) return true;
	return ['id', 'name', 'placeholder', 'aria-label'].some((name) =>
		PRIVATE_NAME.test((el.getAttribute(name) ?? '').replace(/([a-z])([A-Z])|_/g, '$1 $2'))
	);
}

/** @returns {Control[]} */
function controls() {
	return /** @type {Control[]} */ ([...document.querySelectorAll('input, textarea, select')]).filter(
		(el) => !SKIPPED.has(el.type)
	);
}

/**
 * What identifies a control in the page. Two that share a key are told apart by
 * their order.
 * @param {Control} el
 */
function keyOf(el) {
	const named = ['id', 'name', 'placeholder', 'aria-label'].map((name) => el.getAttribute(name));
	return JSON.stringify([el.localName, el.type, ...named]);
}

/** @param {Control} el */
const isToggle = (el) => el.type === 'checkbox' || el.type === 'radio';

/** Whether the template owns what the user can change here. A checkbox's `value` is only its name in a form. */
/** @param {Control} el */
const isBound = (el) => (isToggle(el) ? boundChecked : boundValue).has(el);

/** @param {Control} el @returns {FieldValue} */
function read(el) {
	if (el.localName === 'select')
		return [.../** @type {HTMLSelectElement} */ (el).selectedOptions].map((option) => option.value);
	return isToggle(el) ? /** @type {HTMLInputElement} */ (el).checked : el.value;
}

/** @param {Control} el @returns {FieldValue} the content it has when nobody touches it */
function untouched(el) {
	if (el.localName === 'select') {
		const select = /** @type {HTMLSelectElement} */ (el);
		const options = [...select.options];
		let initial = options.filter((option) => option.defaultSelected);
		if (!select.multiple) {
			if (initial.length === 0 && select.size <= 1)
				initial = options.filter((option) => !option.matches(':disabled')).slice(0, 1);
			initial = initial.slice(-1);
		}
		return initial.map((option) => option.value);
	}
	const input = /** @type {HTMLInputElement} */ (el);
	return isToggle(el) ? input.defaultChecked : input.defaultValue;
}

/** @param {Control} el @param {FieldValue} value */
function write(el, value) {
	if (Array.isArray(value)) {
		// By value, since an edit can reorder the options. A choice that is gone
		// leaves the select as it is.
		const options = [.../** @type {HTMLSelectElement} */ (el).options];
		const chosen = value.map((one) => options.find((option) => option.value === one));
		if (chosen.includes(undefined)) return;
		for (const option of options) option.selected = chosen.includes(option);
	} else if (typeof value === 'boolean') {
		/** @type {HTMLInputElement} */ (el).checked = value;
	} else {
		el.value = value;
	}
}

/** @param {FieldValue | undefined} a @param {FieldValue | undefined} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** @returns {Field[]} every control on the page, in document order */
export function readFields() {
	return controls().map((el) => {
		const held = read(el);
		/** @type {Field} */
		const field = { key: keyOf(el), el, held };
		if (!isBound(el) && !same(held, untouched(el))) field.value = held;
		if (el === document.activeElement) {
			field.focused = true;
			const { selectionStart, selectionEnd } = /** @type {HTMLInputElement} */ (el);
			field.selection = selectionStart == null ? null : [selectionStart, selectionEnd ?? selectionStart];
		}
		return field;
	});
}

/** @returns {Field[]} the same, for storage: no elements, and nothing private */
export function readStoredFields() {
	return readFields().map(({ key, value, el }) => (el && isPrivate(el) ? { key } : { key, value }));
}

/**
 * Put back what the page's controls held. A control still on the page keeps its
 * own content. The others are matched by key and order, and only when as many of
 * that key were made as went away: text in the wrong field is worse than none.
 * Content the new code has set itself stays.
 *
 * @param {Field[]} before
 */
export function restoreFields(before) {
	/** @type {Map<Control, Field>} */
	const old = new Map();
	for (const field of before) if (field.el) old.set(field.el, field);

	/** @type {Set<Field>} */
	const kept = new Set();
	/** @type {{ el: Control, key: string }[]} */
	const made = [];
	for (const el of controls()) {
		const key = keyOf(el);
		const was = old.get(el);
		if (was?.key !== key) {
			made.push({ el, key });
			continue;
		}
		kept.add(was);
		// The diff may have rewritten a select's options under its choice.
		if (el.localName === 'select' && was.value !== undefined && !isBound(el)) write(el, was.value);
		if (was.focused) focus(el, was);
	}

	const gone = before.filter((field) => !kept.has(field));
	for (const key of new Set(made.map((field) => field.key))) {
		const from = gone.filter((field) => field.key === key);
		const to = made.filter((field) => field.key === key);
		to.forEach(({ el }, i) => {
			const was = from.length === to.length ? from[i] : undefined;
			if (!isBound(el)) {
				// The diff can reuse a control that was another field's, with its text.
				const reused = old.get(el);
				if (reused && same(read(el), reused.held)) write(el, untouched(el));
				if (was?.value !== undefined && same(read(el), untouched(el))) write(el, was.value);
			}
			if (was?.focused) focus(el, was);
		});
	}
}

/** @param {Control} el @param {Field} was */
function focus(el, was) {
	if (el === document.activeElement) return;
	el.focus({ preventScroll: true });
	if (was.selection) /** @type {HTMLInputElement} */ (el).setSelectionRange(...was.selection);
}
