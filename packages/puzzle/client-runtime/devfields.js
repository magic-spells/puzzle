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
/** @typedef {string | boolean | boolean[]} FieldValue a checkbox's state, a select's options, or text */

/**
 * One control as it was. `value` is absent when nobody changed it.
 * @typedef {{ key: string, value?: FieldValue, el?: Control, selection?: [number, number] | null, focused?: boolean }} Field
 */

const SKIPPED = new Set(['hidden', 'file', 'button', 'submit', 'reset', 'image']);

/** Controls whose `value`, and whose `checked`, the template writes. */
/** @type {WeakSet<Element>} */
const boundValue = new WeakSet();
/** @type {WeakSet<Element>} */
const boundChecked = new WeakSet();

/** @param {Element} el @param {string} name the property the template wrote */
export function noteBoundField(el, name) {
	if (name === 'value') boundValue.add(el);
	else if (name === 'checked') boundChecked.add(el);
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
		return [.../** @type {HTMLSelectElement} */ (el).options].map((option) => option.selected);
	return isToggle(el) ? /** @type {HTMLInputElement} */ (el).checked : el.value;
}

/** @param {Control} el @returns {FieldValue} the content it has when nobody touches it */
function untouched(el) {
	if (el.localName === 'select') {
		const select = /** @type {HTMLSelectElement} */ (el);
		const initial = [...select.options].map((option) => option.defaultSelected);
		if (!select.multiple && initial.length > 0 && !initial.includes(true)) initial[0] = true;
		return initial;
	}
	const input = /** @type {HTMLInputElement} */ (el);
	return isToggle(el) ? input.defaultChecked : input.defaultValue;
}

/** @param {Control} el @param {FieldValue} value */
function write(el, value) {
	if (Array.isArray(value)) {
		const { options } = /** @type {HTMLSelectElement} */ (el);
		// Another list of options is another question.
		if (options.length === value.length) value.forEach((on, i) => (options[i].selected = on));
	} else if (typeof value === 'boolean') {
		/** @type {HTMLInputElement} */ (el).checked = value;
	} else {
		el.value = value;
	}
}

/** @param {FieldValue} a @param {FieldValue} b */
const same = (a, b) => String(a) === String(b);

/** @returns {Field[]} every control on the page, in document order */
export function readFields() {
	return controls().map((el) => {
		/** @type {Field} */
		const field = { key: keyOf(el), el };
		const value = read(el);
		if (!isBound(el) && !same(value, untouched(el))) field.value = value;
		if (el === document.activeElement) {
			field.focused = true;
			const { selectionStart, selectionEnd } = /** @type {HTMLInputElement} */ (el);
			field.selection = selectionStart == null ? null : [selectionStart, selectionEnd ?? selectionStart];
		}
		return field;
	});
}

/** @returns {Field[]} the same, for storage: no elements, and no passwords */
export function readStoredFields() {
	return readFields().map(({ key, value, el }) => (el?.type === 'password' ? { key } : { key, value }));
}

/**
 * Put back what the page's controls held. A control is matched by its key, and
 * only when the page has as many of that key as before: text in the wrong field
 * is worse than none.
 *
 * @param {Field[]} before
 */
export function restoreFields(before) {
	const now = controls().map((el) => ({ el, key: keyOf(el) }));
	/** @type {Map<Control, string>} */
	const oldKeys = new Map();
	for (const { el, key } of before) if (el) oldKeys.set(el, key);
	for (const key of new Set(now.map((field) => field.key))) {
		const was = before.filter((field) => field.key === key);
		const is = now.filter((field) => field.key === key);
		is.forEach(({ el }, i) => {
			const old = was.length === is.length ? was[i] : undefined;
			if (old?.el === el) return; // the same element, still holding its text
			if (!isBound(el)) {
				if (old?.value !== undefined) write(el, old.value);
				// The diff reused a control that was another field's.
				else if (oldKeys.has(el) && oldKeys.get(el) !== key) write(el, untouched(el));
			}
			if (old?.focused) {
				el.focus({ preventScroll: true });
				if (old.selection) /** @type {HTMLInputElement} */ (el).setSelectionRange(...old.selection);
			}
		});
	}
}
