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
