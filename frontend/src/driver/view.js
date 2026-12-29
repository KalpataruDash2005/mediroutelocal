// Writes the driver screen from state; the only place that touches its text and buttons.
import { setIcon } from '../ui/icons.js';
import { describeAvailability } from '../utils/availability.js';
import { destinationStands } from '../utils/incident.js';
import { can } from '../utils/roles.js';
import { formatMeters, nextManeuver, pointAt } from './navigation.js';
import { formatEta } from '../utils/format.js';
import { isStale, usable } from './gps.js';

const byId = (id) => document.getElementById(id);
const text = (id, value) => {
  byId(id).textContent = value;
};

const pickupOf = (incident) => ({
  latitude: incident.pickupLatitude,
  longitude: incident.pickupLongitude
});

export function renderScene(map, state) {
  const { incident, trip, gps } = state;
  const { fix } = gps;
  const pickup = incident && pickupOf(incident);
  const facility = trip ? incident.destinationFacility : null;
  const name =
    facility && (destinationStands(incident) ? facility.name : `NOT CONFIRMED: ${facility.name}`);

  // The device position when GPS is on; otherwise the route start or the last recorded position.
  let position = null;
  if (fix) {
    const onRoute = trip?.path && !trip.offRoute;
    const heading = fix.heading ?? (onRoute ? pointAt(trip.path, trip.progress).heading : 0);
    position = { ...fix, heading, next: trip?.next ?? 1 };
  } else if (trip?.path) {
    position = pointAt(trip.path, 0);
  } else if (incident) {
    position = incident.ambulanceLocation ?? pickup;
  }

  map.show({
    key: trip?.key ?? incident?.id ?? 'none',
    path: trip?.path ?? null,
    position,
    accuracy: fix?.accuracy ?? null,
    driving: Boolean(fix),
    straight: trip?.route?.source === 'straight_line',
    pickup: incident ? { ...pickup, label: 'Pickup' } : null,
    hospital: facility
      ? { latitude: facility.latitude, longitude: facility.longitude, label: name }
      : null
  });
}

function gpsLabel({ watching, fix, error }) {
  if (!watching) return 'GPS off';
  if (!fix) return error ? 'GPS unavailable' : 'Finding GPS';
  if (isStale(fix)) return 'GPS stale';
  return `GPS ±${Math.round(fix.accuracy)} m`;
}

function navState({ incident, trip, gps }) {
  if (incident?.status === 'arrived') return 'Arrived';
  if (trip && !destinationStands(incident)) return 'Check Destination';
  if (gps.watching) {
    if (!gps.fix) return 'Waiting for GPS';
    if (isStale(gps.fix)) return 'GPS Lost';
    if (!usable(gps.fix)) return 'GPS Too Weak';
    if (trip?.offRoute) return 'Off Route';
    if (trip) return 'Navigation Active';
  }
  if (!incident) return 'Standing By';
  return trip ? 'Ready' : 'Awaiting Destination';
}

function renderInstruction(state) {
  const { incident, trip } = state;
  if (!trip?.path) {
    const arrivedAlready = incident?.status === 'arrived';
    setIcon(byId('turn-icon'), arrivedAlready ? 'flag' : 'clock');
    text(
      'turn-title',
      arrivedAlready ? 'Arrived' : trip ? 'Loading route' : incident ? 'Waiting' : 'No mission'
    );
    text('turn-distance', '');
    text(
      'turn-street',
      trip ? '' : incident ? 'No confirmed destination yet' : 'No incident is assigned to this unit'
    );
    text(
      'destination-name',
      trip ? incident.destinationFacility.name : (incident?.pickupDescription ?? '—')
    );
    text('nav-distance', '—');
    text('nav-eta', '—');
    text('arrival-in', '—');
    const { fix } = state.gps;
    text(
      'nav-speed',
      fix?.speed != null && !isStale(fix) ? `${Math.round(fix.speed * 3.6)} km/h` : '—'
    );
    return;
  }
  const { route, progress } = trip;
  const arrived = incident.status === 'arrived';
  const next = nextManeuver(route.steps, progress * route.distanceKm, route.distanceKm);
  setIcon(byId('turn-icon'), arrived ? 'flag' : next.icon);
  text('turn-title', arrived ? 'Arrived' : next.title);
  text('turn-distance', arrived ? '' : formatMeters(next.km));
  text(
    'turn-street',
    arrived ? 'Arrival is recorded' : next.street ? `onto ${next.street}` : 'Follow the route'
  );
  const toPickup = !arrived && route.leg === 'to_pickup';
  text(
    'destination-name',
    toPickup ? `Pickup: ${incident.pickupDescription}` : incident.destinationFacility.name
  );

  const { fix } = state.gps;
  const left = 1 - progress;
  // Rounded the same way as the paramedic's figures.
  const eta = arrived ? 'Arrived' : formatEta(Math.round(route.durationMinutes * left * 10) / 10);
  text('nav-distance', arrived ? '0 km' : `${(route.distanceKm * left).toFixed(1)} km`);
  text('nav-eta', eta);
  text('arrival-in', eta);
  const moving = fix && !isStale(fix) && fix.speed !== null;
  text('nav-speed', moving ? `${Math.round(fix.speed * 3.6)} km/h` : '—');
}

function gpsWarning({ gps, trip }) {
  if (!gps.watching || !gps.fix) return null;
  if (isStale(gps.fix)) return 'NO NEW GPS POSITION. The map shows the last one received.';
  if (!usable(gps.fix)) return 'GPS is too inaccurate to navigate by or record.';
  return trip?.offRoute ? 'Off the route. Recalculating.' : null;
}

function renderAlerts({ incident, trip, gps }) {
  const messages = (incident?.alerts ?? []).map((alert) => alert.message);
  if (trip && !destinationStands(incident)) {
    messages.unshift('DESTINATION NOT CONFIRMED. Contact control before continuing.');
  }
  const warning = gpsWarning({ gps, trip });
  if (warning) messages.push(warning);
  if (trip?.route?.leg === 'to_pickup' && incident.status === 'destination_confirmed') {
    messages.push('Route to the pickup. Press Patient on Board once the patient is in.');
  }
  if (trip?.route?.positionStale) {
    messages.push('Your recorded position is old: this route starts at the pickup.');
  }
  const banner = byId('alert-banner');
  const content = messages.join(' ');
  banner.classList.toggle('hidden', !content);
  // Unchanged text is left alone so screen readers are not told again every second.
  if (banner.textContent !== content) banner.textContent = content;
  const source = trip?.route?.source;
  text(
    'eta-source',
    source === 'osrm'
      ? 'Road distance and time from OpenStreetMap routing (OSRM), without live traffic'
      : source
        ? 'Straight-line estimate, not a road route'
        : ''
  );
  text(
    'route-mode',
    source === 'straight_line'
      ? 'Road routing unavailable · do not follow the drawn line'
      : gps.watching
        ? 'Real map and roads · position from this device'
        : 'GPS is off · the map does not show where you are now'
  );
}

function renderNotes({ incident, trip }) {
  const notes = [];
  if (trip)
    notes.push(
      `Hospital status report: ${describeAvailability(incident.destinationFacility.availability).label}`
    );
  if (incident?.isSynthetic) notes.push('Synthetic demo data');
  const note = byId('destination-note');
  note.textContent = notes.join(' · ');
}

function renderCall(id, phone) {
  const link = byId(id);
  link.classList.toggle('hidden', !phone);
  if (phone) link.href = `tel:${phone.replace(/[^+0-9]/g, '')}`;
  else link.removeAttribute('href');
}

function renderButtons({ incident, user, online, gps, controlPhone }) {
  const report = can(user, 'incident:progress') && online && Boolean(incident);
  const enRoute = incident?.status === 'destination_confirmed';
  const arrived = incident?.status === 'arrived';
  renderCall('call-control', controlPhone);
  renderCall('call-hospital', incident?.destinationFacility?.contactPhone);
  byId('btn-onboard').disabled = !(report && !arrived && !incident.patientOnBoardAt);
  byId('btn-nav-toggle').disabled = !(user.ambulanceId && can(user, 'ambulance:location'));
  byId('btn-arrive').disabled = !(report && (enRoute || arrived));
  byId('btn-obstruction').disabled = !report;
  byId('btn-contact').disabled = !report;
  setIcon(byId('nav-toggle-icon'), gps.watching ? 'pause' : 'play');
  text('nav-toggle-label', gps.watching ? 'Stop GPS' : 'Start GPS');
  text('arrive-label', arrived ? 'Undo Arrival' : 'Confirm Arrival');
}

function renderConnection({ online, failing, syncedAt }) {
  text('net-state', online ? 'Online' : 'Offline');
  setIcon(byId('net-icon'), online ? 'wifi' : 'wifi-off');
  const age = syncedAt ? Math.max(0, Math.round((Date.now() - syncedAt) / 1000)) : null;
  const seen = age === null ? 'no data yet' : `${age}s ago`;
  const state = !online ? 'Offline' : failing ? 'Not updating' : 'Live';
  text('live-state', `${state} · ${seen}`);
  byId('live-state').parentElement.classList.toggle('offline', state !== 'Live');
}

export function renderPanel(state) {
  const label = !state.online
    ? 'Connection Lost'
    : state.failing
      ? 'Not Updating'
      : navState(state);
  text('nav-state', label);
  byId('nav-dot').classList.toggle('active', label === 'Navigation Active');
  renderInstruction(state);
  renderAlerts(state);
  renderNotes(state);
  renderButtons(state);
  text('gps-state', gpsLabel(state.gps));
  renderConnection(state);
}
