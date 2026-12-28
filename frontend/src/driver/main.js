import '../styles/driver.css';
import { get, post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import { createPage, POLL_MS } from '../lib/page.js';
import { boot } from '../ui/boot.js';
import { setIcon } from '../ui/icons.js';
import { can } from '../utils/roles.js';
import { createActions } from './actions.js';
import { createCityMap } from './cityMap.js';
import { renderPanel, renderScene } from './view.js';
import { buildRoute, seedOf } from './route.js';
import { routeTotals } from './travel.js';

const TICK_MS = 250;
const STEP = 1 / 360; // about ninety seconds of simulated driving
const LOCATION_POST_MS = 5000;
const ARRIVAL_PROGRESS = 0.99;

const byId = (id) => document.getElementById(id);

const state = {
  user: null,
  unit: null,
  missions: [],
  selectedId: null,
  incident: null,
  trip: null,
  online: navigator.onLine,
  syncedAt: null
};
let map;
let reload = async () => {};

/** The mission a driver should see first: en route, then arrived, then anything active. */
const defaultMission = (list) =>
  list.find((i) => i.status === 'destination_confirmed') ??
  list.find((i) => i.status === 'arrived') ??
  list[0];

export function feedback(message) {
  const element = byId('driver-feedback');
  element.textContent = message;
  element.classList.remove('hidden');
  clearTimeout(feedback.timer);
  feedback.timer = setTimeout(() => element.classList.add('hidden'), 7000);
}

const destinationOf = (incident) =>
  incident && ['destination_confirmed', 'arrived'].includes(incident.status)
    ? incident.destinationFacility
    : null;

function currentPosition(incident) {
  return (
    incident.ambulanceLocation ?? {
      latitude: incident.pickupLatitude,
      longitude: incident.pickupLongitude
    }
  );
}

/** A trip is the simulated drive for one mission and destination. */
function newTrip(incident, facility) {
  const from = currentPosition(incident);
  const pickup = { latitude: incident.pickupLatitude, longitude: incident.pickupLongitude };
  return {
    key: `${incident.id}:${facility.id}`,
    from,
    to: { latitude: facility.latitude, longitude: facility.longitude },
    route: buildRoute(seedOf(incident.id + facility.id)),
    totals: routeTotals(incident.destinationDecisions.at(-1), from, facility, pickup),
    progress: 0,
    started: false,
    timer: null,
    postedAt: 0
  };
}

function render() {
  renderPanel(state);
  renderScene(map, state);
}

function pause() {
  if (!state.trip?.timer) return;
  clearInterval(state.trip.timer);
  state.trip.timer = null;
  render();
}

function postLocation() {
  const { user, trip } = state;
  if (!user.ambulanceId || !can(user, 'ambulance:location')) return;
  const { from, to, progress } = trip;
  post(paths.ambulanceLocations(user.ambulanceId), {
    latitude: from.latitude + (to.latitude - from.latitude) * progress,
    longitude: from.longitude + (to.longitude - from.longitude) * progress,
    source: 'simulated'
  }).catch((error) => feedback(`Simulated location not saved: ${error.message}`));
}

function tick() {
  const { trip } = state;
  trip.progress = Math.min(ARRIVAL_PROGRESS, trip.progress + STEP);
  if (Date.now() - trip.postedAt >= LOCATION_POST_MS) {
    trip.postedAt = Date.now();
    postLocation();
  }
  if (trip.progress >= ARRIVAL_PROGRESS) pause();
  render();
}

function toggleNavigation() {
  const { trip } = state;
  if (!trip) return;
  if (trip.timer) return pause();
  trip.started = true;
  trip.timer = setInterval(tick, TICK_MS);
  render();
}

function updateTrip() {
  const { incident } = state;
  const facility = destinationOf(incident);
  const key = facility && `${incident.id}:${facility.id}`;
  if (state.trip?.key !== key) {
    if (state.trip && facility) feedback(`Destination: ${facility.name}.`);
    clearInterval(state.trip?.timer);
    state.trip = facility ? newTrip(incident, facility) : null;
  }
  if (incident?.status === 'arrived' && state.trip) {
    clearInterval(state.trip.timer);
    Object.assign(state.trip, { timer: null, progress: 1 });
  }
}

function renderMissions() {
  const select = byId('mission');
  if (document.activeElement === select) return;
  const options = state.missions.map((m) =>
    h('option', { value: m.id }, `Mission #${m.reference}`)
  );
  select.replaceChildren(
    ...(options.length ? options : [h('option', { value: '' }, 'No mission')])
  );
  select.value = state.selectedId ?? '';
}

async function load() {
  const missions = await get(`${paths.incidents}?status=active`);
  const chosen = missions.find((m) => m.id === state.selectedId) ?? defaultMission(missions);
  return { missions, incident: chosen ? await get(paths.incident(chosen.id)) : null };
}

function onData({ missions, incident }) {
  state.missions = missions;
  state.incident = incident;
  state.selectedId = incident?.id ?? null;
  updateTrip();
  renderMissions();
  render();
}

function setOnline(online) {
  if (!online) pause();
  state.online = online;
  render();
}

boot('/driver.html', (user) => {
  state.user = user;
  map = createCityMap(byId('city-canvas'));
  setIcon(byId('turn-icon'), 'flag');
  setIcon(byId('nav-toggle-icon'), 'play');

  const page = createPage();
  if (can(user, 'ambulance:read') && user.ambulanceId) {
    page.watch(
      () => get(paths.ambulances),
      (list) => {
        state.unit = list.find((a) => a.id === user.ambulanceId) ?? null;
        byId('unit-name').textContent = state.unit ? `Unit ${state.unit.callSign}` : '';
      }
    );
  }
  reload = page.watch(
    async () => {
      try {
        const data = await load();
        state.syncedAt = Date.now();
        if (!state.online) setOnline(true);
        return data;
      } catch (error) {
        if (error.status === 0) setOnline(false);
        else feedback(error.message);
        throw error;
      }
    },
    onData,
    { interval: POLL_MS }
  );

  const actions = createActions({ state, feedback, reload: () => reload() });
  byId('mission').addEventListener('change', (event) => {
    state.selectedId = event.target.value;
    event.target.blur();
    reload();
  });
  byId('btn-nav-toggle').addEventListener('click', toggleNavigation);
  byId('btn-refresh').addEventListener('click', actions.recalculate);
  byId('btn-obstruction').addEventListener('click', actions.obstruction);
  byId('btn-contact').addEventListener('click', actions.contact);
  byId('btn-arrive').addEventListener('click', actions.arrive);
  byId('btn-zoom-in').addEventListener('click', map.zoomIn);
  byId('btn-zoom-out').addEventListener('click', map.zoomOut);
  byId('btn-follow').addEventListener('click', map.recentre);
  byId('btn-view').addEventListener('click', (event) => {
    const flat = map.toggleView() === 'flat';
    event.currentTarget.textContent = flat ? '3D' : '2D';
    event.currentTarget.setAttribute('aria-pressed', String(flat));
  });

  window.addEventListener('offline', () => setOnline(false));
  window.addEventListener('online', () => reload());
  setInterval(() => renderPanel(state), 1000);
  render();
});
