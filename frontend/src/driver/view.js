// Writes the driver screen from state; the only place that touches its text and buttons.
import { setIcon } from '../ui/icons.js';
import { describeAvailability } from '../utils/availability.js';
import { distanceKm, relativeTo } from '../utils/geo.js';
import { formatTime } from '../utils/format.js';
import { destinationStands } from '../utils/incident.js';
import { can } from '../utils/roles.js';
import { LENGTH, nextManeuver } from './route.js';
import { formatMeters } from './travel.js';

const TURNS = {
  right: ['Turn Right', 'corner-up-right', 'onto'],
  left: ['Turn Left', 'corner-up-left', 'onto'],
  arrive: ['Arrive', 'flag', 'on']
};
const METERS_PER_KM = 200; // world units per km when there is no route to scale against

const byId = (id) => document.getElementById(id);
const text = (id, value) => {
  byId(id).textContent = value;
};
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

const pickupOf = (incident) => ({
  latitude: incident.pickupLatitude,
  longitude: incident.pickupLongitude
});

function unitLocation({ trip, incident }) {
  if (trip) {
    const { from, to, progress } = trip;
    return {
      latitude: from.latitude + (to.latitude - from.latitude) * progress,
      longitude: from.longitude + (to.longitude - from.longitude) * progress
    };
  }
  return incident.ambulanceLocation ?? pickupOf(incident);
}

function incidentMarker(state) {
  const { incident, trip } = state;
  if (!incident) return null;
  const pickup = pickupOf(incident);
  const unit = unitLocation(state);
  const away = distanceKm(unit, pickup);
  if (away < 0.05 && trip) return null;
  const detail = away < 0.05 ? 'You are here' : `${away.toFixed(1)} km away`;
  if (trip) {
    const { forward, right } = relativeTo(trip.from, trip.to, pickup);
    return {
      detail,
      x: clamp(right * LENGTH, -450, 450) || -230,
      y: clamp(forward * LENGTH, -150, LENGTH)
    };
  }
  const east = (pickup.longitude - unit.longitude) * 111 * METERS_PER_KM;
  const north = (pickup.latitude - unit.latitude) * 111 * METERS_PER_KM;
  return away < 0.05
    ? { detail, x: -150, y: 150 }
    : { detail, x: clamp(east, -450, 450), y: clamp(north, -100, 700) };
}

export function renderScene(map, state) {
  map.setScene({
    route: state.trip?.route ?? null,
    progress: state.trip?.progress ?? 0,
    incident: incidentMarker(state),
    hospital: state.trip
      ? {
          name: destinationStands(state.incident)
            ? state.incident.destinationFacility.name
            : `NOT CONFIRMED: ${state.incident.destinationFacility.name}`
        }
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
  if (!trip) {
    setIcon(byId('turn-icon'), 'clock');
    text('turn-title', incident ? 'Waiting' : 'No mission');
    text('turn-distance', '');
    text(
      'turn-street',
      incident ? 'No confirmed destination yet' : 'No incident is assigned to this unit'
    );
    text('destination-name', incident?.pickupDescription ?? '—');
    text('nav-distance', '—');
    text('nav-eta', '—');
    text('arrival-in', '—');
    text('nav-speed', '—');
    return;
  }
  const { totals, route, progress } = trip;
  const arrived = incident.status === 'arrived';
  const [title, icon, preposition] = TURNS[nextManeuver(route, progress).type];
  const next = nextManeuver(route, progress);
  setIcon(byId('turn-icon'), arrived ? 'flag' : icon);
  text('turn-title', arrived ? 'Arrived' : title);
  text('turn-distance', arrived ? '' : formatMeters(next.share * totals.km));
  text('turn-street', arrived ? 'Arrival is recorded' : `${preposition} ${next.street}`);
  text('destination-name', incident.destinationFacility.name);

  const left = 1 - progress;
  const minutes = totals.minutes === null ? null : Math.ceil(totals.minutes * left);
  const eta = arrived ? 'Arrived' : minutes === null ? 'Unavailable' : `${minutes} min`;
  text('nav-distance', arrived ? '0 km' : `${(totals.km * left).toFixed(1)} km`);
  text('nav-eta', eta);
  text('arrival-in', eta);
  text('nav-speed', `${trip.timer ? Math.round(totals.speed) : 0} km/h`);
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
  const decision = trip ? incident.destinationDecisions.at(-1) : null;
  text(
    'eta-source',
    decision
      ? `Distance and time from simulated route data of ${formatTime(decision.routeDataAt)}`
      : ''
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
  byId('btn-nav-toggle').disabled = !(trip && enRoute && online);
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
