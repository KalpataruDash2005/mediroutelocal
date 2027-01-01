import { get, post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import { POLL_MS } from '../lib/page.js';
import { badge, button, empty, errorBox, errorSlot, runAction } from '../ui/components.js';
import { confirmDialog } from '../ui/dialog.js';
import { cardBadge, describeAvailability } from '../utils/availability.js';
import { can } from '../utils/roles.js';
import { mountHospitalForm } from './hospitalForm.js';
import { tracked } from './sync.js';

const byId = (id) => document.getElementById(id);

export function mountHospitals(page, user, { editId } = {}) {
  let catalog = [];
  let facilities = [];
  let pendingEdit = editId;
  const form = mountHospitalForm(
    user,
    () => catalog,
    () => reload()
  );

  get(paths.capabilities)
    .then((list) => {
      catalog = list;
      form.catalogLoaded();
    })
    .catch((error) => byId('capability-options').replaceChildren(errorBox(error)));

  async function markDivert(trigger, facility, slot) {
    const answer = await confirmDialog({
      title: 'Mark divert',
      message: `Report ${facility.name} as not accepting patients?`,
      confirmLabel: 'Mark Divert'
    });
    if (!answer) return;
    await runAction(trigger, slot, async () => {
      await post(paths.facilityStatus(facility.id), {
        status: 'not_accepting',
        source: 'Paramedic portal'
      });
      await reload();
    });
  }

  function card(facility) {
    const state = cardBadge(facility.availability);
    const slot = errorSlot(`hospital-${facility.id}`);
    const divertable =
      facility.availability.state === 'fresh' && facility.availability.status !== 'not_accepting';
    const offered = facility.capabilities.filter((c) => c.status === 'available');
    return h(
      'article',
      { class: 'bg-surface border border-border rounded-md p-5 shadow-sm flex flex-col gap-3' },
      h(
        'div',
        { class: 'flex flex-wrap items-start justify-between gap-2' },
        h(
          'div',
          null,
          h('h3', { class: 'font-headline text-headline-md text-text-main' }, facility.name),
          h(
            'p',
            { class: 'text-body-sm text-text-secondary' },
            `${facility.address} · ${facility.contactPhone}`
          )
        ),
        h(
          'p',
          { class: 'flex flex-wrap gap-2' },
          facility.isSynthetic && badge('Synthetic', 'warn'),
          !facility.isActive && badge('Inactive', 'bad'),
          badge(state.text, state.tone)
        )
      ),
      h(
        'p',
        { class: 'flex flex-wrap gap-1.5' },
        offered.length
          ? offered.map((c) => badge(c.label))
          : h('span', { class: 'text-body-sm text-text-secondary' }, 'No facilities recorded.')
      ),
      h(
        'p',
        { class: 'text-body-sm text-text-secondary' },
        describeAvailability(facility.availability).origin
      ),
      slot,
      h(
        'div',
        { class: 'flex gap-2 justify-end' },
        can(user, 'facility:manage') && button('Edit', () => form.edit(facility)),
        can(user, 'facility:report') &&
          divertable &&
          button('Mark Divert', (event) => markDivert(event.currentTarget, facility, slot)),
        can(user, 'facility:manage') &&
          !divertable &&
          button('Update Status', () => {
            form.edit(facility);
            byId('h-status').focus();
          })
      )
    );
  }

  const list = byId('hosp-list');
  function draw() {
    const needle = byId('hosp-filter').value.trim().toLowerCase();
    const shown = facilities.filter((f) =>
      [
        f.name,
        f.address,
        ...f.capabilities.filter((c) => c.status === 'available').map((c) => c.label)
      ]
        .join(' ')
        .toLowerCase()
        .includes(needle)
    );
    byId('hosp-count').textContent = facilities.length;
    list.replaceChildren(
      ...(shown.length
        ? shown.map(card)
        : [
            empty(
              facilities.length ? 'Nothing matches the filter.' : 'No hospitals registered yet.'
            )
          ])
    );
  }

  const region = page.live(
    tracked(() => get(paths.facilities)),
    (data) => {
      facilities = data;
      queueMicrotask(() => {
        draw();
        const target = pendingEdit && facilities.find((f) => f.id === pendingEdit);
        if (target && catalog.length) {
          pendingEdit = null;
          form.edit(target);
        }
      });
      return [];
    },
    { interval: POLL_MS }
  );
  const reload = region.reload;
  list.before(region.element);
  byId('hosp-filter').addEventListener('input', draw);
  return () => form.resize();
}
