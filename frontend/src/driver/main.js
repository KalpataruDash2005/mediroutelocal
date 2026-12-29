import '../styles/driver.css';
import { get, post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import { createPage, POLL_MS } from '../lib/page.js';
import { boot } from '../ui/boot.js';
import { setIcon } from '../ui/icons.js';
import { can } from '../utils/roles.js';
import { createActions } from './actions.js';
import { createNavMap } from './navMap.js';
import { renderPanel, renderScene } from './view.js';
import { measure, snap } from './navigation.js';
import { shouldRecord, unavailableReason, usable, watchPosition } from './gps.js';
import { missionNotice } from './notice.js';

const OFF_ROUTE_KM = 0.06;
const REROUTE_MS = 20_000;
const RETRY_MS = 10_000;

const byId = (id) => document.getElementById(id);

const state = {
  user: null,
  unit: null,
  missions: [],
  selectedId: null,
  incident: null,
  trip: null,
  gps: { watching: false, fix: null, error: null, recorded: null },
  online: navigator.onLine,
  failing: false,
  syncedAt: null,
  controlPhone: null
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

/** A trip is the road route for one mission and destination, and how far along it the GPS is. */
const newTrip = (key) => ({
  key,
  route: null,
  path: null,
  progress: 0,
  next: 1,
  offRoute: false,
  reroutedAt: 0,
  triedAt: 0
});

/** Places the latest usable GPS fix on the route. */
function followRoute() {
  const { trip, gps } = state;
  if (!trip?.path || !usable(gps.fix)) return;
  const { offKm, progress, next } = snap(trip.path, gps.fix);
  trip.offRoute = offKm > Math.max(OFF_ROUTE_KM, gps.fix.accuracy / 1000);
  // Off the route, progress along it means nothing: keep the last value until the new route.
  if (!trip.offRoute) Object.assign(trip, { progress, next });
}

/** A failed load keeps the destination and any earlier route on screen. */
async function loadRoute(trip, incidentId) {
  trip.triedAt = Date.now();
  try {
    const route = await get(paths.route(incidentId));
    if (state.trip !== trip) return false;
    Object.assign(trip, { route, path: measure(route.geometry), progress: 0, next: 1 });
    trip.offRoute = false;
    followRoute();
    render();
    return true;
  } catch (error) {
    if (state.trip !== trip) return false;
    feedback(`Route not loaded: ${error.message}`);
    return false;
  }
}

function retryRoute() {
  const { trip, incident, online } = state;
  const wanted = trip && !trip.route && online && incident.status === 'destination_confirmed';
  if (wanted && Date.now() - trip.triedAt >= RETRY_MS) loadRoute(trip, incident.id);
}

function render() {
  renderPanel(state);
  renderScene(map, state);
}

/** Sends the position to the server; resolves false when there was nothing to send or it failed. */
async function record(fix) {
  const { user } = state;
  if (!state.online || !user.ambulanceId || !can(user, 'ambulance:location')) return false;
  state.gps.recorded = fix;
  try {
    const { latitude, longitude } = fix;
    await post(paths.ambulanceLocations(user.ambulanceId), { latitude, longitude, source: 'gps' });
    return true;
  } catch (error) {
    feedback(`GPS position not saved: ${error.message}`);
    return false;
  }
}

/** The server routes from the last recorded position, so it is recorded first. */
async function reroute() {
  const { trip, gps, incident } = state;
  trip.reroutedAt = Date.now();
  if (await record(gps.fix)) await loadRoute(trip, incident.id);
}

function onFix(fix) {
  if (!state.gps.watching) return;
  Object.assign(state.gps, { fix, error: null });
  followRoute();
  const { trip, incident } = state;
  // Without the patient the route should lead to the pickup, which needs this position on file.
  const wrongLeg = !incident?.patientOnBoardAt && trip?.route?.leg === 'to_hospital';
  const rerouting =
    trip &&
    (trip.offRoute || (wrongLeg && usable(fix))) &&
    state.online &&
    incident.status === 'destination_confirmed' &&
    Date.now() - trip.reroutedAt >= REROUTE_MS;
  if (rerouting) reroute();
  else if (shouldRecord(fix, state.gps.recorded)) record(fix);
  render();
}

let stopWatching = () => {};

function stopGps() {
  stopWatching();
  Object.assign(state.gps, { watching: false, fix: null, recorded: null });
  render();
}

function onGpsError({ denied, message }) {
  state.gps.error = message;
  feedback(message);
  if (denied) stopGps();
  render();
}

function toggleGps() {
  if (state.gps.watching) return stopGps();
  const reason = unavailableReason();
  if (reason) return onGpsError({ denied: false, message: reason });
  Object.assign(state.gps, { watching: true, error: null });
  stopWatching = watchPosition(onFix, onGpsError);
  render();
}

function updateTrip() {
  const { incident } = state;
  const facility = destinationOf(incident);
  const key = facility && `${incident.id}:${facility.id}:${Boolean(incident.patientOnBoardAt)}`;
  if (state.trip?.key !== key) {
    state.trip = facility ? newTrip(key) : null;
    // There is no route to ask for after arrival.
    if (state.trip && incident.status === 'destination_confirmed') {
      loadRoute(state.trip, incident.id);
    }
  }
}

function showNotice(message) {
  byId('mission-notice-text').textContent = message;
  byId('mission-notice').classList.remove('hidden');
}

async function recalculate() {
  await reload();
  const { trip, incident, gps } = state;
  if (!trip || incident.status !== 'destination_confirmed') {
    return feedback('There is no route to recalculate.');
  }
  if (usable(gps.fix)) await record(gps.fix);
  if (await loadRoute(trip, incident.id)) feedback('Route recalculated.');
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
  const notice = missionNotice(state.incident, missions, incident);
  if (notice) showNotice(notice);
  state.missions = missions;
  state.incident = incident;
  state.selectedId = incident?.id ?? null;
  updateTrip();
  renderMissions();
  render();
}

function setOnline(online) {
  state.online = online;
  render();
}

boot('/driver.html', (user) => {
  state.user = user;
  map = createNavMap(byId('nav-map'));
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
  get(paths.tenant)
    .then((tenant) => {
      state.controlPhone = tenant.controlPhone;
      render();
    })
    .catch(() => {});
  reload = page.watch(
    async () => {
      try {
        const data = await load();
        state.syncedAt = Date.now();
        state.failing = false;
        if (!state.online) setOnline(true);
        return data;
      } catch (error) {
        state.failing = true;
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
  byId('btn-nav-toggle').addEventListener('click', toggleGps);
  byId('btn-refresh').addEventListener('click', recalculate);
  byId('btn-onboard').addEventListener('click', actions.onBoard);
  byId('mission-notice-ok').addEventListener('click', () =>
    byId('mission-notice').classList.add('hidden')
  );
  byId('btn-obstruction').addEventListener('click', actions.obstruction);
  byId('btn-contact').addEventListener('click', actions.contact);
  byId('btn-arrive').addEventListener('click', actions.arrive);
  byId('btn-zoom-in').addEventListener('click', map.zoomIn);
  byId('btn-zoom-out').addEventListener('click', map.zoomOut);
  byId('btn-follow').addEventListener('click', map.recentre);

  window.addEventListener('offline', () => setOnline(false));
  window.addEventListener('online', () => reload());
  setInterval(() => {
    retryRoute();
    renderPanel(state);
  }, 1000);
  render();
});
