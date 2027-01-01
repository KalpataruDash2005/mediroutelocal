import { api, get } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import { HEADING, INPUT, button, errorSlot, field, runAction, select } from '../ui/components.js';
import { createMap } from '../ui/map.js';
import { newIdempotencyKey } from '../utils/format.js';
import { can } from '../utils/roles.js';

const coordinate = (limit) =>
  h('input', {
    class: INPUT,
    type: 'number',
    step: 'any',
    min: -limit,
    max: limit,
    required: true
  });

/** The "new patient incident" form. Returns a function that fixes the map after it is shown. */
export function mountNewIncident(section, user, onCreated) {
  if (!can(user, 'incident:create')) {
    section.classList.add('hidden');
    return () => {};
  }
  const description = h('input', { class: INPUT, required: true, maxlength: 500 });
  const latitude = coordinate(90);
  const longitude = coordinate(180);
  const ambulance = select({}, [['', 'Assign later']]);
  const mapBox = h('div', {
    class: 'h-44 rounded border border-border-strong',
    role: 'region',
    'aria-label': 'Pick pickup location'
  });
  const slot = errorSlot('new-incident-error');
  const submit = button('Create incident', null, { variant: 'primary' });
  // One key per filled-in form, so a retry after a lost response cannot create a duplicate.
  let key = newIdempotencyKey();

  const form = h(
    'form',
    { class: 'flex flex-col gap-3' },
    h('h2', { class: HEADING }, 'New patient incident'),
    field('Pickup description', description),
    h(
      'div',
      { class: 'grid grid-cols-2 gap-3' },
      field('Pickup latitude', latitude),
      field('Pickup longitude', longitude)
    ),
    mapBox,
    field('Ambulance', ambulance),
    slot,
    submit
  );
  section.append(form);

  const map = createMap(mapBox, {
    onPick(point) {
      latitude.value = point.latitude;
      longitude.value = point.longitude;
      showMarker();
    }
  });
  function showMarker() {
    if (!latitude.value || !longitude.value) return map.update([]);
    map.update([
      { latitude: Number(latitude.value), longitude: Number(longitude.value), label: 'Pickup' }
    ]);
  }

  async function loadAmbulances() {
    const list = await get(paths.ambulances);
    const chosen = ambulance.value;
    ambulance.replaceChildren(
      h('option', { value: '' }, 'Assign later'),
      ...list
        .filter((a) => a.status !== 'out_of_service')
        .map((a) => h('option', { value: a.id }, `${a.callSign} · ${a.vehicleType}`))
    );
    ambulance.value = chosen;
  }
  ambulance.addEventListener('focus', () => loadAmbulances().catch(() => {}));
  runAction(null, slot, loadAmbulances);

  form.addEventListener('input', () => {
    key = newIdempotencyKey();
    showMarker();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    runAction(submit, slot, async () => {
      const incident = await api(paths.incidents, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: {
          pickupDescription: description.value.trim(),
          pickupLatitude: Number(latitude.value),
          pickupLongitude: Number(longitude.value),
          ...(ambulance.value && { ambulanceId: ambulance.value })
        }
      });
      form.reset();
      key = newIdempotencyKey();
      showMarker();
      onCreated(incident.id);
    });
  });
  return () => map.resize();
}
