// Small DOM helpers. All text goes in through text nodes, never innerHTML, so API data
// cannot inject markup.
const PROPERTIES = new Set(['checked', 'disabled', 'required', 'readOnly', 'open', 'noValidate']);

export function h(tag, attributes, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (PROPERTIES.has(name)) element[name] = value;
    else element.setAttribute(name, value === true ? '' : value);
  }
  append(element, children);
  return element;
}

export function append(parent, children) {
  for (const child of [children].flat(Infinity)) {
    if (child !== undefined && child !== null && child !== false && child !== '') {
      parent.append(child);
    }
  }
}

export const link = (to, text, attributes = {}) =>
  h('a', { href: to, 'data-link': true, ...attributes }, text);

function isDirty(control) {
  if (control.type === 'checkbox') return control.checked !== control.defaultChecked;
  if (control.tagName === 'SELECT') {
    const initial = [...control.options].findIndex((option) => option.defaultSelected);
    return control.selectedIndex !== Math.max(initial, 0);
  }
  return control.value !== control.defaultValue;
}

/** Marks current values as saved, so a later re-render takes the server's values. */
export function markClean(form) {
  for (const control of form.querySelectorAll('input, textarea')) {
    if (control.type === 'checkbox') control.defaultChecked = control.checked;
    else control.defaultValue = control.value;
  }
  for (const select of form.querySelectorAll('select')) {
    for (const option of select.options) option.defaultSelected = option.selected;
  }
}

/**
 * Replaces a region's content while keeping what the user was doing: unsaved field values,
 * open <details>, form errors and focus. Elements are matched by data-key.
 */
export function replaceContent(region, content) {
  const keyed = () => [...region.querySelectorAll('[data-key]')];
  const before = keyed();
  const focused = region.contains(document.activeElement) ? document.activeElement : null;
  region.replaceChildren();
  append(region, content);
  const after = new Map(keyed().map((element) => [element.dataset.key, element]));

  for (const old of before) {
    const next = after.get(old.dataset.key);
    if (!next) continue;
    if (old.tagName === 'DETAILS') next.open = old.open;
    else if ('error' in old.dataset) next.append(...old.childNodes);
    else if (old.matches('input, select, textarea') && isDirty(old)) {
      if (old.type === 'checkbox') next.checked = old.checked;
      else next.value = old.value;
    }
    if (old === focused) next.focus();
  }
}
