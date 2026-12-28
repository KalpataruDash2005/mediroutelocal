import { api, patch, post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import { checkbox, showMessage } from '../ui/components.js';
import { createMap } from '../ui/map.js';
import { can } from '../utils/roles.js';

const byId = (id) => document.getElementById(id);
const SOURCE = 'Paramedic portal';

/** The add/edit hospital form of the design, wired to the facility endpoints. */
export function mountHospitalForm(user, catalog, onSaved) {
  const form = byId('hospital-form');
  const status = byId('h-status');
  const feedback = byId('form-feedback');
  let editing = null;

  if (!can(user, 'facility:manage')) byId('hospital-form-section').classList.add('hidden');

  const unchanged = h('option', { value: '' }, 'No new status report');
  const map = createMap(byId('h-map'), {
    onPick(point) {
      byId('h-lat').value = point.latitude;
      byId('h-lon').value = point.longitude;
      showMarker();
    }
  });

  function showMarker() {
    const latitude = byId('h-lat').value;
    const longitude = byId('h-lon').value;
    if (!latitude || !longitude) return map.update([]);
    const label = byId('h-name').value || 'Hospital';
    map.update([{ latitude: Number(latitude), longitude: Number(longitude), label }]);
  }

  function drawCapabilities(facility) {
    const available = new Set(
      (facility?.capabilities ?? []).filter((c) => c.status === 'available').map((c) => c.code)
    );
    byId('capability-options').replaceChildren(
      ...catalog().map((item) =>
        h(
          'label',
          { class: 'flex items-center gap-2' },
          checkbox(available.has(item.code), { value: item.code }),
          item.label
        )
      )
    );
  }

  function setMode(facility) {
    editing = facility;
    form.reset();
    byId('form-title').textContent = facility
      ? `Edit ${facility.name}`
      : 'Add Hospital & Facilities';
    byId('form-submit-label').textContent = facility ? 'Save Changes' : 'Add Hospital';
    byId('form-cancel').classList.toggle('hidden', !facility);
    if (facility) {
      status.prepend(unchanged);
      status.value = '';
    } else {
      unchanged.remove();
    }
    byId('h-name').value = facility?.name ?? '';
    byId('h-addr').value = facility?.address ?? '';
    byId('h-phone').value = facility?.contactPhone ?? '';
    byId('h-lat').value = facility?.latitude ?? '';
    byId('h-lon').value = facility?.longitude ?? '';
    drawCapabilities(facility);
    showMarker();
  }

  function capabilityStatuses(previous) {
    const known = new Map((previous?.capabilities ?? []).map((c) => [c.code, c.status]));
    return [...byId('capability-options').querySelectorAll('input')].map((input) => {
      const unchecked = known.get(input.value) === 'unknown' ? 'unknown' : 'unavailable';
      return { code: input.value, status: input.checked ? 'available' : unchecked };
    });
  }

  async function save() {
    const previous = editing;
    const fields = {
      name: byId('h-name').value.trim(),
      address: byId('h-addr').value.trim(),
      contactPhone: byId('h-phone').value.trim(),
      latitude: Number(byId('h-lat').value),
      longitude: Number(byId('h-lon').value)
    };
    const newStatus = status.value;
    const bays = byId('h-bays').value;
    const capabilities = capabilityStatuses(previous);

    const facility = previous
      ? await patch(paths.facility(previous.id), fields)
      : await post(paths.facilities, {
          ...fields,
          contactName: 'Emergency Department',
          dataOwner: user.tenant.name
        });
    try {
      if (capabilities.length) {
        await api(paths.facilityCapabilities(facility.id), {
          method: 'PUT',
          body: { capabilities, source: SOURCE }
        });
      }
      // A new hospital without a report already reads "unknown".
      if (newStatus && (previous || newStatus !== 'unknown')) {
        const open = ['accepting', 'limited'].includes(newStatus) && bays !== '';
        await post(paths.facilityStatus(facility.id), {
          status: newStatus,
          source: SOURCE,
          ...(open && { openBays: Number(bays) })
        });
      }
    } catch (error) {
      // The hospital exists now: keep editing it so a retry cannot create a duplicate.
      if (!previous) setMode(facility);
      onSaved();
      throw new Error(
        `The hospital was saved, but capabilities or status were not: ${error.message}`,
        {
          cause: error
        }
      );
    }
    setMode(null);
    showMessage(feedback, `${facility.name} saved.`);
    onSaved();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    feedback.classList.add('hidden');
    try {
      await save();
    } catch (error) {
      showMessage(
        feedback,
        [error.message, ...(error.details ?? []).map((d) => d.message)].join(' '),
        'bad'
      );
    } finally {
      submit.disabled = false;
    }
  });
  form.addEventListener('input', (event) => {
    if (['h-lat', 'h-lon'].includes(event.target.id)) showMarker();
  });
  byId('form-cancel').addEventListener('click', () => {
    feedback.classList.add('hidden');
    setMode(null);
  });

  return {
    edit(facility) {
      feedback.classList.add('hidden');
      setMode(facility);
      byId('hospital-form-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      byId('h-name').focus({ preventScroll: true });
    },
    catalogLoaded: () => drawCapabilities(editing),
    resize: () => map.resize()
  };
}
