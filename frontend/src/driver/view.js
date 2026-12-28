// Writes the driver screen from state; the only place that touches its text and buttons.
import { setIcon } from '../ui/icons.js';
import { describeAvailability } from '../utils/availability.js';
import { destinationStands } from '../utils/incident.js';
import { can } from '../utils/roles.js';
import { formatMeters, nextManeuver, pointAt } from './navigation.js';
import { formatEta } from '../utils/format.js';

const byId = (id) => document.getElementById(id);
const text = (id, value) => {
  byId(id).textContent = value;
};

const pickupOf = (incident) => ({
  latitude: incident.pickupLatitude,
  longitude: incident.pickupLongitude
});

export function renderScene(map, state) {
  const { incident, trip } = state;
  if (!incident) return map.show({ key: 'none', path: null, position: null });
  const pickup = pickupOf(incident);
  const facility = trip ? incident.destinationFacility : null;
  const name =
    facility && (destinationStands(incident) ? facility.name : `NOT CONFIRMED: ${facility.name}`);
  map.show({
    key: trip?.key ?? incident.id,
    path: trip?.path ?? null,
    position: trip?.path
      ? pointAt(trip.path, trip.progress)
      : (incident.ambulanceLocation ?? pickup),
    driving: Boolean(trip?.timer),
    straight: trip?.route?.source === 'straight_line',
    pickup: { ...pickup, label: 'Pickup' },
    hospital: facility
      ? { latitude: facility.latitude, longitude: facility.longitude, label: name }
      : null
  });
}

function navState({ incident, trip }) {
  if (!incident) return 'Standing By';
  if (incident.status === 'arrived') return 'Arrived';
  if (trip && !destinationStands(incident)) return 'Check Destination';
  if (!trip) return 'Awaiting Destination';
  if (trip.timer) return 'Navigation Active';
  return trip.started ? 'Navigation Paused' : 'Ready';
}

function renderInstruction(state) {
  const { incident, trip } = state;
  if (!trip?.path) {
    setIcon(byId('turn-icon'), 'clock');
    text('turn-title', trip ? 'Loading route' : incident ? 'Waiting' : 'No mission');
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
    text('nav-speed', '—');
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
  text('destination-name', incident.destinationFacility.name);

  const left = 1 - progress;
  // Rounded the same way as the paramedic's figures.
  const eta = arrived ? 'Arrived' : formatEta(Math.round(route.durationMinutes * left * 10) / 10);
  const speed = route.durationMinutes ? (route.distanceKm / route.durationMinutes) * 60 : 0;
  text('nav-distance', arrived ? '0 km' : `${(route.distanceKm * left).toFixed(1)} km`);
  text('nav-eta', eta);
  text('arrival-in', eta);
  text('nav-speed', `${trip.timer ? Math.round(speed) : 0} km/h`);
}

function renderAlerts({ incident, trip }) {
  const messages = (incident?.alerts ?? []).map((alert) => alert.message);
  if (trip && !destinationStands(incident)) {
    messages.unshift('DESTINATION NOT CONFIRMED. Contact control before continuing.');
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
      : 'Real map and roads · ambulance position and movement are simulated'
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

function renderButtons({ incident, trip, user, online }) {
  const report = can(user, 'incident:progress') && online && Boolean(incident);
  const enRoute = incident?.status === 'destination_confirmed';
  byId('btn-nav-toggle').disabled = !(trip?.path && enRoute && online);
  byId('btn-arrive').disabled = !(report && enRoute);
  byId('btn-obstruction').disabled = !report;
  byId('btn-contact').disabled = !report;
  setIcon(byId('nav-toggle-icon'), trip?.timer ? 'pause' : 'play');
  text('nav-toggle-label', trip?.timer ? 'Pause' : trip?.started ? 'Resume' : 'Start');
  text('arrive-label', incident?.status === 'arrived' ? 'Arrival Confirmed' : 'Confirm Arrival');
}

function renderConnection({ online, syncedAt }) {
  text('net-state', online ? 'Online' : 'Offline');
  setIcon(byId('net-icon'), online ? 'wifi' : 'wifi-off');
  const age = syncedAt ? Math.max(0, Math.round((Date.now() - syncedAt) / 1000)) : null;
  const seen = age === null ? 'no data yet' : `${age}s ago`;
  text('live-state', `${online ? 'Live' : 'Offline'} · ${seen}`);
  byId('live-state').parentElement.classList.toggle('offline', !online);
}

export function renderPanel(state) {
  const label = state.online ? navState(state) : 'Connection Lost';
  text('nav-state', label);
  byId('nav-dot').classList.toggle('active', label === 'Navigation Active');
  renderInstruction(state);
  renderAlerts(state);
  renderNotes(state);
  renderButtons(state);
  renderConnection(state);
}
