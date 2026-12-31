import './driver.css';
import { createApi, createClient } from './api.js';
import { h } from './dom.js';
import { distanceKm } from './geo.js';
import { initialUsable, isStale, shouldSend, unavailableReason, usable, watchPosition } from './gps.js';
import { drawIcons, setIcon } from './icons.js';
import { createNavMap } from './navMap.js';
import { formatMeters, measure, nextManeuver, pointAt, snap } from './navigation.js';
import { nextThemePref, resolveTheme } from './theme.js';
import { createVoiceController } from './voice.js';
import { createTestCenterController } from './testCenter/index.js';

const ARRIVED_KM = 0.08;
const KEEP_CURRENT_MS = 2 * 60_000;
const REPORTS_EVERY_MS = 30_000;
const TRAFFIC_EVERY_MS = 10_000;
const FLEET_EVERY_MS = 2_500;
const HEADING_MPS = 1.5;
const LIST_MOVED_KM = 0.5;
const HOME = { latitude: 22.3072, longitude: 73.1812 };

const byId = (id) => document.getElementById(id);
const text = (id, value) => {
  const el = byId(id);
  if (el) el.textContent = value;
};
const show = (id, visible) => byId(id)?.classList.toggle('hidden', !visible);

const saved = (name) => {
  try {
    return JSON.parse(localStorage.getItem(`mediroute.${name}`));
  } catch {
    return null;
  }
};
const save = (name, value) => {
  if (value === null) localStorage.removeItem(`mediroute.${name}`);
  else localStorage.setItem(`mediroute.${name}`, JSON.stringify(value));
};

const PORTAL = document.querySelector('[data-portal]')?.dataset.portal || 'driver';
const AUTH_PREFIX = PORTAL === 'admin' ? 'admin.' : 'driver.';
const isAdminUser = (u) => u?.role === 'ORGANIZATION_ADMIN' || u?.role === 'SUPER_ADMIN';
const isSuperAdmin = (u) => u?.role === 'SUPER_ADMIN';
const testCenter = PORTAL === 'admin' ? createTestCenterController({ getToken: () => state.token, notify: (msg) => toast(msg) }) : null;
const params = new URLSearchParams(window.location.search);

const portalToken = () => saved(`${AUTH_PREFIX}token`) ?? (isAdminUser(saved('user')) === (PORTAL === 'admin') ? saved('token') : null);
const portalUser = () => saved(`${AUTH_PREFIX}user`) ?? (isAdminUser(saved('user')) === (PORTAL === 'admin') ? saved('user') : null);

const state = {
  key: saved('key') ?? '',
  token: portalToken() ?? '',
  user: portalUser() ?? null,
  gateAuthMode: 'login',
  driverAccount: saved('driverAccount') ?? null,
  driverVehicles: saved('driverVehicles') ?? [],
  activeVehicle: saved('activeVehicle') ?? null,
  vehicleDutyEnabled: saved('vehicleDutyEnabled') ?? false,
  vehicleSentAt: 0,
  driverAuthMode: 'login',
  fleetVehicles: [],
  fleetSummary: null,
  saTab: 'tracking',
  clientRole: isAdminUser(saved('user')) ? 'admin' : 'driver',
  mode: PORTAL === 'admin' ? 'control' : 'driver',
  themePref: saved('theme') ?? 'auto',
  activePanel: 'map',
  vehicle: saved('vehicle') ?? { type: 'ambulance' },
  a11y: saved('a11y') ?? false,
  trackToken: params.get('track'),
  lastApiMs: null,
  hospitals: [],
  hospital: null,
  trip: null,
  path: null,
  progress: 0,
  next: 1,
  offRoute: false,
  routing: false,
  watching: false,
  gpsState: 'idle',
  fix: null,
  sent: null,
  lastDriverGpsAt: 0,
  online: true,
  keepUntil: 0,
  reports: [],
  reportsAt: 0,
  incidents: [],
  signals: [],
  roads: [],
  roadsAt: 0,
  heading: 0,
  listedFrom: null,
  // Organization Admin Fleet state
  fleetOverview: null,
  fleetTrips: [],
  fleetLoading: false,
  fleetError: null,
  fleetAt: 0,
  selectedAmbulanceId: null,
  selectedTripId: null,
  controlQuery: '',
  controlStatusFilter: 'all',
  controlSeverityFilter: 'all',
  adminQuery: '',
  adminStatusFilter: 'all',
  statsFilter: 'all',
  lastStatsData: null,
  devAccounts: [],
  driverDashboard: null
};

const rawApi = createApi(() => state.key, () => state.token);
const api = async (method, path, body) => {
  const t0 = performance.now();
  try {
    return await rawApi(method, path, body);
  } finally {
    state.lastApiMs = Math.round(performance.now() - t0);
  }
};
const authApi = createClient({ getToken: () => state.token, prefix: '/v1' });
const fleetApi = createClient({ getToken: () => state.token, prefix: '/v1/fleet' });
const driverApi = createClient({ getToken: () => state.token, prefix: '/v1/driver' });

const voice = createVoiceController({
  enabled: saved('voiceEnabled') ?? false,
  muted: saved('voiceMuted') ?? false,
  lang: saved('voiceLang') ?? 'en-IN',
  onChange: () => renderVoiceControls()
});

const map = createNavMap(byId('nav-map'), {
  getKey: () => state.key,
  getToken: () => state.token,
  onSelectAmbulance: (ambId) => selectControlAmbulance(ambId, { openPanel: 'navigation' })
});

let queue = Promise.resolve();
let tripEpoch = 0;
const serial = (work) => (queue = queue.then(work, work));

let toastTimer;
let lastToast = '';
function toast(message, options = {}) {
  const { type = 'info', undo } = typeof options === 'function' ? { undo: options } : options;
  if (!message) return;
  const el = byId('toast');
  if (!el) return;
  const sig = `${type}:${message}`;
  if (sig === lastToast && !el.classList.contains('hidden')) return;
  lastToast = sig;
  el.dataset.type = type;
  text('toast-text', message);
  show('toast', true);
  show('toast-undo', Boolean(undo));
  byId('toast-undo').onclick = () => {
    show('toast', false);
    undo();
  };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    show('toast', false);
    lastToast = '';
  }, 8000);
}

function confirmAction({ title, message, confirmLabel = 'Confirm' }) {
  return new Promise((resolve) => {
    const dialog = byId('confirm-dialog');
    text('confirm-title', title);
    text('confirm-message', message);
    text('confirm-ok', confirmLabel);
    const done = () => {
      dialog.removeEventListener('close', done);
      resolve(dialog.returnValue === 'ok');
    };
    dialog.addEventListener('close', done);
    dialog.returnValue = 'cancel';
    dialog.showModal();
  });
}

// --- Panels & Mode ----------------------------------------------------------

const PANELS = ['search', 'navigation', 'trips', 'incidents', 'fuel', 'maintenance', 'chat', 'notifications', 'help', 'history', 'profile'];

const CAP_FUEL_KEY = 'mediroute.captain.fuel';
const CAP_MAINT_KEY = 'mediroute.captain.maint';
const CAP_CHAT_KEY = 'mediroute.captain.chat';
const CAP_NOTIF_KEY = 'mediroute.captain.notifs';

function readStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function writeStore(key, val) {
  localStorage.setItem(key, JSON.stringify(val));
}
function defaultNotifs() {
  return readStore(CAP_NOTIF_KEY, [
    { id: 'n1', title: 'Fleet Control Ready', body: 'All routing corridors and Valhalla traffic tiles active.', at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
    { id: 'n2', title: 'Maintenance Reminder', body: 'Log pre-shift vehicle inspection in Service tab.', at: 'Today' }
  ]);
}
function pushNotif(title, body) {
  const list = defaultNotifs();
  list.unshift({ id: String(Date.now()), title, body, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
  writeStore(CAP_NOTIF_KEY, list.slice(0, 25));
}

function renderCaptainWorkspace() {
  const fuelLogs = readStore(CAP_FUEL_KEY, []);
  const maintLogs = readStore(CAP_MAINT_KEY, []);
  const chatMsgs = readStore(CAP_CHAT_KEY, [
    { id: 'c0', from: 'Superadmin', text: 'Welcome Captain. Report any road closures or fuel logs here.', at: 'Dispatch' }
  ]);
  const notifs = defaultNotifs();

  const totalL = fuelLogs.reduce((s, r) => s + Number(r.liters || 0), 0);
  const totalCost = fuelLogs.reduce((s, r) => s + Number(r.cost || 0), 0);
  const summaryEl = byId('drv-fuel-summary');
  if (summaryEl) {
    summaryEl.replaceChildren(
      h('div', { class: 'drv-stat-card' }, h('span', null, 'Total Refills'), h('strong', null, String(fuelLogs.length))),
      h('div', { class: 'drv-stat-card' }, h('span', null, 'Fuel Logged'), h('strong', null, `${totalL.toFixed(1)} L`)),
      h('div', { class: 'drv-stat-card' }, h('span', null, 'Fuel Spend'), h('strong', null, `₹${totalCost.toFixed(0)}`))
    );
  }
  const drvFuelEl = byId('drv-fuel-list');
  if (drvFuelEl) {
    drvFuelEl.replaceChildren(
      ...(fuelLogs.length
        ? fuelLogs.map((r) =>
            h('li', { class: 'mr-list-item' }, h('strong', null, `${r.liters} L · ₹${r.cost}`), h('span', { class: 'mr-note' }, `${r.vehicle} · ${r.odo} km · ${r.at}`))
          )
        : [h('li', { class: 'mr-note' }, 'No fuel refills logged yet.')])
    );
  }
  const drvMaintEl = byId('drv-maint-list');
  if (drvMaintEl) {
    drvMaintEl.replaceChildren(
      ...(maintLogs.length
        ? maintLogs.map((r) =>
            h('li', { class: 'mr-list-item' }, h('strong', null, `${r.type} · ₹${r.cost}`), h('span', { class: 'mr-note' }, `${r.vehicle} · ${r.odo} km${r.notes ? ` · ${r.notes}` : ''} · ${r.at}`))
          )
        : [h('li', { class: 'mr-note' }, 'No maintenance records logged yet.')])
    );
  }
  const renderChat = (el, mineName) => {
    if (!el) return;
    el.replaceChildren(
      ...chatMsgs.map((m) =>
        h('div', { class: `mr-chat-msg ${m.from === mineName ? 'is-mine' : ''}` }, h('strong', null, m.from), h('p', null, m.text), h('small', null, m.at))
      )
    );
    el.scrollTop = el.scrollHeight;
  };
  renderChat(byId('drv-chat-thread'), 'Captain');
  renderChat(byId('sa-chat-thread'), 'Superadmin');

  const renderNotifs = (el) => {
    if (!el) return;
    el.replaceChildren(
      ...notifs.map((n) => h('li', { class: 'mr-list-item' }, h('strong', null, n.title), h('span', { class: 'mr-note' }, `${n.body} · ${n.at}`)))
    );
  };
  renderNotifs(byId('drv-notif-list'));
  renderNotifs(byId('sa-notif-list'));

  text('sa-notif-badge', String(notifs.length));
  text('sa-chat-badge', String(chatMsgs.length));
}

function openPanel(name) {
  const target = PANELS.includes(name) ? name : 'map';
  state.activePanel = target;
  for (const id of PANELS) {
    byId(`panel-${id}`)?.classList.toggle('is-open', id === target);
  }
  for (const btn of document.querySelectorAll('.mr-nav-btn')) {
    btn.classList.toggle('is-active', btn.dataset.nav === target);
  }
  if (target === 'search' && state.mode === 'driver' && !state.hospitals.length) loadHospitals();
  if (target === 'search' && state.mode === 'control') renderControlSearch();
  if (target === 'trips' && state.mode === 'control') loadFleet({ force: true });
  if (target === 'incidents') renderIncidentsPanel();
  if (target === 'history') refreshStats();
  if (target === 'profile') renderProfile();
  if (['fuel', 'maintenance', 'chat', 'notifications'].includes(target)) renderCaptainWorkspace();
  setTimeout(() => map.resize(), 60);
}

function setThemePref(nextPref, { announce = true } = {}) {
  state.themePref = ['auto', 'light', 'dark'].includes(nextPref) ? nextPref : 'auto';
  save('theme', state.themePref);
  applyTheme();
  if (announce) {
    const resolved = resolveTheme(state.themePref);
    const label =
      state.themePref === 'auto' ? `Auto (${resolved === 'dark' ? 'Night' : 'Day'})` : resolved === 'dark' ? 'Dark' : 'Light';
    toast(`Theme: ${label}.`, { type: 'info' });
  }
}

let lastAppliedTheme = '';
function applyTheme() {
  const resolved = resolveTheme(state.themePref);
  document.documentElement.dataset.theme = resolved;
  const appEl = document.querySelector('.mr-app');
  if (appEl) appEl.dataset.theme = resolved;
  map.setTheme(resolved);

  const iconEl = byId('theme-icon');
  if (iconEl) {
    const iconName = state.themePref === 'auto' ? 'sun-moon' : state.themePref === 'dark' ? 'moon' : 'sun';
    setIcon(iconEl, iconName);
  }
  const themeBtn = byId('btn-theme');
  if (themeBtn) {
    const label =
      state.themePref === 'auto' ? `Auto (${resolved === 'dark' ? 'Dark' : 'Light'})` : resolved === 'dark' ? 'Dark' : 'Light';
    themeBtn.title = `Theme: ${label}`;
    themeBtn.setAttribute('aria-label', `Theme: ${label}. Click to switch.`);
  }
  for (const btn of document.querySelectorAll('[data-set-theme]')) {
    btn.classList.toggle('is-active', btn.dataset.setTheme === state.themePref);
  }
  text(
    'theme-status-text',
    state.themePref === 'auto'
      ? `Auto mode active — currently ${resolved === 'dark' ? 'Dark (Night)' : 'Light (Day)'}.`
      : `Manual ${resolved === 'dark' ? 'Dark' : 'Light'} theme active.`
  );
  if (lastAppliedTheme && lastAppliedTheme !== resolved) {
    renderMap();
  }
  lastAppliedTheme = resolved;
}

function setMode(nextMode) {
  const mode = nextMode === 'control' ? 'control' : 'driver';
  if (mode === 'control' && state.clientRole !== 'admin') {
    toast('Superadmin access key required for Control Room.', { type: 'warning' });
    return;
  }
  if (state.mode === mode) return;
  state.mode = mode;
  save('mode', mode);
  if (mode === 'control') {
    loadFleet({ force: true });
    refreshStats();
  }
  render();
  toast(mode === 'control' ? 'Switched to Superadmin Control Room.' : 'Switched to Driver interface.', {
    type: 'info'
  });
}

const hasAuth = () => Boolean(state.token || state.key);

async function fetchMe() {
  if (!hasAuth()) return;
  if (state.token) {
    try {
      const me = await authApi('GET', '/me');
      state.user = me;
      save(`${AUTH_PREFIX}user`, me);
      const isOrgAdmin =
        me?.role === 'ORGANIZATION_ADMIN' || me?.role === 'SUPER_ADMIN' || me?.role === 'tenant_admin';
      state.clientRole = isOrgAdmin ? 'admin' : 'driver';
      state.mode = PORTAL === 'admin' ? 'control' : 'driver';
      if (isOrgAdmin) {
        if (state.themePref === 'auto') applyTheme('dark');
        connectFleetStream();
      } else {
        disconnectFleetStream();
        await loadDriverDashboard();
      }
      renderAuthPanel();
      return;
    } catch (error) {
      if (error.status === 401) {
        clearAuthSession();
      }
    }
  }
  if (!state.key) return;
  try {
    const me = await api('GET', '/me');
    state.clientRole = me?.role === 'admin' ? 'admin' : 'driver';
    if (state.clientRole !== 'admin') {
      state.mode = 'driver';
      save('mode', 'driver');
    } else if (!saved('mode') || params.get('mode') === 'control') {
      state.mode = 'control';
      save('mode', 'control');
    }
  } catch {
    state.clientRole = 'driver';
    state.mode = 'driver';
  }
}

async function applyAuthSession(session) {
  state.token = session.accessToken;
  state.user = session.user;
  save(`${AUTH_PREFIX}token`, state.token);
  save(`${AUTH_PREFIX}user`, state.user);
  disconnectFleetStream();
  state.fleetOverview = null;
  state.fleetTrips = [];
  state.selectedAmbulanceId = null;
  state.selectedTripId = null;
  state.trip = null;
  state.path = null;
  await fetchMe();
  await resume();
  loadHospitals();
  loadReports();
  loadTraffic();
  if (state.mode === 'control') await loadFleet({ force: true });
  render();
  setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
}

function clearAuthSession() {
  disconnectFleetStream();
  state.token = '';
  state.user = null;
  state.driverDashboard = null;
  state.fleetOverview = null;
  state.fleetTrips = [];
  state.selectedAmbulanceId = null;
  state.selectedTripId = null;
  state.clientRole = 'driver';
  state.mode = 'driver';
  save(`${AUTH_PREFIX}token`, null);
  save(`${AUTH_PREFIX}user`, null);
  renderAuthPanel();
}

async function loadDriverDashboard() {
  if (!state.token || state.user?.role !== 'DRIVER') return;
  try {
    state.driverDashboard = await driverApi('GET', '/dashboard');
  } catch {
    state.driverDashboard = null;
  }
}

async function loginWithCredentials(email, password) {
  const errEl = byId('auth-login-error');
  if (errEl) show('auth-login-error', false);
  try {
    const session = await authApi('POST', '/auth/login', { email, password });
    await applyAuthSession(session);
    toast(`Signed in as ${session.user.fullName} (${session.user.role})`, { type: 'success' });
    openPanel('map');
  } catch (error) {
    if (errEl) {
      text('auth-login-error', error.message);
      show('auth-login-error', true);
    }
  }
}

async function loginWithDevAccount(userId) {
  try {
    const session = await authApi('POST', '/auth/dev-login', { userId });
    await applyAuthSession(session);
    toast(`Switched to ${session.user.fullName} (${session.user.role})`, { type: 'success' });
    openPanel('map');
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

async function signOut() {
  try {
    if (state.token) await authApi('POST', '/auth/logout');
  } catch {
    // Ignore network error on logout
  }
  clearAuthSession();
  state.key = '';
  save('key', null);
  window.location.replace('/');
}

function renderAuthPanel() {
  const signedIn = Boolean(state.user && state.token);
  show('auth-signed-in', signedIn);
  show('auth-login-block', !signedIn);
  if (signedIn && byId('auth-user-dl')) {
    const amb = state.user.ambulance ?? state.driverDashboard?.ambulance;
    const rows = [
      ['Name', state.user.fullName],
      ['Email', state.user.email],
      ['Role', state.user.role],
      ['Organization', state.user.tenant?.name ?? '—'],
      ...(amb
        ? [
            ['Vehicle', `${amb.displayName || amb.callSign} (${amb.callSign})`],
            ['Fuel Config', `${amb.fuelConsumptionLPer100km ?? 14} L/100km (Estimated)`]
          ]
        : [])
    ];
    byId('auth-user-dl').replaceChildren(...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, String(v))]));
  }
}

// --- Voice Controls ---------------------------------------------------------

let lastLangKey = '';
function renderVoiceControls() {
  const v = voice.snapshot();
  const voiceIconEl = byId('voice-icon');
  if (voiceIconEl) {
    setIcon(voiceIconEl, !v.supported || !v.enabled || v.muted ? 'volume-x' : 'volume-2');
  }
  const statusMap = {
    unsupported: 'Web Speech Synthesis is not supported on this device/browser.',
    off: 'Voice navigation is off.',
    muted: 'Voice navigation is muted.',
    ready: v.exactVoice ? `Voice ready (${v.lang}).` : `Voice ready (fallback — ${v.lang} voice not installed).`,
    speaking: 'Speaking navigation instruction…',
    error: v.lastError || 'Speech synthesis failed on this device.'
  };
  text('voice-status-text', statusMap[v.status] ?? 'Voice status unknown.');

  const enableBtn = byId('btn-voice-enable');
  if (enableBtn) {
    enableBtn.disabled = !v.supported;
    enableBtn.textContent = v.enabled ? 'Voice: On' : 'Voice: Off';
    enableBtn.classList.toggle('is-on', v.enabled);
  }
  const muteBtn = byId('btn-voice-mute');
  if (muteBtn) {
    muteBtn.disabled = !v.supported || !v.enabled;
    muteBtn.textContent = v.muted ? 'Muted' : 'Unmuted';
    muteBtn.classList.toggle('is-on', v.enabled && !v.muted);
  }
  const testBtn = byId('btn-voice-test');
  if (testBtn) testBtn.disabled = !v.supported || !v.enabled || v.muted;

  const langSelect = byId('voice-lang');
  if (langSelect) {
    const langs = voice.getLanguages();
    langSelect.disabled = !v.supported;
    const langKey = langs.map((l) => `${l.code}:${l.available}`).join('|');
    if (langKey !== lastLangKey) {
      lastLangKey = langKey;
      langSelect.replaceChildren(
        ...langs.map((l) => h('option', { value: l.code }, l.label))
      );
    }
    if (langSelect.value !== v.lang) langSelect.value = v.lang;
  }
}

function toggleVoiceMuteQuick() {
  const v = voice.snapshot();
  if (!v.supported) {
    return toast('Speech output is not supported in this browser.', { type: 'warning' });
  }
  if (!v.enabled) {
    voice.setEnabled(true);
    voice.setMuted(false);
    save('voiceEnabled', true);
    save('voiceMuted', false);
    const res = voice.testSpeak();
    toast(res.ok ? 'Voice navigation enabled.' : res.reason, { type: res.ok ? 'info' : 'warning' });
  } else {
    const nextMuted = !v.muted;
    voice.setMuted(nextMuted);
    save('voiceMuted', nextMuted);
    toast(nextMuted ? 'Voice muted.' : 'Voice unmuted.', { type: 'info' });
  }
  renderVoiceControls();
}

function toggleA11y() {
  state.a11y = !state.a11y;
  save('a11y', state.a11y);
  document.querySelector('.mr-app').classList.toggle('drv-a11y', state.a11y);
  const btn = byId('btn-a11y');
  if (btn) btn.textContent = state.a11y ? 'High Contrast: On' : 'High Contrast: Off';
  toast(state.a11y ? 'High contrast mode enabled.' : 'High contrast mode disabled.', { type: 'info' });
}

// --- Share & Tracked Trip ---------------------------------------------------

async function shareActiveTrip() {
  if (!state.trip) return;
  try {
    const { token } = await api('POST', `/trips/${state.trip.tripId}/share`);
    const url = `${window.location.origin}/?track=${encodeURIComponent(token)}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    toast('Tracking link copied (valid for 6 hours).', { type: 'success' });
  } catch (error) {
    fail(error);
  }
}

async function loadTrackedTrip() {
  if (!state.trackToken) return;
  try {
    const res = await fetch(`/v1/nav/track/${encodeURIComponent(state.trackToken)}`);
    const payload = await res.json();
    if (!res.ok) throw new Error(payload?.error?.message ?? 'Tracking link expired or invalid.');
    const d = payload.data;
    document.querySelector('.mr-rail').classList.add('hidden');
    document.querySelector('.mr-topbar').classList.add('hidden');
    show('track-card', true);
    const st = byId('track-status');
    st.textContent = d.status === 'active' ? 'En route' : 'Completed';
    st.dataset.status = d.status;
    byId('track-figures').replaceChildren(
      h('span', null, `${d.route.distanceKm} km`),
      h('span', null, duration(d.route.durationSeconds))
    );
    text(
      'track-updated',
      d.lastPosition
        ? `Last GPS update: ${formatTime(new Date(d.lastPosition.at).toISOString())}`
        : 'Waiting for ambulance GPS update…'
    );
    const steps = [
      `Trip started: ${formatTime(d.timeline.createdAt)}`,
      ...(d.timeline.rerouteHistory ?? []).map((e) => `Rerouted (${e.severity}): ${formatTime(e.at)}`),
      d.timeline.endedAt ? `Completed: ${formatTime(d.timeline.endedAt)}` : `Status: ${d.timeline.etaSeverity} zone`
    ];
    byId('track-timeline').replaceChildren(...steps.map((s) => h('li', null, s)));
    text('track-emergency-dest', `Hospital destination: ${formatPoint(d.destination)}`);
    map.show({
      key: `track:${d.route.geometry.length}`,
      path: measure(d.route.geometry),
      position: d.lastPosition ? { ...d.lastPosition, heading: 0, next: 1 } : pointAt(measure(d.route.geometry), 0),
      accuracy: null,
      driving: false,
      hospital: { ...d.destination, name: 'Hospital' },
      offer: null,
      reports: [],
      incidents: [],
      roads: []
    });
  } catch (error) {
    show('track-card', true);
    text('track-updated', error.message);
  }
}

function exitSuperadmin() {
  if (state.token) {
    signOut();
    return;
  }
  state.key = '';
  state.clientRole = 'driver';
  state.mode = 'driver';
  save('key', null);
  save('mode', 'driver');
  renderProfile();
  render();
  toast('Signed out of Superadmin.', { type: 'info' });
}

function formatHoursElapsed(startedAt) {
  if (!startedAt) return '0.00 hrs (00:00:00)';
  const sec = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const hrs = (sec / 3600).toFixed(2);
  const hh = String(Math.floor(sec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${hrs} hrs (${hh}:${mm}:${ss})`;
}

async function ensureDriverSession() {
  if (state.driverAccount) return true;
  if (!state.user) return false;
  try {
    const data = await api('POST', '/drivers/session', {
      name: state.user.fullName || state.user.name || state.user.email || 'Driver',
      phone: state.user.phone || state.user.email,
      email: state.user.email || null
    });
    state.driverAccount = data.driver;
    state.driverVehicles = data.vehicles ?? [];
    state.activeVehicle = state.driverVehicles[0] ?? null;
    state.vehicleDutyEnabled = Boolean(state.activeVehicle?.dutyEnabled);
    if (state.activeVehicle) state.vehicle = { type: state.activeVehicle.vehicleType || 'ambulance' };
    save('driverAccount', state.driverAccount);
    save('driverVehicles', state.driverVehicles);
    save('activeVehicle', state.activeVehicle);
    save('vehicleDutyEnabled', state.vehicleDutyEnabled);
    save('vehicle', state.vehicle);
    if (state.vehicleDutyEnabled && !state.watching && navigator.geolocation) toggleGps();
    return true;
  } catch {
    return false;
  }
}

function renderLogbookTelemetry() {
  const dl = byId('logbook-dl');
  const toggleBtn = byId('btn-logbook-toggle');
  const v = state.activeVehicle;
  const drv = state.driverAccount;
  if (toggleBtn) {
    toggleBtn.disabled = !v;
    toggleBtn.textContent = state.vehicleDutyEnabled ? 'Disable Logbook' : 'Enable Logbook';
    toggleBtn.classList.toggle('is-enabled', state.vehicleDutyEnabled);
  }
  if (!dl || !drv) return;
  const gpsText = state.fix
    ? `${state.fix.latitude.toFixed(5)}, ${state.fix.longitude.toFixed(5)} (±${Math.round(state.fix.accuracy)} m)`
    : state.watching
      ? 'Acquiring GPS…'
      : 'GPS Off';
  const totalHrs = v?.totalRunningSeconds ? (v.totalRunningSeconds / 3600).toFixed(2) : '0.00';
  const rows = [
    ['Duty Status', state.vehicleDutyEnabled ? 'ON DUTY (Logbook Active)' : 'OFF DUTY'],
    ['Shift Hours', state.vehicleDutyEnabled ? formatHoursElapsed(v?.dutyStartedAt) : '0.00 hrs (Off Duty)'],
    ['Total Logged', `${totalHrs} hrs · ${v?.completedTrips ?? 0} trips · ${(Number(v?.totalDistanceKm) || 0).toFixed(1)} km`],
    ['Active Vehicle', v ? `${v.vehicleCode} · ${v.callSign}` : 'No vehicle registered yet'],
    ['GPS Location', gpsText],
    ['Phone / Email', `${drv.phone || '—'}${drv.email ? ` · ${drv.email}` : ''}`]
  ];
  dl.replaceChildren(...rows.flatMap(([k, val]) => [h('dt', null, k), h('dd', null, val)]));
}

function renderDriverModal() {
  const loggedIn = Boolean(state.driverAccount);
  show('driver-auth-section', !loggedIn);
  show('vehicle-section', loggedIn);
  if (!loggedIn) {
    const isReg = state.driverAuthMode === 'register';
    show('drv-name-field', isReg);
    show('drv-email-field', isReg);
    text('driver-auth-submit', isReg ? 'Register Driver' : 'Login');
    for (const btn of document.querySelectorAll('[data-drv-auth]')) {
      btn.classList.toggle('is-active', btn.dataset.drvAuth === state.driverAuthMode);
    }
    return;
  }
  text('driver-signed-banner', `Driver: ${state.driverAccount.name} (${state.driverAccount.phone})`);
  renderLogbookTelemetry();
  const listEl = byId('driver-vehicle-list');
  if (listEl) {
    if (!state.driverVehicles.length) {
      listEl.replaceChildren(h('li', { class: 'mr-note' }, 'No vehicles registered yet. Register one below.'));
    } else {
      listEl.replaceChildren(
        ...state.driverVehicles.map((v) =>
          h(
            'li',
            null,
            h(
              'button',
              {
                type: 'button',
                class: state.activeVehicle?.id === v.id ? 'is-selected' : '',
                onclick: () => {
                  state.activeVehicle = v;
                  state.vehicle = { type: v.vehicleType || 'ambulance' };
                  state.vehicleDutyEnabled = Boolean(v.dutyEnabled);
                  save('activeVehicle', v);
                  save('vehicle', state.vehicle);
                  save('vehicleDutyEnabled', state.vehicleDutyEnabled);
                  renderDriverModal();
                  renderProfile();
                  render();
                  toast(`Selected ${v.vehicleCode} (${v.callSign}).`, { type: 'info' });
                }
              },
              h('strong', null, `${v.vehicleCode} · ${v.callSign}`),
              h('span', null, `${v.vehicleType} · ${v.dutyEnabled ? 'On Duty (Enabled)' : 'Off Duty'}`)
            )
          )
        )
      );
    }
  }
}

let logbookTimer = null;
async function openDriverModal() {
  show('driver-auth-error', false);
  show('vehicle-reg-error', false);
  await ensureDriverSession();
  renderDriverModal();
  const dlg = byId('driver-modal');
  if (!dlg.open) dlg.showModal();
  if (!logbookTimer) {
    logbookTimer = setInterval(() => {
      if (byId('driver-modal')?.open && state.driverAccount) renderLogbookTelemetry();
      else {
        clearInterval(logbookTimer);
        logbookTimer = null;
      }
    }, 1000);
  }
}

async function toggleVehicleEnable() {
  await ensureDriverSession();
  if (!state.driverAccount || !state.activeVehicle) {
    await openDriverModal();
    toast(
      state.driverAccount
        ? 'Register or select a vehicle in your Logbook to get a Vehicle ID.'
        : 'Login once to start your Driver & Vehicle Logbook.',
      { type: 'info' }
    );
    return;
  }
  const nextEnabled = !state.vehicleDutyEnabled;
  try {
    const updated = await api('POST', `/vehicles/${state.activeVehicle.id}/duty`, { enabled: nextEnabled });
    state.activeVehicle = updated;
    state.vehicleDutyEnabled = Boolean(updated.dutyEnabled);
    state.driverVehicles = state.driverVehicles.map((v) => (v.id === updated.id ? updated : v));
    save('activeVehicle', updated);
    save('driverVehicles', state.driverVehicles);
    save('vehicleDutyEnabled', state.vehicleDutyEnabled);
    if (state.vehicleDutyEnabled && !state.watching) toggleGps();
    const postVehLoc = (locFix) => {
      if (!locFix || !Number.isFinite(locFix.latitude) || !Number.isFinite(locFix.longitude)) return;
      state.vehicleSentAt = Date.now();
      api('POST', `/vehicles/${updated.id}/location`, {
        latitude: locFix.latitude,
        longitude: locFix.longitude,
        accuracy: locFix.accuracy ?? 50,
        ...(locFix.speed !== null && locFix.speed >= 0 && { speedKph: Math.min(300, locFix.speed * 3.6) })
      }).catch(() => {});
    };
    if (state.vehicleDutyEnabled) {
      if (state.fix) {
        postVehLoc(state.fix);
      } else if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const fresh = {
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy: pos.coords.accuracy,
              speed: pos.coords.speed,
              heading: pos.coords.heading,
              at: pos.timestamp || Date.now()
            };
            state.fix = fresh;
            state.gpsState = 'acquired';
            postVehLoc(fresh);
            render();
          },
          () => {},
          { enableHighAccuracy: true, maximumAge: 10000, timeout: 10000 }
        );
      }
    }
    renderDriverModal();
    renderProfile();
    render();
    toast(
      state.vehicleDutyEnabled
        ? `Vehicle ${updated.vehicleCode} ENABLED (Logbook On Duty). Tracking vehicle GPS.`
        : `Vehicle ${updated.vehicleCode} disabled (Off Duty). Phone GPS will not log as vehicle location.`,
      { type: state.vehicleDutyEnabled ? 'success' : 'info' }
    );
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

function signOutDriver() {
  state.driverAccount = null;
  state.driverVehicles = [];
  state.activeVehicle = null;
  state.vehicleDutyEnabled = false;
  save('driverAccount', null);
  save('driverVehicles', null);
  save('activeVehicle', null);
  save('vehicleDutyEnabled', false);
  renderProfile();
  render();
  toast('Driver signed out.', { type: 'info' });
}

function fail(error) {
  if (error.status === 401 && state.key) {
    exitSuperadmin();
    toast('Superadmin session expired. Please log in again from the home page.', { type: 'warning' });
    return;
  }
  state.online = error.status !== 0;
  toast(error.message, { type: 'error' });
  render();
}

// --- Driver Trip Lifecycle --------------------------------------------------

function applyTrip(trip) {
  const route = trip.route;
  const previous = state.trip?.route;
  const changed =
    Boolean(trip.changed) ||
    !previous ||
    previous.distanceKm !== route.distanceKm ||
    previous.geometry.length !== route.geometry.length ||
    String(previous.geometry[0]) !== String(route.geometry[0]) ||
    String(previous.geometry.at(-1)) !== String(route.geometry.at(-1));
  state.trip = trip;
  if (state.hospital) save('offlineRoute', { trip, hospital: state.hospital, savedAt: Date.now() });
  if (changed) {
    state.path = measure(route.geometry);
    Object.assign(state, { progress: 0, next: 1, offRoute: false });
    voice.resetDedup();
    followRoute();
  }
}

function clearTrip() {
  tripEpoch += 1;
  Object.assign(state, { trip: null, path: null, hospital: null, offRoute: false, routing: false });
  save('trip', null);
  save('offlineRoute', null);
  voice.stop();
  render();
  loadHospitals();
}

function followRoute() {
  const { path, fix } = state;
  if (!path || !usable(fix)) return;
  const { offKm, progress, next } = snap(path, fix);
  state.offRoute = offKm > Math.max(0.05, fix.accuracy / 1000);
  if (!state.offRoute) Object.assign(state, { progress, next });
}

function startTrip() {
  const { hospital, fix, vehicle } = state;
  if (state.routing) return;
  state.routing = true;
  text('finder-note', `Calculating route to ${hospital.name}…`);
  return serial(async () => {
    if (state.trip || state.hospital !== hospital) {
      state.routing = false;
      return;
    }
    const epoch = ++tripEpoch;
    try {
      const trip = await api('POST', '/trips', {
        origin: { latitude: fix.latitude, longitude: fix.longitude },
        destination: { latitude: hospital.latitude, longitude: hospital.longitude },
        vehicle,
        vehicleId: state.activeVehicle?.id ?? null
      });
      if (epoch !== tripEpoch) return;
      state.online = true;
      state.sent = null;
      save('trip', { tripId: trip.tripId, hospital });
      applyTrip(trip);
      openPanel('map');
      toast(`Trip started to ${hospital.name}.`, { type: 'success' });
    } catch (error) {
      if (epoch !== tripEpoch) return;
      state.hospital = null;
      fail(error);
    } finally {
      state.routing = false;
    }
    text('finder-note', '');
    render();
  });
}

async function emergencyNav() {
  if (state.routing) {
    toast('Calculating route, please wait…', { type: 'info' });
    return;
  }
  if (state.hospitals.length) return choose(state.hospitals[0]);
  await loadHospitals();
  if (state.hospitals.length) choose(state.hospitals[0]);
  else toast('No nearby hospital found.', { type: 'error' });
}

function validHospitalCoords(hospital) {
  return (
    Number.isFinite(hospital?.latitude) &&
    Number.isFinite(hospital?.longitude) &&
    Math.abs(hospital.latitude) <= 90 &&
    Math.abs(hospital.longitude) <= 180 &&
    !(hospital.latitude === 0 && hospital.longitude === 0)
  );
}

function isSameHospital(a, b) {
  return Boolean(a && b && a.latitude === b.latitude && a.longitude === b.longitude && a.name === b.name);
}

async function choose(hospital) {
  if (state.routing) {
    toast('Calculating route, please wait…', { type: 'info' });
    return;
  }
  if (!validHospitalCoords(hospital)) {
    toast('Destination coordinates are invalid or missing.', { type: 'error' });
    text('finder-note', `Cannot route to ${hospital?.name ?? 'hospital'}: invalid coordinates.`);
    return;
  }
  if (state.trip && isSameHospital(state.hospital, hospital)) {
    openPanel('navigation');
    toast(`Already navigating to ${hospital.name}.`, { type: 'info' });
    return;
  }
  if (state.trip) {
    const oldTripId = state.trip.tripId;
    tripEpoch += 1;
    Object.assign(state, { trip: null, path: null, offRoute: false });
    save('trip', null);
    save('offlineRoute', null);
    voice.stop();
    await serial(async () => {
      try {
        await api('POST', `/trips/${oldTripId}/end`);
      } catch {
        // Ignore if already ended on server.
      }
    });
  }
  state.hospital = hospital;
  renderHospitalsList();
  if (initialUsable(state.fix) && !isStale(state.fix)) {
    if (!usable(state.fix)) {
      toast(`GPS accuracy is ±${Math.round(state.fix.accuracy)} m. Starting route; live updates wait for ≤ 100 m.`, {
        type: 'warning'
      });
    }
    return startTrip();
  }
  text('finder-note', `Acquiring GPS location, then routing to ${hospital.name}…`);
  if (!state.watching) toggleGps();
  if (!state.watching) state.hospital = null;
  render();
}

function sendPosition() {
  const { trip, fix } = state;
  if (!trip || !shouldSend(fix, state.sent)) return;
  state.sent = { at: fix.at, sentAt: Date.now() };
  const { latitude, longitude, accuracy, speed } = fix;
  const epoch = tripEpoch;
  serial(async () => {
    if (epoch !== tripEpoch || state.trip?.tripId !== trip.tripId) return;
    try {
      const update = await api('POST', `/trips/${trip.tripId}/positions`, {
        latitude,
        longitude,
        accuracy,
        ...(speed !== null && speed >= 0 && { speedKph: Math.min(300, speed * 3.6) })
      });
      if (epoch !== tripEpoch || state.trip?.tripId !== trip.tripId) return;
      state.online = true;
      applyTrip(update);
      const sev = update.summary?.etaSeverity;
      const delayMin = Math.max(1, Math.round((update.summary?.etaDiffSeconds ?? 0) / 60));
      if (update.changed) {
        toast('Route recalculated after deviation.', { type: 'warning' });
        voice.speakInstruction('reroute', {}, { key: `reroute:${Date.now()}` });
      } else if (update.offer?.reason === 'blocked_ahead') {
        toast('Blockage affects your route. Alternative ready.', { type: 'warning' });
      } else if (update.offer?.reason === 'faster' && (sev === 'critical' || sev === 'emergency')) {
        toast(`Critical delay (+${delayMin} min). New route recommended.`, { type: 'error' });
      } else if (update.offer?.reason === 'faster') {
        toast(`ETA increased by ${delayMin} min. Alternative route found.`, { type: 'info' });
      } else if (update.summary?.noAlternativeAvailable) {
        toast('Critical delay detected. No suitable alternative route found.', { type: 'warning' });
      } else if (update.delayAlert?.askDriverObstacle) {
        toast(update.delayAlert.message, {
          type: 'warning',
          undo: () => report('blocked', 'Driver confirmed obstacle due to ETA delay'),
        });
      }
      if (state.activePanel === 'history') refreshStats();
      render();
    } catch (error) {
      if (epoch !== tripEpoch) return;
      if (error.status === 404 || error.status === 409) clearTrip();
      fail(error);
    }
  });
}

function acceptOffer() {
  const { trip } = state;
  serial(async () => {
    if (!trip?.offer) return;
    try {
      applyTrip(await api('POST', `/trips/${trip.tripId}/accept`, { offerId: trip.offer.offerId }));
      toast('Route updated successfully.', { type: 'success' });
    } catch (error) {
      fail(error);
    }
    render();
  });
}

function keepCurrent() {
  if (state.trip.offer.reason === 'faster') state.keepUntil = Date.now() + KEEP_CURRENT_MS;
  state.trip = { ...state.trip, offer: null };
  render();
}

async function endTrip() {
  const { trip } = state;
  if (!trip) return;
  const confirmed = await confirmAction({
    title: 'End active trip?',
    message: 'Navigation and live position updates for this trip will stop.',
    confirmLabel: 'End trip'
  });
  if (!confirmed) return;
  serial(async () => {
    try {
      await api('POST', `/trips/${trip.tripId}/end`, {
        vehicleId: state.activeVehicle?.id ?? null
      });
    } catch (error) {
      if (error.status !== 404) return fail(error);
    }
    clearTrip();
    toast('Trip ended.', { type: 'info' });
  });
}

async function resume() {
  const stored = saved('trip');
  if (!stored) return;
  try {
    const trip = await api('GET', `/trips/${stored.tripId}`);
    if (trip.status !== 'active') return save('trip', null);
    state.hospital = stored.hospital;
    applyTrip(trip);
    render();
    if (!state.watching) toggleGps();
  } catch (error) {
    if (error.status === 404) save('trip', null);
    else if (error.status === 0) {
      const cached = saved('offlineRoute');
      if (cached?.trip?.tripId === stored.tripId) {
        state.online = false;
        state.hospital = cached.hospital;
        applyTrip(cached.trip);
        toast('Offline: loaded cached route.', { type: 'warning' });
        render();
        return;
      }
      fail(error);
    } else fail(error);
  }
}

// --- Hospitals & Reports ----------------------------------------------------

const here = () => (usable(state.fix) ? state.fix : HOME);

function renderHospitalsList() {
  const listEl = byId('hospitals');
  if (!listEl) return;
  listEl.replaceChildren(
    ...state.hospitals.map((hospital) =>
      h(
        'li',
        null,
        h(
          'button',
          {
            type: 'button',
            class: isSameHospital(state.hospital, hospital) ? 'is-selected' : '',
            onclick: () => choose(hospital)
          },
          h('strong', null, hospital.name),
          h('span', null, `${hospital.distanceKm} km straight line · ${hospital.latitude.toFixed(4)}, ${hospital.longitude.toFixed(4)}`),
          hospital.address && h('span', null, hospital.address)
        )
      )
    )
  );
}

let listRequest = 0;
async function loadHospitals() {
  const from = here();
  const request = ++listRequest;
  const query = new URLSearchParams({
    latitude: from.latitude,
    longitude: from.longitude,
    q: byId('search').value.trim()
  });
  try {
    const list = await api('GET', `/hospitals?${query}`);
    if (request !== listRequest) return;
    state.online = true;
    state.hospitals = list;
    state.listedFrom = from;
    if (!state.hospital && !state.trip) {
      text(
        'finder-note',
        !list.length
          ? 'No hospital matches.'
          : from === HOME
            ? 'Distances from central Vadodara until GPS is on.'
            : `${list.length} hospital(s) sorted nearest first.`
      );
    }
    renderHospitalsList();
  } catch (error) {
    fail(error);
  }
}

let loadingReports = false;
async function loadReports() {
  state.reportsAt = Date.now();
  if (loadingReports) return;
  loadingReports = true;
  const bounds = new URLSearchParams(map.bounds());
  try {
    const [reports, incidents] = await Promise.all([
      api('GET', `/reports?${bounds}`),
      api('GET', `/incidents?${bounds}`).catch(() => state.incidents)
    ]);
    state.reports = reports;
    state.incidents = incidents;
    state.online = true;
    if (state.activePanel === 'incidents') renderIncidentsPanel();
    render();
  } catch (error) {
    if (error.status !== 401) state.online = error.status !== 0;
  } finally {
    loadingReports = false;
  }
}

let loadingTraffic = false;
async function loadTraffic() {
  state.roadsAt = Date.now();
  if (loadingTraffic) return;
  loadingTraffic = true;
  try {
    state.roads = await api('GET', `/traffic?${new URLSearchParams(map.bounds())}`);
    render();
  } catch (error) {
    if (error.status !== 401) state.online = error.status !== 0;
  } finally {
    loadingTraffic = false;
  }
}

async function loadSignals() {
  try {
    const data = await api('GET', `/signals?${new URLSearchParams(map.bounds())}`);
    state.signals = data?.signals ?? [];
    renderMap();
  } catch {
    // Non-critical: keep existing signals
  }
}

async function report(type, description) {
  const { fix } = state;
  if (!usable(fix) || isStale(fix)) {
    return toast('Start GPS to report where you are.', { type: 'warning' });
  }
  try {
    const res = await api('POST', '/reports', {
      latitude: fix.latitude,
      longitude: fix.longitude,
      type,
      ...(description && { description })
    });
    if (res.deduplicated) {
      toast('Similar blockage already reported nearby (within 100 m).', { type: 'info' });
      return loadReports();
    }
    const { id } = res;
    toast(
      state.trip ? 'Road blockage reported. Checking if your route is affected…' : 'Road blockage reported.',
      {
        type: 'success',
        undo: async () => {
          await api('DELETE', `/reports/${id}`).then(loadReports, fail);
          if (state.trip) state.sent = null;
        }
      }
    );
    if (state.trip) state.sent = null;
    loadReports();
  } catch (error) {
    fail(error);
  }
}

// --- Organization Admin Fleet Data & SSE -----------------------------------

let fleetEventSource = null;
function disconnectFleetStream() {
  if (fleetEventSource) {
    fleetEventSource.close();
    fleetEventSource = null;
  }
}

function connectFleetStream() {
  disconnectFleetStream();
  if (!state.token || state.user?.role !== 'ORGANIZATION_ADMIN') return;
  try {
    const es = new EventSource(`/v1/fleet/stream?token=${encodeURIComponent(state.token)}`);
    es.addEventListener('fleet', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === 'trip_started') toast('A driver started a new trip.', { type: 'info' });
        else if (data.type === 'trip_ended') toast('A trip was completed.', { type: 'success' });
        else if (data.type === 'rerouted') toast('Route deviation / reroute detected.', { type: 'warning' });
        else if (data.type === 'incident_reported') toast(`Incident reported: ${data.type}`, { type: 'warning' });
      } catch {
        // ignore parse errors
      }
      loadFleet({ force: true });
    });
    fleetEventSource = es;
  } catch {
    // Fallback to periodic refresh
  }
}

let loadingFleet = false;
async function loadFleet({ force = false } = {}) {
  if (!hasAuth() || loadingFleet) return;
  if (!force && Date.now() - state.fleetAt < FLEET_EVERY_MS) return;
  loadingFleet = true;
  state.fleetAt = Date.now();
  state.fleetLoading = !state.fleetOverview;
  try {
    if (state.key || (state.token && (state.user?.role === 'ORGANIZATION_ADMIN' || state.user?.role === 'SUPER_ADMIN'))) {
      const [vehicles, summary] = await Promise.all([
        api('GET', '/vehicles').catch(() => []),
        api('GET', '/vehicles/summary').catch(() => null)
      ]);
      state.fleetVehicles = Array.isArray(vehicles) ? vehicles : [];
      state.fleetSummary = summary;
      state.fleetTrips = [];
      state.fleetOverview = null;
      state.fleetError = null;
      state.online = true;
    }
    if (state.clientRole === 'admin' && state.mode === 'control') renderSuperadminShell();
    renderMap();
  } catch (error) {
    state.fleetError = error.message;
    if (error.status !== 401) state.online = error.status !== 0;
  } finally {
    loadingFleet = false;
    state.fleetLoading = false;
  }
}

function matchesFleetFilter(amb, filter) {
  if (filter === 'all') return true;
  if (filter === 'active') return amb.operationalStatus === 'active';
  if (filter === 'idle') return amb.operationalStatus === 'idle';
  if (filter === 'offline') return amb.operationalStatus === 'offline';
  if (filter === 'completed') return amb.completedTripsCount > 0;
  if (filter === 'gps_unavailable') return amb.gps?.freshness !== 'live';
  if (filter === 'deviation') return Boolean(amb.hasRouteDeviation);
  if (filter === 'incident') return Boolean(amb.hasIncidentReported);
  return true;
}

function filteredFleetAmbulances() {
  const list = state.fleetOverview?.ambulances ?? [];
  const q = state.controlQuery.trim().toLowerCase();
  return list.filter((a) => {
    if (!matchesFleetFilter(a, state.controlStatusFilter)) return false;
    const sev = a.activeTrip?.etaSeverity ?? 'normal';
    if (state.controlSeverityFilter !== 'all' && sev !== state.controlSeverityFilter) return false;
    if (!q) return true;
    const hay = `${a.displayName} ${a.callSign} ${a.id} ${a.assignedDriver?.fullName ?? ''} ${a.operationalStatus} ${a.gps?.freshness ?? ''}`.toLowerCase();
    return hay.includes(q);
  });
}

function applyFleetFilter(filter, { openList = false } = {}) {
  state.controlStatusFilter = filter;
  for (const chip of document.querySelectorAll('[data-fleet-filter],[data-status-filter]')) {
    const val = chip.dataset.fleetFilter ?? chip.dataset.statusFilter;
    chip.classList.toggle('is-active', val === filter);
  }
  renderControlFleetList();
  renderControlSearch();
  renderMap();
  if (openList) openPanel('trips');
}

function renderAdminMetrics() {
  const container = byId('admin-metrics-chips');
  if (!container) return;
  if (state.fleetLoading && !state.fleetOverview) {
    container.replaceChildren(h('span', { class: 'mr-metric-pill' }, h('span', null, 'Loading fleet metrics…')));
    return;
  }
  if (state.fleetError && !state.fleetOverview) {
    container.replaceChildren(h('span', { class: 'mr-metric-pill' }, h('span', null, `Error: ${state.fleetError}`)));
    return;
  }
  const m = state.fleetOverview?.metrics;
  if (!m) return;
  const pills = [
    ['Registered', m.totalRegisteredAmbulances, 'all'],
    ['Active', m.activeAmbulances, 'active'],
    ['Idle', m.idleAmbulances, 'idle'],
    ['Offline', m.offlineAmbulances, 'offline'],
    ['Active Trips', m.activeTrips, 'active'],
    ['Completed', m.completedTrips, 'completed'],
    ['Distance', `${m.totalDistanceTravelledKm} km`, 'all'],
    ['Avg ETA', m.averageTripEtaSeconds ? duration(m.averageTripEtaSeconds) : '—', 'active'],
    ['Est. Fuel', `${m.totalEstimatedFuelLitres} L`, 'all'],
    ['Reroutes', m.totalReroutes, 'deviation'],
    ['Incidents', m.activeReportedIncidents, 'incident'],
    ['GPS Live/Stale/Off', `${m.gpsHealth.live}/${m.gpsHealth.stale}/${m.gpsHealth.unavailable}`, 'gps_unavailable'],
    ['Utilization', `${m.fleetUtilizationPct}%`, 'active'],
    ['Deviations', m.routeDeviationCount, 'deviation']
  ];
  container.replaceChildren(
    ...pills.map(([label, val, filter]) =>
      h(
        'button',
        {
          type: 'button',
          class: 'mr-metric-pill',
          onclick: () => applyFleetFilter(filter, { openList: true })
        },
        h('span', null, label),
        h('strong', null, String(val))
      )
    )
  );
}

function selectControlAmbulance(ambulanceId, { openPanel: panelToOpen = null } = {}) {
  state.selectedAmbulanceId = ambulanceId;
  const amb = state.fleetOverview?.ambulances?.find((a) => a.id === ambulanceId);
  if (amb) {
    state.selectedTripId = amb.activeTrip?.tripId ?? null;
    if (amb.activeTrip?.route?.geometry?.length) {
      map.fitPoints(amb.activeTrip.route.geometry);
    } else if (amb.gps?.latitude != null) {
      map.focusPoint(amb.gps.latitude, amb.gps.longitude, 15);
    }
  } else {
    const veh = state.fleetVehicles.find((v) => v.id === ambulanceId);
    if (veh) {
      state.selectedTripId = veh.id;
      if (veh.lastLatitude != null && veh.lastLongitude != null) {
        map.focusPoint(veh.lastLatitude, veh.lastLongitude, 15);
      }
    }
  }
  renderControlFleetList();
  renderControlSearch();
  renderControlNavDetails();
  renderSuperadminShell();
  renderMap();
  if (panelToOpen) openPanel(panelToOpen);
}

function selectControlTrip(tripId, { openPanel: panelToOpen = null } = {}) {
  const amb = state.fleetOverview?.ambulances?.find((a) => a.activeTrip?.tripId === tripId);
  if (amb) return selectControlAmbulance(amb.id, { openPanel: panelToOpen });
  state.selectedTripId = tripId;
  const veh = state.fleetVehicles.find((v) => v.id === tripId);
  if (veh) {
    state.selectedAmbulanceId = veh.id;
    if (veh.lastLatitude != null && veh.lastLongitude != null) {
      map.focusPoint(veh.lastLatitude, veh.lastLongitude, 15);
    }
  }
  renderControlFleetList();
  renderControlSearch();
  renderControlNavDetails();
  renderSuperadminShell();
  renderMap();
  if (panelToOpen) openPanel(panelToOpen);
}

let lastFleetRenderKey = '';
function renderControlFleetList() {
  const list = byId('control-fleet-list');
  if (!list) return;
  const all = state.fleetOverview?.ambulances ?? [];
  const filtered = all.filter((a) => matchesFleetFilter(a, state.controlStatusFilter));
  const m = state.fleetOverview?.metrics;
  text(
    'control-fleet-summary',
    m
      ? `${m.activeAmbulances} active · ${m.idleAmbulances} idle · ${m.offlineAmbulances} offline · ${all.length} vehicles (${state.controlStatusFilter})`
      : 'Loading organization fleet…'
  );
  const key = `${state.selectedAmbulanceId ?? ''}:${state.controlStatusFilter}:${filtered.map((a) => `${a.id}:${a.operationalStatus}:${a.gps?.freshness}:${a.activeTrip?.reroutes ?? 0}`).join('|')}`;
  if (key === lastFleetRenderKey) return;
  lastFleetRenderKey = key;
  if (!filtered.length) {
    list.replaceChildren(h('li', { class: 'mr-note' }, 'No ambulances match this filter.'));
    return;
  }
  list.replaceChildren(
    ...filtered.map((a) => {
      const trip = a.activeTrip;
      return h(
        'li',
        null,
        h(
          'button',
          {
            type: 'button',
            class: a.id === state.selectedAmbulanceId ? 'is-selected' : '',
            onclick: () => selectControlAmbulance(a.id, { openPanel: 'navigation' })
          },
          h('strong', null, `${a.displayName} (${a.callSign}) · ${a.operationalStatus.toUpperCase()}`),
          h(
            'span',
            null,
            trip
              ? `Trip active · ${trip.remainingDistanceKm} / ${trip.route.distanceKm} km · ETA ${duration(trip.etaSeconds)} · Est. ${trip.fuel.estimatedFuelLitres} L`
              : `Driver: ${a.assignedDriver?.fullName ?? 'Unassigned'} · GPS: ${a.gps.freshness} · Net: ${a.networkStatus}`
          ),
          h(
            'span',
            null,
            `Completed: ${a.completedTripsCount} · Fuel Total: ${a.totalFuelConsumedLitres} L · Incidents: ${a.reportedIncidents.length}`
          )
        )
      );
    })
  );
}

function renderControlSearch() {
  const list = byId('control-search-results');
  if (!list) return;
  const matches = filteredFleetAmbulances();
  text('control-search-note', `${matches.length} matching ambulance(s) in organization.`);
  if (!matches.length) {
    list.replaceChildren(h('li', { class: 'mr-note' }, 'No matching ambulances.'));
    return;
  }
  list.replaceChildren(
    ...matches.map((a) =>
      h(
        'li',
        null,
        h(
          'button',
          {
            type: 'button',
            class: a.id === state.selectedAmbulanceId ? 'is-selected' : '',
            onclick: () => selectControlAmbulance(a.id, { openPanel: 'navigation' })
          },
          h('strong', null, `${a.displayName} · ${a.operationalStatus}`),
          h('span', null, `Driver: ${a.assignedDriver?.fullName ?? 'Unassigned'} · GPS: ${a.gps.freshness} · Net: ${a.networkStatus}`),
          h(
            'span',
            null,
            a.activeTrip
              ? `ETA ${duration(a.activeTrip.etaSeconds)} · Reroutes: ${a.activeTrip.reroutes}`
              : `Last seen: ${a.lastSeenAt ? formatTime(a.lastSeenAt) : 'Never'}`
          )
        )
      )
    )
  );
}

function renderControlNavDetails() {
  const amb = state.fleetOverview?.ambulances?.find((a) => a.id === state.selectedAmbulanceId);
  show('control-nav-empty', !amb);
  show('control-nav-details', Boolean(amb));
  if (!amb) return;
  const trip = amb.activeTrip;
  const eff = trip?.efficiency;
  const rows = [
    ['Ambulance', `${amb.displayName} (${amb.callSign})`],
    ['Vehicle ID', amb.id],
    ['Assigned Driver', amb.assignedDriver ? `${amb.assignedDriver.fullName} (${amb.assignedDriver.email})` : 'Unassigned'],
    ['Operational Status', amb.operationalStatus],
    ['GPS Location', amb.gps.latitude != null ? `${amb.gps.latitude.toFixed(5)}, ${amb.gps.longitude.toFixed(5)}` : 'No GPS fix'],
    ['GPS Freshness', `${amb.gps.freshness}${amb.gps.ageSeconds !== null ? ` (${amb.gps.ageSeconds}s ago)` : ''}`],
    ['Last Update', amb.gps.recordedAt ? formatTime(amb.gps.recordedAt) : 'Never'],
    ['Network Status', amb.networkStatus],
    ['Trip Status', trip ? trip.status : 'Idle (no active trip)'],
    ['Origin (A)', trip ? formatPoint(trip.origin) : '—'],
    ['Destination (B)', trip ? formatPoint(trip.destination) : '—'],
    ['Total Route Distance', trip ? `${trip.route.distanceKm} km` : '—'],
    ['Distance Travelled', trip ? `${trip.distanceTravelledKm} km` : '—'],
    ['Remaining Distance', trip ? `${trip.remainingDistanceKm} km` : '—'],
    ['Current ETA', trip ? `${duration(trip.etaSeconds)} (${trip.etaSeverity})` : '—'],
    ['Reroutes / Deviations', trip ? `${trip.reroutes} reroute(s) · ${trip.deviations} deviation(s)` : '0 / 0'],
    ['Reported Incidents', String(amb.reportedIncidents?.length ?? 0)],
    [
      'Est. Fuel (Active Trip)',
      trip ? `${trip.fuel.estimatedFuelLitres} L (Estimated: ${trip.fuel.basis})` : '0 L (No active trip)'
    ],
    [
      'Est. Fuel (All Org Trips)',
      `${amb.totalFuelConsumedLitres} L @ ${amb.fuelConsumptionLPer100km} L/100km (No tank telemetry)`
    ],
    [
      'Route Efficiency',
      eff?.hasValidBaseline
        ? `Alt: ${eff.alternativeRouteDistanceKm} km (Diff: ${eff.distanceDifferenceKm} km, ETA diff: ${eff.etaDifferenceSeconds}s)`
        : eff
          ? 'No alternative route baseline available'
          : '—'
    ]
  ];
  byId('control-selected-dl').replaceChildren(
    ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, String(v))])
  );
  const rateInput = byId('control-fuel-rate');
  if (rateInput && document.activeElement !== rateInput) {
    rateInput.value = String(amb.fuelConsumptionLPer100km);
  }
}

// --- GPS --------------------------------------------------------------------

let stopWatching = () => {};
let screenLock = null;

async function keepScreenOn() {
  if (!state.watching || document.visibilityState !== 'visible') return;
  if (screenLock && !screenLock.released) return;
  screenLock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
  screenLock?.addEventListener('release', () => {
    screenLock = null;
  });
}

function onFix(fix) {
  if (!state.watching) return;
  state.fix = fix;
  state.gpsState = 'acquired';
  followRoute();
  // Only report vehicle GPS when Driver has enabled the vehicle logbook ("Enable").
  if (
    state.activeVehicle &&
    state.vehicleDutyEnabled &&
    Number.isFinite(fix?.latitude) &&
    Number.isFinite(fix?.longitude) &&
    (!Number.isFinite(fix?.accuracy) || fix.accuracy <= 5000) &&
    Date.now() - state.vehicleSentAt >= 3000
  ) {
    state.vehicleSentAt = Date.now();
    api('POST', `/vehicles/${state.activeVehicle.id}/location`, {
      latitude: fix.latitude,
      longitude: fix.longitude,
      accuracy: fix.accuracy,
      ...(fix.speed !== null && fix.speed >= 0 && { speedKph: Math.min(300, fix.speed * 3.6) })
    }).catch(() => {});
  }
  if (state.token && state.user?.role === 'DRIVER' && usable(fix) && !state.trip && Date.now() - state.lastDriverGpsAt >= 4000) {
    state.lastDriverGpsAt = Date.now();
    driverApi('POST', '/gps', {
      latitude: fix.latitude,
      longitude: fix.longitude,
      accuracy: fix.accuracy,
      ...(fix.speed !== null && fix.speed >= 0 && { speedKph: Math.min(300, fix.speed * 3.6) }),
      ...(fix.heading !== null && { heading: fix.heading })
    }).catch(() => {});
  }
  if (state.hospital && !state.trip) {
    if (initialUsable(fix)) {
      if (!usable(fix)) {
        toast(`GPS accuracy is ±${Math.round(fix.accuracy)} m. Starting route; live updates wait for ≤ 100 m.`, {
          type: 'warning'
        });
      }
      startTrip();
    } else {
      const msg = `GPS accuracy is too weak (±${Math.round(fix.accuracy)} m). Move outdoors and select ${state.hospital.name} again.`;
      state.hospital = null;
      text('finder-note', msg);
      toast(msg, { type: 'warning' });
    }
  } else if (state.trip) sendPosition();
  else if (usable(fix) && distanceKm(state.listedFrom ?? HOME, fix) > LIST_MOVED_KM) {
    state.listedFrom = fix;
    loadHospitals();
  }
  render();
}

function toggleGps() {
  if (state.watching) {
    stopWatching();
    screenLock?.release().catch(() => {});
    screenLock = null;
    Object.assign(state, { watching: false, gpsState: 'idle', fix: null, sent: null });
    return render();
  }
  state.gpsState = 'initializing';
  const reason = unavailableReason();
  if (reason) {
    state.gpsState = 'unavailable';
    text('finder-note', reason);
    toast(reason, { type: 'error' });
    return render();
  }
  state.watching = true;
  state.gpsState = 'acquiring';
  keepScreenOn();
  stopWatching = watchPosition(onFix, ({ kind, denied, message }) => {
    state.gpsState = kind;
    toast(message, { type: denied ? 'error' : 'warning' });
    if (state.hospital && !state.trip) {
      state.hospital = null;
      text('finder-note', message);
    }
    if (denied) {
      stopWatching();
      screenLock?.release().catch(() => {});
      screenLock = null;
      Object.assign(state, { watching: false, fix: null, sent: null });
    }
    render();
  });
  render();
}

// --- Formatting & Stats -----------------------------------------------------

function formatTime(iso) {
  return iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
}

function formatPoint(pt) {
  return pt ? `${pt.latitude.toFixed(4)}, ${pt.longitude.toFixed(4)}` : '—';
}

function duration(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function renderStatsContent(s) {
  const grid = byId('stats-grid');
  const activeBox = byId('stats-active');
  const chartBox = byId('stats-chart');
  const recentBox = byId('stats-recent');
  const detailBox = byId('stats-trip-detail');
  if (detailBox) detailBox.classList.add('hidden');

  const active = (s.recentTrips ?? []).find((t) => t.status === 'active');
  if (active) {
    activeBox.classList.remove('hidden');
    activeBox.replaceChildren(
      h('strong', null, 'Active Trip: '),
      document.createTextNode(
        `${active.distanceKm ?? '—'} km · ETA ${active.estimatedSeconds ? duration(active.estimatedSeconds) : '—'} · ${active.reroutes} reroute(s) · ${active.deviations} deviation(s)`
      )
    );
  } else {
    activeBox.classList.add('hidden');
  }

  const cards = [
    { label: 'Total Trips', value: s.totalTrips, filter: 'all' },
    { label: 'Active Trips', value: s.activeTrips, filter: 'active' },
    { label: 'Completed Trips', value: s.completedTrips, filter: 'ended' },
    { label: 'Distance Covered', value: `${s.totalDistanceKm} km`, filter: 'all' },
    { label: 'Avg Est. Time', value: s.avgEstimatedSeconds !== null ? duration(s.avgEstimatedSeconds) : '—', filter: null },
    { label: 'Avg Duration', value: s.avgDurationSeconds !== null ? duration(s.avgDurationSeconds) : '—', filter: null },
    { label: 'Deviations', value: s.totalDeviations, filter: 'deviations' },
    { label: 'Reroutes', value: s.totalReroutes, filter: 'reroutes' },
    { label: 'Road Blockages', value: s.roadBlockageEvents, action: () => openPanel('incidents') },
    { label: '12h Shift', value: s.shift ? `${s.shift.trips} (${s.shift.distanceKm} km)` : '0 (0 km)', filter: 'all' },
    { label: 'Completion', value: s.analytics?.completionRatePct !== null ? `${s.analytics.completionRatePct}%` : '—', filter: 'ended' },
    { label: 'Route Cache', value: s.routeCache ? `${s.routeCache.hits} hits / ${s.routeCache.size}` : '0 hits', filter: null }
  ];

  grid.replaceChildren(
    ...cards.map(({ label, value, filter, action }) =>
      h(
        'button',
        {
          type: 'button',
          class: `drv-stat-card ${filter && state.statsFilter === filter ? 'is-active' : ''}`,
          onclick: () => {
            if (action) return action();
            if (filter) {
              state.statsFilter = filter;
              renderStatsContent(s);
            } else {
              toast(`${label}: ${value}`, { type: 'info' });
            }
          }
        },
        h('span', null, label),
        h('strong', null, String(value))
      )
    )
  );

  const totalEvents = s.totalDeviations + s.totalReroutes + s.roadBlockageEvents;
  chartBox.classList.remove('hidden');
  if (totalEvents > 0) {
    const seg = (count, cls) => {
      const el = h('div', { class: cls });
      el.style.flexGrow = String(count);
      return el;
    };
    chartBox.replaceChildren(
      h('strong', null, 'Rerouting & Incident Breakdown'),
      h(
        'div',
        { class: 'drv-chart-bar' },
        seg(s.totalDeviations, 'drv-chart-seg-dev'),
        seg(s.totalReroutes, 'drv-chart-seg-reroute'),
        seg(s.roadBlockageEvents, 'drv-chart-seg-block')
      ),
      h(
        'div',
        { class: 'drv-chart-legend' },
        h('span', null, `Deviations: ${s.totalDeviations}`),
        h('span', null, `Reroutes: ${s.totalReroutes}`),
        h('span', null, `Blockages: ${s.roadBlockageEvents}`)
      )
    );
  } else {
    chartBox.replaceChildren(h('p', { class: 'mr-note' }, 'No reroutes or blockage events recorded yet.'));
  }

  const allRecent = s.recentTrips ?? [];
  const filteredRecent = allRecent.filter((t) => {
    if (state.statsFilter === 'active') return t.status === 'active';
    if (state.statsFilter === 'ended') return t.status === 'ended';
    if (state.statsFilter === 'reroutes') return (t.reroutes ?? 0) > 0;
    if (state.statsFilter === 'deviations') return (t.deviations ?? 0) > 0;
    return true;
  });

  recentBox.classList.remove('hidden');
  if (filteredRecent.length) {
    recentBox.replaceChildren(
      h('h3', null, `Recent Trip Activity (${state.statsFilter})`),
      h(
        'table',
        { class: 'drv-recent-table' },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            h('th', null, 'Status'),
            h('th', null, 'Dist'),
            h('th', null, 'ETA'),
            h('th', null, 'Reroutes'),
            h('th', null, 'Started')
          )
        ),
        h(
          'tbody',
          null,
          ...filteredRecent.map((t) =>
            h(
              'tr',
              {
                onclick: async () => {
                  try {
                    const full = await api('GET', `/trips/${t.id}`);
                    if (state.mode === 'control') {
                      if (!state.fleetTrips.some((x) => x.tripId === full.tripId)) {
                        state.fleetTrips = [full, ...state.fleetTrips];
                      }
                      return selectControlTrip(full.tripId, { openPanel: 'navigation' });
                    }
                    detailBox.classList.remove('hidden');
                    detailBox.replaceChildren(
                      h('strong', null, `Trip ${full.tripId.slice(0, 8)} · ${full.status}`),
                      h(
                        'dl',
                        { class: 'mr-dl' },
                        h('dt', null, 'Origin'),
                        h('dd', null, formatPoint(full.origin)),
                        h('dt', null, 'Destination'),
                        h('dd', null, formatPoint(full.destination)),
                        h('dt', null, 'Distance'),
                        h('dd', null, `${full.route.distanceKm} km`),
                        h('dt', null, 'ETA'),
                        h('dd', null, duration(full.route.durationSeconds)),
                        h('dt', null, 'Reroutes'),
                        h('dd', null, String(full.summary?.reroutes ?? 0))
                      )
                    );
                  } catch (err) {
                    toast(err.message, { type: 'error' });
                  }
                }
              },
              h('td', null, h('span', { class: 'drv-badge', 'data-status': t.status }, t.status)),
              h('td', null, t.distanceKm != null ? `${t.distanceKm} km` : '—'),
              h('td', null, t.estimatedSeconds != null ? duration(t.estimatedSeconds) : '—'),
              h('td', null, String(t.reroutes ?? 0)),
              h('td', null, formatTime(t.createdAt))
            )
          )
        )
      )
    );
  } else {
    recentBox.replaceChildren(h('p', { class: 'mr-note' }, 'No matching trip records found.'));
  }
}

async function refreshStats() {
  text('stats-status', 'Loading operational records…');
  try {
    if (state.token && state.user?.role === 'DRIVER') {
      const driverTrips = await driverApi('GET', '/trips');
      const totalDistanceKm =
        Math.round(driverTrips.reduce((s, t) => s + (t.distanceTravelledKm || 0), 0) * 100) / 100;
      const totalFuel =
        Math.round(driverTrips.reduce((s, t) => s + (t.fuel?.estimatedFuelLitres || 0), 0) * 1000) / 1000;
      const s = {
        totalTrips: driverTrips.length,
        activeTrips: driverTrips.filter((t) => t.status === 'active').length,
        completedTrips: driverTrips.filter((t) => t.status === 'ended').length,
        totalDistanceKm,
        avgEstimatedSeconds: driverTrips.length
          ? Math.round(driverTrips.reduce((acc, t) => acc + (t.etaSeconds || 0), 0) / driverTrips.length)
          : null,
        avgDurationSeconds: null,
        totalDeviations: driverTrips.reduce((acc, t) => acc + (t.deviations || 0), 0),
        totalReroutes: driverTrips.reduce((acc, t) => acc + (t.reroutes || 0), 0),
        roadBlockageEvents: 0,
        shift: { trips: driverTrips.length, distanceKm: totalDistanceKm },
        analytics: {
          completionRatePct: driverTrips.length
            ? Math.round((driverTrips.filter((t) => t.status === 'ended').length / driverTrips.length) * 100)
            : null
        },
        routeCache: null,
        recentTrips: driverTrips.map((t) => ({
          id: t.tripId,
          status: t.status,
          distanceKm: t.distanceTravelledKm || t.route?.distanceKm || 0,
          estimatedSeconds: t.etaSeconds,
          reroutes: t.reroutes,
          deviations: t.deviations,
          createdAt: t.createdAt,
          fuelLitres: t.fuel?.estimatedFuelLitres ?? 0
        }))
      };
      state.lastStatsData = s;
      text(
        'stats-status',
        `Your trips: ${driverTrips.length} · Distance travelled: ${totalDistanceKm} km · Est. Fuel: ${totalFuel} L`
      );
      renderStatsContent(s);
      return;
    }

    if (state.token && (state.user?.role === 'ORGANIZATION_ADMIN' || state.user?.role === 'SUPER_ADMIN')) {
      const ov = await fleetApi('GET', '/overview');
      state.fleetOverview = ov;
      const m = ov.metrics;
      const allTrips = await fleetApi('GET', '/trips?limit=50');
      const s = {
        totalTrips: m.activeTrips + m.completedTrips,
        activeTrips: m.activeTrips,
        completedTrips: m.completedTrips,
        totalDistanceKm: m.totalDistanceTravelledKm,
        avgEstimatedSeconds: m.averageTripEtaSeconds || null,
        avgDurationSeconds: null,
        totalDeviations: m.routeDeviationCount,
        totalReroutes: m.totalReroutes,
        roadBlockageEvents: m.activeReportedIncidents,
        shift: { trips: m.activeTrips + m.completedTrips, distanceKm: m.totalDistanceTravelledKm },
        analytics: {
          completionRatePct:
            m.activeTrips + m.completedTrips > 0
              ? Math.round((m.completedTrips / (m.activeTrips + m.completedTrips)) * 100)
              : null
        },
        routeCache: null,
        recentTrips: allTrips.map((t) => ({
          id: t.tripId,
          status: t.status,
          distanceKm: t.distanceTravelledKm || t.route?.distanceKm || 0,
          estimatedSeconds: t.etaSeconds,
          reroutes: t.reroutes,
          deviations: t.deviations,
          createdAt: t.createdAt
        }))
      };
      state.lastStatsData = s;
      text(
        'stats-status',
        `${ov.organization?.name ?? 'Organization'} · Est. Fuel: ${m.totalEstimatedFuelLitres} L · Utilization: ${m.fleetUtilizationPct}%`
      );
      renderStatsContent(s);
      return;
    }

    const s = await api('GET', '/stats');
    state.lastStatsData = s;
    text('stats-status', '');
    renderStatsContent(s);
  } catch (error) {
    text('stats-status', error.message);
  }
}

function renderIncidentsPanel() {
  show('driver-incident-form-wrap', state.mode === 'driver');
  const list = byId('incidents-list');
  const detailCard = byId('incident-detail-card');
  if (!list) return;
  const items = [
    ...state.reports.map((r) => ({
      id: r.id,
      removable: true,
      kind: 'Driver Report',
      title: r.type.replace('_', ' '),
      detail: r.description || formatPoint(r),
      expiresAt: r.expiresAt,
      latitude: r.latitude,
      longitude: r.longitude
    })),
    ...state.incidents.map((i) => ({
      id: null,
      removable: false,
      kind: 'External Incident',
      title: i.description || 'Traffic delay',
      detail: i.from || formatPoint(i),
      expiresAt: null,
      latitude: i.latitude,
      longitude: i.longitude
    }))
  ];
  text('incidents-note', items.length ? `${items.length} active item(s) in map bounds.` : 'No active incidents in map bounds.');
  list.replaceChildren(
    ...items.map((item) =>
      h(
        'li',
        null,
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              map.focusPoint(item.latitude, item.longitude, 15);
              if (detailCard) {
                detailCard.classList.remove('hidden');
                detailCard.replaceChildren(
                  h('strong', null, `${item.kind}: ${item.title}`),
                  h('p', { class: 'mr-note' }, item.detail),
                  h('p', { class: 'mr-note' }, `Coords: ${item.latitude.toFixed(5)}, ${item.longitude.toFixed(5)}`),
                  item.expiresAt ? h('p', { class: 'mr-note' }, `Expires: ${formatTime(item.expiresAt)}`) : null,
                  item.removable && item.id
                    ? h(
                        'button',
                        {
                          type: 'button',
                          class: 'mr-btn-outline mr-btn-sm',
                          onclick: async () => {
                            try {
                              await api('DELETE', `/reports/${item.id}`);
                              detailCard.classList.add('hidden');
                              toast('Road report removed.', { type: 'info' });
                              loadReports();
                            } catch (err) {
                              fail(err);
                            }
                          }
                        },
                        'Remove Report'
                      )
                    : null
                );
              }
            }
          },
          h('strong', null, `${item.kind}: ${item.title}`),
          h('span', null, item.detail)
        )
      )
    )
  );
}

function renderProfile() {
  const isAdmin = state.clientRole === 'admin';
  const drv = state.driverAccount;
  const veh = state.activeVehicle;
  show('btn-driver-logout', Boolean(drv));
  text(
    'driver-vehicle-status',
    drv
      ? veh
        ? `Driver: ${drv.name} · Vehicle: ${veh.vehicleCode} (${veh.callSign}) · ${state.vehicleDutyEnabled ? 'ON DUTY (Logbook Enabled)' : 'OFF DUTY (Phone Only)'}`
        : `Driver: ${drv.name} · No vehicle registered/selected yet.`
      : 'Not logged in. Register your vehicle to get a Vehicle ID and enable tracking.'
  );
  show('btn-go-admin', isAdmin);
  show('btn-admin-logout', isAdmin);
  text(
    'role-status-text',
    isAdmin
      ? 'Signed in as Superadmin (Owner). Full Fleet Control Room unlocked.'
      : 'Signed in as Driver. Use the home page to log in as Superadmin.'
  );
  for (const btn of document.querySelectorAll('[data-set-mode]')) {
    btn.classList.toggle('is-active', btn.dataset.setMode === state.mode);
  }
  const { fix, watching, online, lastApiMs } = state;
  const ageS = fix ? Math.round((Date.now() - fix.at) / 1000) : null;
  const rows = [
    ['Interface', state.mode === 'control' ? 'Control Room' : 'Driver / Ambulance'],
    ['GPS Status', watching ? (fix ? `±${Math.round(fix.accuracy)} m (${ageS}s ago${isStale(fix) ? ', stale' : ''})` : 'Searching') : 'Off'],
    ['Coordinates', fix ? `${fix.latitude.toFixed(5)}, ${fix.longitude.toFixed(5)}` : 'Unavailable'],
    ['Network', `${online ? 'Online' : 'Offline'}${lastApiMs !== null ? ` (${lastApiMs} ms)` : ''}`],
    ['Voice Engine', voice.snapshot().supported ? voice.snapshot().status : 'Unsupported']
  ];
  byId('profile-health-dl').replaceChildren(
    ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])
  );
  const a11yBtn = byId('btn-a11y');
  if (a11yBtn) a11yBtn.textContent = state.a11y ? 'High Contrast: On' : 'High Contrast: Off';
}

function renderDriverTripDetails() {
  const { trip, hospital, reports } = state;
  show('driver-trip-empty', !trip);
  show('driver-trip-active', Boolean(trip));
  if (!trip) return;
  const sum = trip.summary ?? {};
  const orig = sum.originalRoute;
  const history = (sum.rerouteHistory ?? [])
    .map((e) => `${formatTime(e.at)} ${e.reason} (${e.severity})`)
    .join('; ');
  const rows = [
    ['Trip ID', trip.tripId],
    ['Status', trip.status],
    ['Origin', formatPoint(trip.origin)],
    ['Destination', `${hospital?.name ?? 'Hospital'} (${formatPoint(trip.destination)})`],
    ['Started', formatTime(trip.createdAt)],
    ['Total Distance', `${trip.route.distanceKm} km`],
    ['Est. Travel Time', duration(trip.route.durationSeconds)],
    ['ETA Severity', sum.etaSeverity ?? 'normal'],
    ['Route Risk', sum.risk ? `${sum.risk.level} (${sum.risk.nearbyIncidents} nearby)` : 'low (0 nearby)'],
    ['Route Changes', String(sum.reroutes ?? 0)],
    ['Deviations', String(sum.deviations ?? 0)],
    ['Active Blockages', String(reports.length)],
    ['Original Route', orig ? `${orig.distanceKm} km (${duration(orig.durationSeconds)})` : '—'],
    ['Reroute History', history || 'None']
  ];
  byId('trip-details-list').replaceChildren(
    ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])
  );
}

// --- Screen Rendering -------------------------------------------------------

const arrived = () =>
  state.hospital && usable(state.fix) && distanceKm(state.fix, state.hospital) < ARRIVED_KM;

function visibleOffer() {
  const offer = state.trip?.offer;
  return offer && !(offer.reason === 'faster' && Date.now() < state.keepUntil) ? offer : null;
}

function offerText({ reason, severity, savingSeconds, fuelSavedLiters, costSavedInr, route }) {
  if (reason === 'blocked_ahead') {
    return `Road blocked ahead. Detour takes ${duration(route.durationSeconds)}.`;
  }
  const prefix =
    severity === 'emergency'
      ? 'Emergency delay'
      : severity === 'critical'
        ? 'Critical delay'
        : 'Faster route';
  const eco =
    fuelSavedLiters > 0 ? ` & ${fuelSavedLiters} L (₹${costSavedInr})` : '';
  return `${prefix}: saves ${duration(savingSeconds)}${eco}.`;
}

function gpsLabel() {
  const { watching, fix, gpsState } = state;
  if (gpsState === 'denied') return 'GPS denied';
  if (gpsState === 'unavailable') return 'GPS unavailable';
  if (gpsState === 'timeout' && !fix) return 'GPS timeout';
  if (!watching) return 'GPS off';
  if (!fix) return gpsState === 'initializing' ? 'Init GPS' : 'Acquiring GPS';
  if (isStale(fix)) return 'GPS stale';
  return `GPS ±${Math.round(fix.accuracy)} m`;
}

function warning() {
  const { fix, watching, online, trip, offRoute } = state;
  if (!online) return 'OFFLINE CACHED ROUTE: live traffic & rerouting paused.';
  if (!watching) return 'GPS is off. The map does not show where you are.';
  if (fix && isStale(fix)) return 'NO NEW GPS POSITION. The map shows the last one received.';
  if (fix && !usable(fix)) return 'GPS is too inaccurate to navigate by.';
  if (offRoute) return 'Off the route.';
  if (trip.route.blocksIgnored) return 'No way avoids the reported block. Take care.';
  if (trip.summary?.noAlternativeAvailable) return 'Route delay detected. No better alternative route available.';
  const sev = trip.summary?.etaSeverity;
  if (sev === 'emergency') return 'EMERGENCY DELAY: +10 min or more ETA increase.';
  if (sev === 'critical') return 'CRITICAL DELAY: +5 min or more ETA increase.';
  if (sev === 'warning') return 'WARNING: Route ETA increased by 3–5 min.';
  return '';
}

function fallbackOptimization(route, vehicle = { type: 'ambulance' }) {
  if (!route?.distanceKm || !route?.durationSeconds) return null;
  const profiles = {
    two_wheeler: { kmPerLiter: 45, price: 100, co2: 2.31 },
    car: { kmPerLiter: 15, price: 100, co2: 2.31 },
    ambulance: { kmPerLiter: 10, price: 95, co2: 2.68 },
    truck: { kmPerLiter: 5, price: 95, co2: 2.68 },
    bus: { kmPerLiter: 5, price: 95, co2: 2.68 }
  };
  const p = profiles[vehicle?.type] ?? profiles.ambulance;
  const avgSpeedKph = Math.round((route.distanceKm / (route.durationSeconds / 3600)) * 10) / 10;
  const turnCount = (route.steps ?? []).filter((s) => s.turn && s.turn !== 'straight' && s.turn !== 'arrive').length;
  const speedPenalty = avgSpeedKph > 0 && avgSpeedKph < 25 ? 1 + Math.min(0.35, (25 - avgSpeedKph) / 50) : 1;
  const turnPenalty = 1 + Math.min(0.18, turnCount * 0.008);
  const fuelLiters = Math.round((route.distanceKm / p.kmPerLiter) * speedPenalty * turnPenalty * 1000) / 1000;
  return {
    fuelLiters,
    fuelCostInr: Math.round(fuelLiters * p.price * 10) / 10,
    co2Kg: Math.round(fuelLiters * p.co2 * 1000) / 1000,
    avgSpeedKph,
    turnCount,
    hurdleCount: 0,
    candidatesEvaluated: 0
  };
}

function renderDriverNavigation() {
  const { trip, progress, hospital, fix } = state;
  show('nav-empty', !trip);
  show('nav-active', Boolean(trip));
  show('active-hud', state.mode === 'driver' && Boolean(trip));
  if (!trip) return;

  const { route, traffic } = trip;
  const done = arrived();
  const next = nextManeuver(route.steps, progress * route.distanceKm, route.distanceKm);
  const remKm = `${(route.distanceKm * (1 - progress)).toFixed(1)} km`;
  const eta = done ? 'Arrived' : duration(route.durationSeconds * (1 - progress));

  // Panel details
  setIcon(byId('turn-icon'), done ? 'flag' : next.icon);
  text('turn-title', done ? 'Arrived' : next.title);
  text('turn-distance', done ? '' : formatMeters(next.km));
  text('turn-street', done ? 'Press End trip' : next.street ? `onto ${next.street}` : '');
  text('destination-name', hospital?.name ?? 'Hospital');
  text('nav-distance', remKm);
  text('nav-eta', eta);
  const moving = fix && !isStale(fix) && fix.speed !== null;
  text('nav-speed', moving ? `${Math.round(fix.speed * 3.6)} km/h` : '—');
  text('nav-reroutes', String(trip.summary?.reroutes ?? 0));
  const opt = route.optimization ?? fallbackOptimization(route, state.vehicle);
  const estFuel = trip.fuel;
  text(
    'nav-fuel',
    estFuel
      ? `${estFuel.estimatedFuelLitres} L (est.)`
      : opt
        ? `${opt.fuelLiters} L · ₹${opt.fuelCostInr}`
        : '—'
  );
  text('nav-co2', opt ? `${opt.co2Kg} kg · ${opt.turnCount} turns` : '—');
  text('hud-opt', opt ? `Fuel ${opt.fuelLiters} L (₹${opt.fuelCostInr}) · CO₂ ${opt.co2Kg} kg · ${opt.turnCount} turns` : '');
  if (opt) {
    const sv = opt.savings;
    const savedParts = [];
    if (sv?.savedFuelLiters > 0) savedParts.push(`${sv.savedFuelLiters} L (₹${sv.savedCostInr})`);
    if (sv?.savedCo2Kg > 0) savedParts.push(`${sv.savedCo2Kg} kg CO₂`);
    if (sv?.turnsAvoided > 0) savedParts.push(`${sv.turnsAvoided} turns avoided`);
    text(
      'nav-opt-note',
      savedParts.length
        ? `Evaluated ${opt.candidatesEvaluated} routes · Saved ${savedParts.join(', ')}`
        : opt.candidatesEvaluated
          ? `Evaluated ${opt.candidatesEvaluated} route(s) · ${opt.avgSpeedKph} km/h avg · ${opt.hurdleCount} hurdle(s)`
          : `${opt.avgSpeedKph} km/h avg speed estimate`
    );
  } else {
    text('nav-opt-note', '');
  }
  text(
    'traffic-note',
    traffic.simulatedRoadSegments
      ? `SIMULATED traffic on ${traffic.simulatedRoadSegments} road segments: a test, not real.`
      : traffic.liveRoadSegments
        ? `Live traffic on ${traffic.liveRoadSegments} road segments; normal speeds elsewhere.`
        : 'No live traffic yet: time is based on normal road speeds.'
  );

  // Compact Active HUD (Image 2 style)
  setIcon(byId('hud-turn-icon'), done ? 'flag' : next.icon);
  text('hud-turn-distance', done ? 'Arrived' : formatMeters(next.km));
  text('hud-turn-street', done ? hospital?.name ?? 'Destination' : next.street || next.title);
  const speedKmh = moving ? Math.round(fix.speed * 3.6) : 0;
  text('hud-speed', String(speedKmh));
  text('hud-eta', eta);
  text('hud-dist', remKm);
  const hudVoiceEl = byId('hud-voice-icon');
  if (hudVoiceEl) {
    const vs = voice.snapshot();
    setIcon(hudVoiceEl, !vs.supported || !vs.enabled || vs.muted ? 'volume-x' : 'volume-2');
  }
  const thenEl = byId('hud-then-next');
  if (thenEl) {
    const currentKm = progress * route.distanceKm;
    const afterStep = (route.steps ?? []).find((s) => s.atKm > currentKm + next.km + 0.05);
    if (!done && afterStep) {
      thenEl.textContent = `Then ${afterStep.instruction ?? afterStep.street ?? ''}`;
      thenEl.classList.remove('hidden');
    } else {
      thenEl.classList.add('hidden');
    }
  }

  const message = warning();
  show('warning', Boolean(message));
  if (byId('warning').textContent !== message) text('warning', message);

  const offer = visibleOffer();
  show('offer', Boolean(offer));
  const wording = offer ? offerText(offer) : '';
  if (byId('offer-text').textContent !== wording) text('offer-text', wording);

  // Voice announcement (deduplicated inside voice controller)
  if (done) {
    voice.speakInstruction('arrived', { name: hospital?.name ?? 'hospital' }, { key: `arrived:${trip.tripId}` });
  } else if (state.watching && next.km <= 0.35) {
    const stepKey = `step:${next.title}:${next.street ?? ''}`;
    voice.speakInstruction('turn', { title: next.title, street: next.street }, { key: stepKey });
  }
}

function initialsOf(name) {
  const parts = String(name || 'DR').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'DR';
  return parts.length === 1
    ? parts[0].slice(0, 2).toUpperCase()
    : `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function renderMap() {
  if (state.mode === 'control') {
    const selectedVeh = state.fleetVehicles.find((v) => v.id === state.selectedTripId || v.id === state.selectedAmbulanceId) ?? null;
    const ambulances = state.fleetVehicles
      .filter((v) => v.dutyEnabled)
      .map((v) => {
        const lat = v.lastLatitude ?? v.activeOrigin?.latitude ?? null;
        const lng = v.lastLongitude ?? v.activeOrigin?.longitude ?? null;
        if (lat == null || lng == null) return null;
        return {
          id: v.id,
          tripId: v.id,
          initials: initialsOf(v.driverName || v.callSign),
          shortId: v.vehicleCode || v.callSign,
          displayName: `${v.callSign} (${v.vehicleCode})`,
          status: 'active',
          gpsFreshness: 'live',
          lat,
          lng,
          etaLabel: v.activeEtaSeconds
            ? `ETA ${duration(v.activeEtaSeconds)}`
            : v.lastSpeedKph != null
              ? `${Math.round(v.lastSpeedKph)} km/h`
              : 'On Tracking (Live)'
        };
      })
      .filter(Boolean);

    const activePath = selectedVeh?.activeRouteGeometry ? measure(selectedVeh.activeRouteGeometry) : null;
    const activeDest = selectedVeh?.activeDestination ? { ...selectedVeh.activeDestination, name: 'Destination (B)' } : null;

    map.show({
      key: selectedVeh
        ? `ctrl:veh:${selectedVeh.id}:${selectedVeh.lastLatitude ?? 0}:${selectedVeh.activeTripId ?? ''}`
        : `ctrl:fleet:${ambulances.length}`,
      path: activePath,
      position: null,
      accuracy: null,
      driving: false,
      hospital: activeDest,
      offer: null,
      reports: [],
      incidents: [],
      roads: [],
      ambulances,
      selectedAmbulanceId: state.selectedTripId ?? state.selectedAmbulanceId ?? ''
    });
    return;
  }

  const { trip, path, fix, hospital, progress, offRoute } = state;
  let position = null;
  if (fix) {
    if (fix.heading !== null && fix.speed > HEADING_MPS) state.heading = fix.heading;
    else if (path && !offRoute) state.heading = pointAt(path, progress).heading;
    position = { ...fix, heading: state.heading, next: state.next };
  } else if (path) {
    position = pointAt(path, 0);
  }
  map.show({
    key: path ? `${trip.tripId}:${path.geometry.length}:${path.length}` : position ? 'free' : '',
    path,
    position,
    accuracy: fix?.accuracy ?? null,
    driving: Boolean(fix),
    hospital: trip ? hospital : null,
    offer: visibleOffer()?.route.geometry,
    reports: state.reports,
    incidents: state.incidents,
    signals: state.signals,
    roads: state.roads,
    ambulances: [],
    selectedAmbulanceId: ''
  });
}

let lastAdminFleetKey = '';
function renderSuperadminShell() {
  const vehicles = state.fleetVehicles ?? [];
  const onDutyCount = vehicles.filter((v) => v.dutyEnabled).length;
  const liveOnMapCount = vehicles.filter((v) => v.dutyEnabled && v.lastLatitude != null && v.lastLongitude != null).length;
  const activeTripsCount = vehicles.filter((v) => Boolean(v.activeTripId)).length;
  const summary = state.fleetSummary;
  const regDrivers = summary?.registeredDriversCount ?? new Set(vehicles.map((v) => v.driverId).filter(Boolean)).size;
  text(
    'admin-fleet-pill',
    `Online: ${onDutyCount} · On Map: ${liveOnMapCount} · Registered: ${vehicles.length} · Trips: ${activeTripsCount}`
  );

  const canTest = isSuperAdmin(state.user);
  show('btn-sa-test-tab', canTest);
  if (state.saTab === 'test' && !canTest) state.saTab = 'tracking';
  const tab = state.saTab || 'tracking';
  for (const btn of document.querySelectorAll('[data-sa-tab]')) {
    btn.classList.toggle('is-active', btn.dataset.saTab === tab);
  }
  const isTracking = tab === 'tracking';
  show('sa-topbar', isTracking);
  show('sa-tracking-col', isTracking);
  show('sa-subpage-panel', !isTracking);
  show('sa-maintenance-view', tab === 'maintenance');
  show('sa-fuel-view', tab === 'fuel');
  show('sa-vehicles-view', tab === 'vehicles');
  show('sa-notifications-view', tab === 'notifications');
  show('sa-chat-view', tab === 'chat');
  show('sa-help-view', tab === 'help');
  show('sa-settings-view', tab === 'settings');
  show('sa-test-view', tab === 'test' && canTest);
  if (tab === 'test' && canTest && testCenter) {
    const container = byId('sa-test-view');
    if (container) testCenter.mount(container);
  }

  const q = state.adminQuery.trim().toLowerCase();
  const filtered = vehicles.filter((v) => {
    if (state.adminStatusFilter === 'active' && !v.dutyEnabled) return false;
    if (!q) return true;
    const hay = `${v.vehicleCode} ${v.callSign} ${v.vehicleType ?? ''} ${v.driverName ?? ''} ${v.driverPhone ?? ''} ${v.driverEmail ?? ''}`.toLowerCase();
    return hay.includes(q);
  });

  const listKey = `${state.selectedTripId ?? ''}:${state.adminStatusFilter}:${q}:${filtered.map((v) => `${v.id}:${v.dutyEnabled}:${v.completedTrips ?? 0}:${v.lastLocationAt ?? ''}`).join('|')}`;
  if (listKey !== lastAdminFleetKey) {
    lastAdminFleetKey = listKey;
    const listEl = byId('admin-fleet-list');
    if (listEl) {
      if (!filtered.length) {
        listEl.replaceChildren(
          h('li', { class: 'mr-note' }, vehicles.length ? 'No registered vehicles match this filter.' : 'No registered vehicles yet.')
        );
      } else {
        listEl.replaceChildren(
          ...filtered.map((v) => {
            const dist = Number(v.totalDistanceKm || 0);
            const fuel = Number(v.totalFuelLiters || 0);
            const eff = fuel > 0 ? `${(dist / fuel).toFixed(1)} km/L` : '—';
            const ini = initialsOf(v.driverName || v.callSign);
            return h(
              'li',
              null,
              h(
                'button',
                {
                  type: 'button',
                  class: `mr-sa-card ${v.id === state.selectedTripId ? 'is-selected' : ''}`,
                  onclick: () => selectControlTrip(v.id)
                },
                h(
                  'div',
                  { class: 'mr-sa-card-top' },
                  h('span', null, `ID ${v.vehicleCode}`),
                  h('strong', null, v.callSign)
                ),
                h(
                  'div',
                  { class: 'mr-sa-card-mid' },
                  h('span', { class: 'mr-sa-avatar' }, ini),
                  h(
                    'div',
                    { class: 'mr-sa-card-info' },
                    h('strong', null, v.driverName || 'Unassigned Driver'),
                    h('span', null, `${v.driverPhone || 'No phone'}${v.driverEmail ? ` · ${v.driverEmail}` : ''}`),
                    h(
                      'span',
                      null,
                      v.activeTripId
                        ? `Active A→B: ${v.activeDistanceKm ?? '—'} km · ETA ${v.activeEtaSeconds ? duration(v.activeEtaSeconds) : '—'}`
                        : `Trips: ${v.completedTrips ?? 0} · ${dist.toFixed(1)} km · Eff: ${eff}`
                    )
                  )
                ),
                h(
                  'div',
                  { class: 'mr-sa-card-foot' },
                  h('span', { class: 'mr-note' }, 'Vehicle Status'),
                  h(
                    'span',
                    { class: `mr-sa-status-pill ${v.dutyEnabled ? 'is-live' : 'is-off'}` },
                    v.dutyEnabled ? 'On Tracking' : 'Off Duty'
                  )
                )
              )
            );
          })
        );
      }
    }
  }

  const sel = vehicles.find((v) => v.id === state.selectedTripId) ?? null;
  show('admin-float-card', isTracking && Boolean(sel));
  if (isTracking && sel) {
    const dist = Number(sel.totalDistanceKm || 0);
    const fuel = Number(sel.totalFuelLiters || 0);
    const eff = fuel > 0 ? `${(dist / fuel).toFixed(1)} km/L` : '—';
    const gpsText =
      sel.lastLatitude != null && sel.lastLongitude != null
        ? `${sel.lastLatitude.toFixed(5)}, ${sel.lastLongitude.toFixed(5)}${sel.lastSpeedKph != null ? ` · ${Math.round(sel.lastSpeedKph)} km/h` : ''}${sel.lastLocationAt ? ` · ${formatTime(sel.lastLocationAt)}` : ''}`
        : 'No GPS recorded yet';
    const routeSummary = sel.activeTripId
      ? `${formatPoint(sel.activeOrigin)} → ${formatPoint(sel.activeDestination)} (${sel.activeDistanceKm ?? '—'} km · ETA ${sel.activeEtaSeconds ? duration(sel.activeEtaSeconds) : '—'} · Reroutes: ${sel.activeReroutes ?? 0})`
      : null;
    const latestLog = sel.activeLogs?.length ? sel.activeLogs[sel.activeLogs.length - 1] : null;
    byId('admin-float-body')?.replaceChildren(
      h(
        'div',
        { class: 'mr-sa-float-row' },
        h('span', { class: 'mr-sa-avatar' }, initialsOf(sel.driverName || sel.callSign)),
        h(
          'div',
          { class: 'mr-sa-float-meta' },
          h('span', null, 'Driver Name'),
          h('strong', null, sel.driverName || 'Unassigned')
        ),
        h(
          'div',
          { class: 'mr-sa-float-meta' },
          h('span', null, 'Phone Number'),
          h('strong', null, sel.driverPhone || '—')
        ),
        h(
          'div',
          { class: 'mr-sa-float-meta' },
          h('span', null, 'Email ID'),
          h('strong', null, sel.driverEmail || '—')
        ),
        h(
          'div',
          { class: 'mr-sa-float-meta' },
          h('span', null, 'Completed Trips & Efficiency'),
          h('strong', null, `${sel.completedTrips ?? 0} trips · ${dist.toFixed(1)} km · ${eff}`)
        )
      ),
      h(
        'div',
        { class: 'mr-sa-float-meta' },
        h('span', null, sel.dutyEnabled ? 'Current Live GPS' : 'Last Known GPS (Off Duty)'),
        h('span', { class: 'mr-sa-float-loc' }, gpsText)
      ),
      ...(routeSummary
        ? [
            h(
              'div',
              { class: 'mr-sa-float-meta' },
              h('span', null, 'Active Trip Route (A → B)'),
              h('strong', null, routeSummary)
            )
          ]
        : []),
      ...(latestLog
        ? [
            h(
              'div',
              { class: 'mr-sa-float-meta' },
              h('span', null, 'Latest Movement Log'),
              h('span', null, `${latestLog.event}${latestLog.detail ? `: ${latestLog.detail}` : ''} (${formatTime(latestLog.at)})`)
            )
          ]
        : []),
      h(
        'div',
        { class: 'mr-sa-float-row' },
        h('strong', null, `Vehicle ID ${sel.vehicleCode}`),
        h(
          'span',
          { class: `mr-sa-status-pill ${sel.dutyEnabled ? 'is-live' : 'is-off'}` },
          sel.dutyEnabled ? 'On Tracking' : 'Off Duty'
        ),
        h('strong', null, sel.callSign)
      )
    );
  }

  const kpiGrid = byId('admin-kpi-grid');
  if (kpiGrid) {
    const totalTrips = summary?.totalCompletedTrips ?? vehicles.reduce((s, v) => s + (v.completedTrips ?? 0), 0);
    const totalDist = summary?.totalDistanceKm ?? vehicles.reduce((s, v) => s + Number(v.totalDistanceKm || 0), 0);
    const totalFuel = summary?.totalFuelLiters ?? vehicles.reduce((s, v) => s + Number(v.totalFuelLiters || 0), 0);
    const totalCo2 = summary?.totalCo2Kg ?? vehicles.reduce((s, v) => s + Number(v.totalCo2Kg || 0), 0);
    const avgEff = summary?.avgFuelEfficiencyKmPerL ?? (totalFuel > 0 ? Math.round((totalDist / totalFuel) * 10) / 10 : null);
    const kpis = [
      ['Registered Drivers', regDrivers],
      ['Registered Vehicles', vehicles.length],
      ['Live / On Duty', onDutyCount],
      ['Completed Trips', totalTrips],
      ['Total Distance Run', `${Number(totalDist).toFixed(1)} km`],
      ['Fuel Used', `${Number(totalFuel).toFixed(2)} L`],
      ['Fuel Efficiency', avgEff != null ? `${avgEff} km/L` : '—'],
      ['CO₂ Emitted', `${Number(totalCo2).toFixed(2)} kg`]
    ];
    kpiGrid.replaceChildren(
      ...kpis.map(([label, val]) =>
        h('div', { class: 'drv-stat-card' }, h('span', null, label), h('strong', null, String(val)))
      )
    );
  }

  const tableWrap = byId('admin-vehicles-table');
  if (tableWrap && tab === 'vehicles') {
    tableWrap.replaceChildren(
      h(
        'table',
        { class: 'mr-sa-table' },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            h('th', null, 'Vehicle No.'),
            h('th', null, 'Driver'),
            h('th', null, 'Phone'),
            h('th', null, 'Email ID'),
            h('th', null, 'Status'),
            h('th', null, 'Trips'),
            h('th', null, 'Distance'),
            h('th', null, 'Fuel Eff.')
          )
        ),
        h(
          'tbody',
          null,
          ...vehicles.map((v) => {
            const dist = Number(v.totalDistanceKm || 0);
            const fuel = Number(v.totalFuelLiters || 0);
            const eff = fuel > 0 ? `${(dist / fuel).toFixed(1)} km/L` : '—';
            return h(
              'tr',
              null,
              h('td', null, `${v.callSign} (${v.vehicleCode})`),
              h('td', null, v.driverName || 'Unassigned'),
              h('td', null, v.driverPhone || '—'),
              h('td', null, v.driverEmail || '—'),
              h('td', null, v.dutyEnabled ? 'On Tracking' : 'Off Duty'),
              h('td', null, String(v.completedTrips ?? 0)),
              h('td', null, `${dist.toFixed(1)} km`),
              h('td', null, eff)
            );
          })
        )
      )
    );
  }
  const maintWrap = byId('sa-maint-list');
  if (maintWrap && tab === 'maintenance') {
    const maintLogs = readStore(CAP_MAINT_KEY, []);
    maintWrap.replaceChildren(
      maintLogs.length
        ? h('table', { class: 'mr-sa-table' },
            h('thead', null, h('tr', null, h('th', null, 'Vehicle'), h('th', null, 'Captain'), h('th', null, 'Service'), h('th', null, 'Odometer'), h('th', null, 'Cost'), h('th', null, 'Notes'), h('th', null, 'Logged'))),
            h('tbody', null, ...maintLogs.map((r) => h('tr', null, h('td', null, r.vehicle), h('td', null, r.captain), h('td', null, r.type), h('td', null, `${r.odo} km`), h('td', null, `₹${r.cost}`), h('td', null, r.notes || '—'), h('td', null, r.at))))
          )
        : h('p', { class: 'mr-note' }, 'No Captain maintenance records logged yet.')
    );
  }
  const fuelWrap = byId('sa-fuel-list');
  if (fuelWrap && tab === 'fuel') {
    const fuelLogs = readStore(CAP_FUEL_KEY, []);
    fuelWrap.replaceChildren(
      fuelLogs.length
        ? h('table', { class: 'mr-sa-table' },
            h('thead', null, h('tr', null, h('th', null, 'Vehicle'), h('th', null, 'Captain'), h('th', null, 'Liters'), h('th', null, 'Cost'), h('th', null, 'Odometer'), h('th', null, 'Logged'))),
            h('tbody', null, ...fuelLogs.map((r) => h('tr', null, h('td', null, r.vehicle), h('td', null, r.captain), h('td', null, `${r.liters} L`), h('td', null, `₹${r.cost}`), h('td', null, `${r.odo} km`), h('td', null, r.at))))
          )
        : h('p', { class: 'mr-note' }, 'No Captain fuel refills logged yet.')
    );
  }
  renderCaptainWorkspace();
}

function render() {
  const isRbacUser = Boolean(state.user && state.token);
  const isAdmin = isRbacUser
    ? state.user.role === 'ORGANIZATION_ADMIN' || state.user.role === 'SUPER_ADMIN' || state.user.role === 'tenant_admin'
    : state.clientRole === 'admin';
  const isControl = isAdmin && state.mode === 'control';
  const appEl = document.querySelector('.mr-app');
  if (appEl) {
    appEl.classList.toggle('is-navigating', !isControl && Boolean(state.trip));
    appEl.classList.toggle('is-superadmin', isControl);
  }
  show('superadmin-shell', isControl);
  if (!isControl && innerWidth > 960 && state.activePanel === 'map') {
    openPanel('navigation');
  }
  requestAnimationFrame(() => map.resize());
  show('admin-metrics-bar', false);
  show('btn-mode-toggle', !isRbacUser && isAdmin);
  show('workspace-mode-block', !isRbacUser && isAdmin);

  const modeBtn = byId('btn-mode-toggle');
  if (modeBtn) modeBtn.classList.toggle('is-control', isControl);
  if (isRbacUser) {
    const orgName = state.user.tenant?.name ?? '';
    const vehName = state.user.ambulance?.displayName ?? '';
    text('mode-label', isControl ? `Org Admin · ${orgName}` : `Driver${vehName ? ` · ${vehName}` : ''}`);
  } else {
    text('mode-label', isControl ? 'Control Room' : 'Driver');
  }

  // Toggle mode-specific views inside panels
  show('driver-search-view', !isControl);
  show('control-search-view', isControl);
  text('search-panel-title', isControl ? 'Search Fleet & Trips' : 'Search Hospitals');

  show('driver-nav-view', !isControl);
  show('control-nav-view', isControl);
  text('nav-panel-title', isControl ? 'Selected Ambulance' : 'Navigation');

  show('driver-trips-view', !isControl);
  show('control-trips-view', isControl);
  text('trips-panel-title', isControl ? 'Live Fleet Trips' : 'Live Trip');

  show('btn-vehicle-enable', !isControl);
  show('btn-gps-quick', !isControl);
  show('btn-voice', !isControl);

  const vehBtn = byId('btn-vehicle-enable');
  if (vehBtn) {
    vehBtn.classList.toggle('is-enabled', state.vehicleDutyEnabled);
    text(
      'vehicle-enable-label',
      state.vehicleDutyEnabled && state.activeVehicle
        ? `On Duty · ${state.activeVehicle.vehicleCode}`
        : state.activeVehicle
          ? `Enable · ${state.activeVehicle.vehicleCode}`
          : 'Enable'
    );
  }

  text('gps-state', gpsLabel());
  text('net-state', state.online ? 'Online' : 'Offline');
  setIcon(byId('net-icon'), state.online ? 'wifi' : 'wifi-off');

  setIcon(byId('gps-quick-icon'), state.watching ? 'pause' : 'play');
  text('gps-quick-label', state.watching ? 'Stop GPS' : 'Start GPS');
  if (byId('gps-icon')) {
    setIcon(byId('gps-icon'), state.watching ? 'pause' : 'play');
    text('gps-label', state.watching ? 'Stop GPS' : 'Start GPS');
  }
  if (byId('btn-end')) byId('btn-end').disabled = !state.trip;

  if (!isControl) {
    renderDriverNavigation();
    renderDriverTripDetails();
  } else {
    show('active-hud', false);
    renderAdminMetrics();
    renderControlFleetList();
    renderControlNavDetails();
  }

  renderVoiceControls();
  renderMap();
}

// --- Wiring -----------------------------------------------------------------

function wire() {
  // Navigation rail & close buttons
  for (const btn of document.querySelectorAll('.mr-nav-btn')) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.nav;
      if (target === 'map' || state.activePanel === target) openPanel('map');
      else openPanel(target);
    });
  }
  for (const btn of document.querySelectorAll('[data-close-panel]')) {
    btn.addEventListener('click', () => openPanel('map'));
  }

  // Mode & Theme switching
  const on = (id, ev, fn) => byId(id)?.addEventListener(ev, fn);
  on('btn-mode-toggle', 'click', () =>
    setMode(state.mode === 'driver' ? 'control' : 'driver')
  );
  for (const btn of document.querySelectorAll('[data-set-mode]')) {
    btn.addEventListener('click', () => setMode(btn.dataset.setMode));
  }
  on('btn-theme', 'click', () => setThemePref(nextThemePref(state.themePref)));
  for (const btn of document.querySelectorAll('[data-set-theme]')) {
    btn.addEventListener('click', () => setThemePref(btn.dataset.setTheme));
  }

  // Driver Login, Vehicle Registration & ELD Logbook Enable
  byId('btn-vehicle-enable')?.addEventListener('click', toggleVehicleEnable);
  byId('btn-logbook-toggle')?.addEventListener('click', toggleVehicleEnable);
  byId('btn-open-driver-modal')?.addEventListener('click', openDriverModal);
  byId('btn-driver-logout')?.addEventListener('click', signOutDriver);
  byId('driver-modal-close')?.addEventListener('click', () => byId('driver-modal').close());
  for (const btn of document.querySelectorAll('[data-drv-auth]')) {
    btn.addEventListener('click', () => {
      state.driverAuthMode = btn.dataset.drvAuth;
      show('driver-auth-error', false);
      renderDriverModal();
    });
  }
  byId('driver-auth-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    show('driver-auth-error', false);
    const name = byId('drv-name').value.trim();
    const email = byId('drv-email')?.value.trim() || '';
    const phone = byId('drv-phone').value.trim();
    const password = byId('drv-password').value;
    const isReg = state.driverAuthMode === 'register';
    try {
      const data = await api('POST', isReg ? '/drivers/register' : '/drivers/login', {
        ...(isReg && { name, email }),
        phone,
        password
      });
      state.driverAccount = data.driver;
      state.driverVehicles = data.vehicles ?? [];
      state.activeVehicle = state.driverVehicles[0] ?? null;
      state.vehicleDutyEnabled = Boolean(state.activeVehicle?.dutyEnabled);
      if (state.activeVehicle) state.vehicle = { type: state.activeVehicle.vehicleType || 'ambulance' };
      save('driverAccount', state.driverAccount);
      save('driverVehicles', state.driverVehicles);
      save('activeVehicle', state.activeVehicle);
      save('vehicleDutyEnabled', state.vehicleDutyEnabled);
      save('vehicle', state.vehicle);
      byId('drv-password').value = '';
      renderDriverModal();
      renderProfile();
      render();
      toast(`Welcome, ${data.driver.name}.`, { type: 'success' });
    } catch (error) {
      text('driver-auth-error', error.message);
      show('driver-auth-error', true);
    }
  });
  byId('vehicle-register-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    show('vehicle-reg-error', false);
    if (!state.driverAccount) return;
    const callSign = byId('veh-callsign').value.trim();
    const vehicleType = byId('veh-type').value;
    try {
      const vehicle = await api('POST', '/vehicles', {
        driverId: state.driverAccount.id,
        callSign,
        vehicleType
      });
      state.driverVehicles = [vehicle, ...state.driverVehicles];
      state.activeVehicle = vehicle;
      state.vehicleDutyEnabled = false;
      state.vehicle = { type: vehicle.vehicleType || 'ambulance' };
      save('driverVehicles', state.driverVehicles);
      save('activeVehicle', vehicle);
      save('vehicleDutyEnabled', false);
      save('vehicle', state.vehicle);
      byId('veh-callsign').value = '';
      renderDriverModal();
      renderProfile();
      render();
      toast(`Registered ${vehicle.vehicleCode} (${vehicle.callSign}). Tap Enable when seated in vehicle.`, {
        type: 'success'
      });
    } catch (error) {
      text('vehicle-reg-error', error.message);
      show('vehicle-reg-error', true);
    }
  });

  // Role Controls (Superadmin login handled on landing page; only Logout here)
  byId('btn-go-admin')?.addEventListener('click', () => setMode('control'));
  byId('btn-admin-logout')?.addEventListener('click', exitSuperadmin);
  byId('btn-admin-signout')?.addEventListener('click', exitSuperadmin);
  byId('btn-admin-driver')?.addEventListener('click', () => setMode('driver'));
  byId('btn-sa-to-driver')?.addEventListener('click', () => setMode('driver'));
  byId('btn-admin-theme')?.addEventListener('click', () => setThemePref(nextThemePref(state.themePref)));
  byId('btn-sa-theme-toggle')?.addEventListener('click', () => setThemePref(nextThemePref(state.themePref)));
  byId('btn-sa-close-float')?.addEventListener('click', () => {
    state.selectedTripId = null;
    state.selectedAmbulanceId = null;
    renderSuperadminShell();
    renderMap();
  });
  for (const btn of document.querySelectorAll('[data-sa-tab]')) {
    btn.addEventListener('click', () => {
      if (btn.dataset.saTab === 'test' && !isSuperAdmin(state.user)) return;
      state.saTab = btn.dataset.saTab;
      if (state.saTab === 'test') window.location.hash = '#test';
      else if (window.location.hash === '#test') window.location.hash = '';
      renderSuperadminShell();
    });
  }
  if (PORTAL === 'admin' && window.location.hash === '#test' && isSuperAdmin(state.user)) {
    state.saTab = 'test';
  }
  let trafficLayersOn = true;
  for (const btn of document.querySelectorAll('[data-map-layer]')) {
    btn.addEventListener('click', () => {
      const layer = btn.dataset.mapLayer;
      if (layer === 'layers') {
        trafficLayersOn = !trafficLayersOn;
        btn.classList.toggle('is-active', trafficLayersOn);
        map.setTrafficVisible(trafficLayersOn);
      } else {
        for (const b of document.querySelectorAll('[data-map-layer="map"],[data-map-layer="satellite"]')) {
          b.classList.toggle('is-active', b === btn);
        }
        map.setBaseLayer(layer);
      }
    });
  }
  byId('drv-fuel-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const liters = Number(byId('drv-fuel-liters').value);
    const cost = Number(byId('drv-fuel-cost').value);
    const odo = Number(byId('drv-fuel-odo').value);
    if (!liters || !cost) return;
    const logs = readStore(CAP_FUEL_KEY, []);
    const captain = state.user?.fullName || state.driverAccount?.name || 'Captain';
    const vehicle = state.activeVehicle?.callSign || state.user?.ambulance?.displayName || 'AMB-01';
    logs.unshift({ id: String(Date.now()), captain, vehicle, liters, cost, odo, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
    writeStore(CAP_FUEL_KEY, logs);
    pushNotif('Fuel Logged', `${captain} (${vehicle}) logged ${liters} L (₹${cost})`);
    e.target.reset();
    renderCaptainWorkspace();
    toast('Fuel record saved.', { type: 'success' });
  });
  byId('drv-maint-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const type = byId('drv-maint-type').value;
    const cost = Number(byId('drv-maint-cost').value || 0);
    const odo = Number(byId('drv-maint-odo').value || 0);
    const notes = byId('drv-maint-notes').value.trim();
    const logs = readStore(CAP_MAINT_KEY, []);
    const captain = state.user?.fullName || state.driverAccount?.name || 'Captain';
    const vehicle = state.activeVehicle?.callSign || state.user?.ambulance?.displayName || 'AMB-01';
    logs.unshift({ id: String(Date.now()), captain, vehicle, type, cost, odo, notes, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
    writeStore(CAP_MAINT_KEY, logs);
    pushNotif('Maintenance Logged', `${captain} (${vehicle}): ${type}`);
    e.target.reset();
    renderCaptainWorkspace();
    toast('Maintenance record saved.', { type: 'success' });
  });
  const handleChatSubmit = (formId, inputId, sender) => {
    byId(formId)?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = byId(inputId);
      const textVal = input?.value.trim();
      if (!textVal) return;
      const msgs = readStore(CAP_CHAT_KEY, []);
      msgs.push({ id: String(Date.now()), from: sender, text: textVal, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
      writeStore(CAP_CHAT_KEY, msgs);
      if (sender === 'Captain') pushNotif('New Captain Message', textVal);
      input.value = '';
      renderCaptainWorkspace();
    });
  };
  handleChatSubmit('drv-chat-form', 'drv-chat-input', 'Captain');
  handleChatSubmit('sa-chat-form', 'sa-chat-input', 'Superadmin');
  byId('btn-admin-refresh')?.addEventListener('click', () => loadFleet({ force: true }));
  byId('admin-search-input')?.addEventListener('input', (e) => {
    state.adminQuery = e.target.value;
    renderSuperadminShell();
  });
  for (const chip of document.querySelectorAll('[data-admin-status]')) {
    chip.addEventListener('click', () => {
      state.adminStatusFilter = chip.dataset.adminStatus;
      for (const c of document.querySelectorAll('[data-admin-status]')) {
        c.classList.toggle('is-active', c === chip);
      }
      renderSuperadminShell();
    });
  }
  byId('btn-hud-voice')?.addEventListener('click', toggleVoiceMuteQuick);
  byId('btn-hud-report')?.addEventListener('click', () => report('road_blocked', ''));
  byId('btn-hud-end')?.addEventListener('click', endTrip);

  // Voice controls
  on('btn-voice', 'click', toggleVoiceMuteQuick);
  on('btn-voice-enable', 'click', () => {
    const next = !voice.snapshot().enabled;
    voice.setEnabled(next);
    save('voiceEnabled', next);
    renderVoiceControls();
  });
  on('btn-voice-mute', 'click', () => {
    const next = !voice.snapshot().muted;
    voice.setMuted(next);
    save('voiceMuted', next);
    renderVoiceControls();
  });
  on('btn-voice-test', 'click', () => {
    const res = voice.testSpeak();
    toast(res.reason, { type: res.ok ? 'info' : 'warning' });
  });
  on('voice-lang', 'change', (e) => {
    voice.setLang(e.target.value);
    save('voiceLang', e.target.value);
  });

  // Topbar, A11y
  on('btn-a11y', 'click', toggleA11y);
  on('btn-share', 'click', shareActiveTrip);

  // Driver actions
  on('btn-emergency-nav', 'click', emergencyNav);
  on('btn-open-search-from-nav', 'click', () => openPanel('search'));
  on('btn-gps-quick', 'click', toggleGps);
  on('btn-gps', 'click', toggleGps);
  on('btn-end', 'click', endTrip);
  on('offer-accept', 'click', acceptOffer);
  on('offer-keep', 'click', keepCurrent);

  // Incident reporting
  for (const btn of document.querySelectorAll('.mr-quick-btn')) {
    btn.addEventListener('click', () => report(btn.dataset.reportType, ''));
  }
  on('report-form', 'submit', (event) => {
    event.preventDefault();
    const type = byId('report-type').value;
    const description = byId('report-description').value.trim();
    byId('report-description').value = '';
    if (type) report(type, description);
  });

  // Driver hospital search
  let typing;
  on('search', 'input', () => {
    clearTimeout(typing);
    typing = setTimeout(loadHospitals, 300);
  });

  // RBAC Auth & Dev Role Selector
  byId('auth-login-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = byId('auth-email').value.trim();
    const password = byId('auth-password').value;
    if (email && password) await loginWithCredentials(email, password);
  });
  byId('btn-dev-login')?.addEventListener('click', async () => {
    const userId = byId('dev-account-select')?.value;
    if (userId) await loginWithDevAccount(userId);
  });
  byId('btn-sign-out')?.addEventListener('click', signOut);

  // Fleet map filters (top bar & search panel)
  for (const chip of document.querySelectorAll('[data-fleet-filter]')) {
    chip.addEventListener('click', () => applyFleetFilter(chip.dataset.fleetFilter));
  }
  byId('control-fuel-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.selectedAmbulanceId) return;
    const rate = Number(byId('control-fuel-rate')?.value);
    if (!Number.isFinite(rate) || rate <= 0) return;
    try {
      await fleetApi('PATCH', `/ambulances/${state.selectedAmbulanceId}`, {
        fuelConsumptionLPer100Km: rate
      });
      toast(`Updated vehicle fuel consumption to ${rate} L/100km.`, { type: 'success' });
      await loadFleet({ force: true });
    } catch (error) {
      toast(error.message, { type: 'error' });
    }
  });

  // Control Room search & filters
  on('control-search-input', 'input', (e) => {
    state.controlQuery = e.target.value;
    renderControlSearch();
  });
  for (const chip of document.querySelectorAll('[data-status-filter]')) {
    chip.addEventListener('click', () => {
      applyFleetFilter(chip.dataset.statusFilter);
    });
  }
  for (const chip of document.querySelectorAll('[data-severity-filter]')) {
    chip.addEventListener('click', () => {
      state.controlSeverityFilter = chip.dataset.severityFilter;
      for (const c of document.querySelectorAll('[data-severity-filter]')) {
        c.classList.toggle('is-active', c === chip);
      }
      renderControlSearch();
    });
  }
  on('btn-control-refresh', 'click', () => loadFleet({ force: true }));
  on('btn-control-focus', 'click', () => {
    if (state.selectedAmbulanceId) selectControlAmbulance(state.selectedAmbulanceId);
  });
  on('btn-control-clear', 'click', () => {
    state.selectedAmbulanceId = null;
    state.selectedTripId = null;
    renderControlNavDetails();
    renderControlFleetList();
    renderMap();
  });

  // Map controls
  on('btn-zoom-in', 'click', map.zoomIn);
  on('btn-zoom-out', 'click', map.zoomOut);
  on('btn-follow', 'click', () => {
    if (state.mode === 'control') {
      const pts = (state.fleetOverview?.ambulances ?? [])
        .map((a) => (a.gps?.latitude != null ? [a.gps.latitude, a.gps.longitude] : null))
        .filter(Boolean);
      if (pts.length) map.fitPoints(pts);
      else map.focusPoint(HOME.latitude, HOME.longitude, 13);
    } else {
      map.recentre();
    }
  });

  document.addEventListener('visibilitychange', keepScreenOn);

  setInterval(() => {
    applyTheme();
    if (state.mode === 'driver') sendPosition();
    if (state.mode === 'control') loadFleet({ force: false });
    if (Date.now() - state.reportsAt >= REPORTS_EVERY_MS) loadReports();
    if (Date.now() - state.roadsAt >= TRAFFIC_EVERY_MS) loadTraffic();
    if (state.watching || state.trip) render();
  }, 1000);
}

drawIcons();
applyTheme();
if (state.a11y) document.querySelector('.mr-app').classList.add('drv-a11y');
wire();
if (state.trackToken) {
  render();
  loadTrackedTrip();
  setInterval(loadTrackedTrip, 5000);
} else if (!hasAuth()) {
  window.location.replace('/');
} else if (PORTAL === 'admin' && !isAdminUser(state.user)) {
  window.location.replace('/');
} else if (PORTAL === 'driver' && isAdminUser(state.user)) {
  window.location.replace('/');
} else {
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  fetchMe().then(() => {
    if (!hasAuth()) {
      window.location.replace('/');
      return;
    }
    if (PORTAL === 'admin' && !isAdminUser(state.user)) {
      window.location.replace('/');
      return;
    }
    if (PORTAL === 'driver' && isAdminUser(state.user)) {
      window.location.replace('/');
      return;
    }
    resume().then(() => {
      if (PORTAL === 'admin') {
        loadFleet({ force: true });
      } else {
        loadHospitals();
        loadReports();
        loadTraffic();
        loadSignals();
        ensureDriverSession().then(() => render());
      }
      render();
      setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
    });
  });
}
