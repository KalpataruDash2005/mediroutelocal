import { get, patch, post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import { createPage, POLL_MS } from '../lib/page.js';
import { boot } from '../ui/boot.js';
import { badge, button, empty, showMessage } from '../ui/components.js';
import { confirmDialog } from '../ui/dialog.js';
import { cardBadge } from '../utils/availability.js';
import { PAGE_LABELS, ROLE_LABELS } from '../utils/roles.js';
import { mountHealth } from './health.js';
import { mountUserModal } from './userModal.js';

const byId = (id) => document.getElementById(id);
const ACTIVE = 'bg-primary text-on-primary';
const IDLE = 'bg-surface-subtle text-text-secondary border border-border hover:text-text-main';
const STATUS_TONE = { active: 'good', invited: 'warn', disabled: 'bad' };

const cell = (...children) => h('td', { class: 'px-4 py-3 text-body-sm' }, ...children);
const controlCell = (...children) =>
  h('td', { class: 'px-4 py-3 text-body-sm text-right' }, ...children);
const fullRow = (span, content) =>
  h('tr', null, h('td', { class: 'px-4 py-4', colspan: span }, content));

boot('/superadmin.html', (me) => {
  let data = null;
  const page = createPage();
  const status = h('div', { class: 'px-5' });
  byId('tab-users').before(status);
  const message = byId('admin-message');

  async function setStatus(user, next) {
    const answer = await confirmDialog({
      title: next === 'disabled' ? 'Suspend access' : 'Restore access',
      message:
        next === 'disabled'
          ? `Suspend ${user.fullName}? Their sessions end immediately.`
          : `Restore access for ${user.fullName}?`,
      confirmLabel: next === 'disabled' ? 'Suspend' : 'Restore'
    });
    if (!answer) return;
    try {
      await patch(paths.user(user.id), { status: next });
      showMessage(message, `${user.fullName} ${next === 'disabled' ? 'suspended' : 'restored'}.`);
      await reload();
    } catch (error) {
      showMessage(message, error.message, 'bad');
    }
  }

  async function reinvite(user) {
    try {
      const { inviteToken } = await post(paths.reinvite(user.id), {});
      const link = `${window.location.origin}/#invite=${encodeURIComponent(inviteToken)}`;
      showMessage(message, `New one-time link for ${user.email}. It is shown only now: `);
      message.append(
        h('input', {
          class: 'w-full mt-1 font-mono text-text-main',
          readonly: true,
          value: link,
          'aria-label': 'One-time invite link'
        })
      );
    } catch (error) {
      showMessage(message, error.message, 'bad');
    }
  }

  function userControl(user) {
    if (user.id === me.id) return h('span', { class: 'text-text-secondary' }, 'You');
    if (user.status === 'invited') return button('New invite link', () => reinvite(user));
    return user.status === 'disabled'
      ? button('Restore', () => setStatus(user, 'active'))
      : button('Suspend', () => setStatus(user, 'disabled'));
  }

  function userRows(needle) {
    const units = new Map(data.ambulances.map((a) => [a.id, a]));
    const driven = new Set(data.users.map((u) => u.ambulanceId).filter(Boolean));
    const rows = data.users.map((user) => {
      const unit = units.get(user.ambulanceId)?.callSign;
      const role = ROLE_LABELS[user.role] ?? user.role;
      return {
        text: [user.fullName, user.email, unit, role].join(' '),
        element: h(
          'tr',
          null,
          cell(
            h(
              'span',
              { class: 'block font-medium' },
              unit ? `${user.fullName} · ${unit}` : user.fullName
            ),
            h('span', { class: 'block text-text-secondary' }, user.email)
          ),
          cell(role),
          cell(PAGE_LABELS[user.role] ?? 'No screen (API only)'),
          cell(badge(user.status, STATUS_TONE[user.status])),
          controlCell(userControl(user))
        )
      };
    });
    for (const unit of data.ambulances.filter((a) => !driven.has(a.id))) {
      rows.push({
        text: `${unit.callSign} ${unit.vehicleType} ambulance unit`,
        element: h(
          'tr',
          null,
          cell(h('span', { class: 'block font-medium' }, unit.callSign), unit.vehicleType),
          cell('Ambulance unit'),
          cell('No account'),
          cell(badge(unit.status.replaceAll('_', ' '))),
          controlCell('—')
        )
      });
    }
    return filtered(rows, needle, 5, 'No users match.');
  }

  function hospitalRows(needle) {
    const rows = data.facilities.map((facility) => {
      const offered = facility.capabilities
        .filter((c) => c.status === 'available')
        .map((c) => c.label)
        .join(', ');
      const state = cardBadge(facility.availability);
      return {
        text: `${facility.name} ${facility.address} ${offered}`,
        element: h(
          'tr',
          null,
          cell(
            h('span', { class: 'block font-medium' }, facility.name),
            h('span', { class: 'block text-text-secondary' }, facility.address)
          ),
          cell(offered || 'None recorded'),
          cell(badge(state.text, state.tone)),
          controlCell(
            h('a', { class: 'underline', href: `/paramedic.html#hospitals/${facility.id}` }, 'Edit')
          )
        )
      };
    });
    return filtered(rows, needle, 4, 'No hospitals match.');
  }

  function filtered(rows, needle, span, none) {
    const shown = rows.filter((row) => row.text.toLowerCase().includes(needle));
    return shown.length ? shown.map((row) => row.element) : [fullRow(span, empty(none))];
  }

  function drawTables() {
    if (!data) return;
    const needle = byId('sa-search').value.trim().toLowerCase();
    byId('user-rows').replaceChildren(...userRows(needle));
    byId('hospital-rows').replaceChildren(...hospitalRows(needle));
  }

  function drawKpis() {
    const { users, facilities, ambulances, incidents } = data;
    const drivers = users.filter((u) => u.role === 'ambulance_operator');
    const paramedics = users.filter((u) => u.role === 'paramedic' && u.status === 'active').length;
    const current = facilities.filter(
      (f) => f.availability.state === 'fresh' && f.availability.status === 'accepting'
    ).length;
    const set = (id, value) => {
      byId(id).textContent = value;
    };
    set('kpi-drivers', drivers.filter((u) => u.status === 'active').length);
    set(
      'kpi-drivers-note',
      `${ambulances.length} units · ${drivers.filter((u) => u.status === 'invited').length} invites pending`
    );
    set('kpi-hospitals', facilities.length);
    set(
      'kpi-hospitals-note',
      `${paramedics} active paramedics · ${current} currently reporting available`
    );
    set('kpi-incidents', incidents.length);
    set('kpi-incidents-note', `${incidents.filter((i) => i.hasAlert).length} with alerts`);
    set('kpi-access', `${users.filter((u) => u.status === 'active').length} active`);
  }

  const reload = page.watch(
    async () => {
      const [users, facilities, ambulances, incidents] = await Promise.all([
        get(paths.users),
        get(paths.facilities),
        get(paths.ambulances),
        get(`${paths.incidents}?status=active`)
      ]);
      return { users, facilities, ambulances, incidents };
    },
    (next) => {
      data = next;
      drawKpis();
      drawTables();
    },
    { interval: POLL_MS, status }
  );
  byId('user-rows').replaceChildren(fullRow(5, empty('Loading…')));
  byId('hospital-rows').replaceChildren(fullRow(4, empty('Loading…')));

  const tabs = [...document.querySelectorAll('.sa-tab')];
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      for (const other of tabs) {
        const active = other === tab;
        other.setAttribute('aria-selected', String(active));
        other.classList.remove(...ACTIVE.split(' '), ...IDLE.split(' '));
        other.classList.add(...(active ? ACTIVE : IDLE).split(' '));
        byId(`tab-${other.dataset.tab}`).classList.toggle('hidden', !active);
      }
    });
  }
  byId('sa-search').addEventListener('input', drawTables);
  mountUserModal(() => reload());
  const phone = byId('control-phone');
  get(paths.tenant)
    .then((tenant) => {
      phone.value = tenant.controlPhone ?? '';
    })
    .catch((error) => showMessage(message, error.message, 'bad'));
  byId('control-phone-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await patch(paths.tenant, { controlPhone: phone.value.trim() || null });
      showMessage(message, 'Control number saved.');
    } catch (error) {
      showMessage(message, error.details?.[0]?.message ?? error.message, 'bad');
    }
  });
  mountHealth(page);
});
