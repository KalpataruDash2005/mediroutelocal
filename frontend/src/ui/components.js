import { detailLines } from '../api/errors.js';
import { h } from '../lib/dom.js';
import { formatTime } from '../utils/format.js';

export const INPUT =
  'w-full rounded border border-border-strong bg-surface px-3 py-2 text-body-sm text-text-main focus:border-primary focus-visible:ring-2 focus-visible:ring-primary focus:outline-none';
export const CARD = 'bg-surface border border-border rounded-md p-5 shadow-sm flex flex-col gap-3';
export const HEADING = 'font-headline text-headline-md text-text-main';
export const MUTED = 'text-body-sm text-text-secondary';

export const TONES = {
  good: 'bg-success-container text-on-success-container',
  warn: 'bg-warning-container text-on-warning-container',
  bad: 'bg-critical-container text-on-critical-container',
  muted: 'bg-neutral-container text-on-neutral-container'
};

const BUTTONS = {
  primary:
    'bg-primary text-on-primary hover:bg-primary-dark hover:text-on-primary-dark disabled:opacity-50',
  plain:
    'border border-border-strong bg-surface text-text-main hover:bg-surface-subtle disabled:opacity-50',
  link: 'text-text-main underline !px-0 !py-0 disabled:opacity-50'
};

export const badge = (text, tone = 'muted') =>
  h(
    'span',
    { class: `inline-block px-2.5 py-0.5 rounded-full text-label-sm ${TONES[tone]}` },
    text
  );

/** Without an onclick the button submits its form. */
export const button = (text, onclick, { variant = 'plain', ...attributes } = {}) =>
  h(
    'button',
    {
      type: onclick ? 'button' : 'submit',
      class: `px-3.5 py-2 rounded text-title-sm ${BUTTONS[variant]}`,
      onclick,
      ...attributes
    },
    text
  );

export const field = (label, control) =>
  h(
    'label',
    { class: 'flex flex-col gap-1.5' },
    h('span', { class: 'text-label-md text-text-main' }, label),
    control
  );

export const select = (attributes, options) =>
  h(
    'select',
    { class: INPUT, ...attributes },
    options.map(([value, text]) => h('option', { value }, text))
  );

export const loading = (text = 'Loading…') => h('p', { class: MUTED, role: 'status' }, text);
export const empty = (text) => h('p', { class: MUTED }, text);

export function errorBox(error) {
  return h(
    'div',
    { class: `px-3 py-2 rounded text-body-sm ${TONES.bad}`, role: 'alert' },
    h('p', null, error.message),
    detailLines(error.details).map((line) => h('p', null, line))
  );
}

export const staleWarning = (loadedAt) =>
  h('p', { class: MUTED }, `Showing data last loaded ${formatTime(loadedAt.toISOString())}.`);

/** Shows a short result message in a fixed slot. */
export function showMessage(slot, text, tone = 'good') {
  slot.textContent = text;
  slot.className = `text-body-sm px-3 py-2 rounded ${TONES[tone]}`;
}

/** A poll may have re-rendered the region meanwhile: find the slot now on the page. */
function liveSlot(slot) {
  if (!slot || slot.isConnected) return slot;
  const key = slot.dataset?.key;
  return key ? document.querySelector(`[data-key="${CSS.escape(key)}"]`) : null;
}

/** Runs a user action with the trigger disabled, reporting failures in `slot`. */
export async function runAction(trigger, slot, action) {
  if (trigger) trigger.disabled = true;
  slot?.replaceChildren();
  try {
    await action();
  } catch (error) {
    const live = liveSlot(slot);
    if (live) live.replaceChildren(errorBox(error));
    else if (slot) window.alert(error.message);
  } finally {
    if (trigger) trigger.disabled = false;
  }
}

/** A checkbox whose initial state counts as "unchanged" when a region is re-rendered. */
export function checkbox(checked, attributes = {}) {
  const input = h('input', {
    type: 'checkbox',
    class: 'rounded border-border-strong text-primary focus:ring-primary',
    ...attributes
  });
  input.defaultChecked = checked;
  return input;
}

export const errorSlot = (key) => h('div', { 'data-key': key, 'data-error': true });
