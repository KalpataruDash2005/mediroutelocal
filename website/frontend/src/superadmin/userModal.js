import { get, post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import { INPUT } from '../ui/components.js';

const byId = (id) => document.getElementById(id);

/** The Add User / Unit dialog. */
export function mountUserModal(onCreated) {
  const modal = byId('add-user-modal');
  const form = byId('user-form');
  const result = byId('invite-result');
  const create = byId('btn-create');
  const error = form.querySelector('[data-error]');
  const role = form.elements.role;

  const showError = (message) => {
    error.textContent = message;
    error.classList.toggle('hidden', !message);
  };

  function applyRole() {
    const unit = role.value === 'unit';
    const driver = role.value === 'ambulance_operator';
    const groups = { account: !unit, driver, 'new-unit': unit };
    for (const [name, visible] of Object.entries(groups)) {
      const group = form.querySelector(`[data-for="${name}"]`);
      group.classList.toggle('hidden', !visible);
      for (const control of group.querySelectorAll('input, select')) {
        control.disabled = !visible;
        control.required = visible;
      }
    }
    create.textContent = unit ? 'Add Unit' : 'Create Account';
  }

  const dismiss = modal.querySelector('button[data-close]:not([aria-label])');

  async function open() {
    dismiss.textContent = 'Cancel';
    form.reset();
    showError('');
    form.classList.remove('hidden');
    result.classList.add('hidden');
    result.classList.remove('flex');
    create.classList.remove('hidden');
    applyRole();
    modal.classList.remove('hidden');
    role.focus();
    try {
      const ambulances = await get(paths.ambulances);
      form.elements.ambulanceId.replaceChildren(
        h('option', { value: '' }, ambulances.length ? 'Choose an ambulance' : 'Add a unit first'),
        ...ambulances.map((a) => h('option', { value: a.id }, `${a.callSign} · ${a.vehicleType}`))
      );
    } catch (failure) {
      showError(failure.message);
    }
  }

  const close = () => {
    modal.classList.add('hidden');
    result.replaceChildren();
    byId('btn-add-user').focus();
  };

  function showInvite(email, token) {
    const link = h('input', {
      class: `${INPUT} font-mono`,
      readonly: true,
      value: `${window.location.origin}/#invite=${encodeURIComponent(token)}`,
      'aria-label': 'One-time invite link'
    });
    link.addEventListener('focus', () => link.select());
    result.replaceChildren(
      h('p', { class: 'font-medium' }, `Account created for ${email}.`),
      h(
        'p',
        null,
        'Simulated delivery: no email is sent. Give this one-time link to the user yourself. It is shown only now.'
      ),
      link
    );
    form.classList.add('hidden');
    create.classList.add('hidden');
    dismiss.textContent = 'Close';
    result.classList.remove('hidden');
    result.classList.add('flex');
    link.focus();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError('');
    create.disabled = true;
    const data = Object.fromEntries(new FormData(form));
    try {
      if (data.role === 'unit') {
        await post(paths.ambulances, {
          callSign: data.callSign.trim(),
          vehicleType: data.vehicleType.trim()
        });
        close();
      } else {
        const { inviteToken } = await post(paths.invite, {
          email: data.email.trim(),
          fullName: data.fullName.trim(),
          role: data.role,
          ...(data.role === 'ambulance_operator' && { ambulanceId: data.ambulanceId })
        });
        showInvite(data.email.trim(), inviteToken);
      }
      onCreated();
    } catch (failure) {
      showError([failure.message, ...(failure.details ?? []).map((d) => d.message)].join(' '));
    } finally {
      create.disabled = false;
    }
  });
  role.addEventListener('change', applyRole);
  byId('btn-add-user').addEventListener('click', open);
  modal
    .querySelectorAll('[data-close]')
    .forEach((element) => element.addEventListener('click', close));
  modal.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
}
