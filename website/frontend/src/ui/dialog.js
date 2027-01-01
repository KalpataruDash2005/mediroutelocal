import { h } from '../lib/dom.js';
import { INPUT, button, field } from './components.js';

/** Explicit confirmation. Resolves to {reason} when confirmed, or null when cancelled. */
export function confirmDialog({ title, message, confirmLabel, reasonLabel, reasonRequired }) {
  return new Promise((resolve) => {
    const reason =
      reasonLabel && h('textarea', { class: INPUT, rows: 3, required: reasonRequired });
    let result = null;
    const form = h(
      'form',
      { class: 'flex flex-col gap-3' },
      h('h2', { class: 'font-headline text-headline-md' }, title),
      h('p', { class: 'text-body-sm' }, message),
      reason && field(reasonLabel, reason),
      h(
        'div',
        { class: 'flex justify-end gap-2.5' },
        button('Cancel', () => dialog.close()),
        button(confirmLabel, null, { variant: 'primary' })
      )
    );
    const dialog = h(
      'dialog',
      { class: 'rounded-md border border-border shadow-xl p-6 w-full max-w-md' },
      form
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = reason?.value.trim() ?? '';
      if (reasonRequired && !text) {
        reason.value = '';
        reason.reportValidity();
        return;
      }
      result = { reason: text };
      dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
