import './testCenter.css';
import { createTestCenterApi } from './api.js';
import { createSimulationMap } from './simMap.js';

const PRIMARY_TABS = [
  ['overview', 'Overview'],
  ['simulation', 'Simulation'],
  ['scenarios', 'Scenarios & Runs'],
  ['quality', 'Quality & Security'],
  ['monitoring', 'Monitoring'],
];

const SCENARIO_SUBTABS = [
  ['scenarios', 'Scenarios'],
  ['groups', 'Test Groups'],
  ['executions', 'Executions'],
  ['routing', 'Routing'],
  ['assertions', 'Assertions'],
  ['history', 'Reports'],
];

const QUALITY_SUBTABS = [
  ['findings', 'Findings & Notes'],
  ['security', 'Security'],
  ['performance', 'Performance'],
];

const GPS_CONDITIONS = [
  'normal', 'delayed', 'lost', 'stale', 'drift', 'jump',
  'invalid', 'duplicate', 'out_of_order', 'low_frequency',
  'network_interruption', 'reconnection', 'route_deviation', 'return_to_route',
];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c === undefined || c === null) continue;
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return node;
}

function badge(text, tone = 'info') {
  return el('span', { class: `mr-tc-badge ${tone}` }, text);
}

function toneForResult(r) {
  if (r === 'PASS' || r === 'COMPLETED' || r === 'Closed' || r === 'Retest Passed') return 'pass';
  if (r === 'FAIL' || r === 'FAILED' || r === 'critical' || r === 'high' || r === 'Retest Failed') return 'fail';
  if (r === 'PARTIAL' || r === 'BLOCKED' || r === 'WARN' || r === 'medium') return 'warn';
  return 'info';
}

function primaryGroupFor(mod) {
  if (['scenarios', 'groups', 'executions', 'routing', 'assertions', 'history'].includes(mod)) return 'scenarios';
  if (['findings', 'security', 'performance'].includes(mod)) return 'quality';
  return mod;
}

export function createTestCenterController({ getToken, notify }) {
  const api = createTestCenterApi(getToken);
  const st = {
    mounted: false,
    root: null,
    activeModule: 'overview',
    overview: null,
    monitoring: null,
    healthReady: null,
    scenarios: [],
    groups: [],
    simulations: [],
    activeSim: null,
    executions: [],
    selectedExec: null,
    findings: [],
    notes: [],
    securityChecks: [],
    perfRuns: [],
    simMap: null,
    simMapNode: null,
    playbackTimer: null,
    mapClickMode: null,
    draftOrigin: null,
    draftDest: null,
    error: null,
    // Progressive disclosure toggles (hidden until clicked)
    openDrawers: new Set(),
  };

  const isOpen = (key) => st.openDrawers.has(key);
  const toggleDrawer = (key) => {
    if (st.openDrawers.has(key)) st.openDrawers.delete(key);
    else st.openDrawers.add(key);
    render();
  };

  function drawer(key, title, contentNode) {
    const open = isOpen(key);
    return el(
      'div',
      { class: 'mr-tc-drawer' },
      el(
        'button',
        { type: 'button', class: 'mr-tc-drawer-btn', onclick: () => toggleDrawer(key) },
        el('span', null, title),
        el('span', { class: 'mr-note' }, open ? 'Hide −' : 'Show +'),
      ),
      open ? el('div', { class: 'mr-tc-drawer-body' }, contentNode) : null,
    );
  }

  function safeRun(fn) {
    return async (...args) => {
      try {
        await fn(...args);
      } catch (err) {
        notify?.(err?.message || 'Operation failed.');
      }
    };
  }

  function stopPlaybackTimer() {
    if (st.playbackTimer) {
      clearInterval(st.playbackTimer);
      st.playbackTimer = null;
    }
  }

  async function refreshModuleData(mod = st.activeModule) {
    st.error = null;
    try {
      if (mod === 'overview') {
        st.overview = await api.getOverview();
      } else if (mod === 'monitoring') {
        const [mon, health] = await Promise.all([api.getMonitoring(), api.getHealthReady()]);
        st.monitoring = mon;
        st.healthReady = health;
      } else if (mod === 'scenarios') {
        st.scenarios = await api.listScenarios();
      } else if (mod === 'groups') {
        const [groups, scenarios] = await Promise.all([api.listGroups(), api.listScenarios()]);
        st.groups = groups;
        st.scenarios = scenarios;
      } else if (mod === 'simulation') {
        const [sims, scenarios] = await Promise.all([api.listSimulations(), api.listScenarios()]);
        st.simulations = sims;
        st.scenarios = scenarios;
        if (!st.activeSim && st.simulations.length) st.activeSim = st.simulations[0];
      } else if (mod === 'executions' || mod === 'routing' || mod === 'assertions' || mod === 'history') {
        st.executions = await api.listExecutions();
        if (!st.selectedExec && st.executions.length) {
          st.selectedExec = await api.getExecution(st.executions[0].id);
        } else if (st.selectedExec) {
          st.selectedExec = await api.getExecution(st.selectedExec.id);
        }
      } else if (mod === 'findings') {
        const [findings, notes] = await Promise.all([api.listFindings(), api.listNotes()]);
        st.findings = findings;
        st.notes = notes;
      } else if (mod === 'security') {
        st.securityChecks = await api.listSecurityChecks();
      } else if (mod === 'performance') {
        st.perfRuns = await api.listPerfRuns();
      }
    } catch (err) {
      st.error = err.message;
    }
    render();
  }

  function renderOverview() {
    const sim = st.overview?.simulation;
    const prod = st.overview?.production;
    if (!sim) return el('p', { class: 'mr-note' }, 'Loading Test Center overview...');

    const passRate = sim.totalExecutions
      ? `${Math.round((sim.passedExecutions / sim.totalExecutions) * 100)}%`
      : '—';

    return el(
      'div',
      { class: 'mr-tc-stack' },
      el(
        'div',
        { class: 'mr-tc-grid' },
        ...[
          ['Scenarios', sim.totalScenarios],
          ['Pass Rate', passRate],
          ['Open Findings', sim.openFindings],
          ['Avg Routing', sim.avgRoutingResponseMs ? `${sim.avgRoutingResponseMs} ms` : '—'],
        ].map(([label, val]) =>
          el('div', { class: 'mr-tc-card' },
            el('div', { class: 'mr-tc-kpi-lbl' }, label),
            el('div', { class: 'mr-tc-kpi-val' }, String(val)),
          ),
        ),
      ),
      el(
        'div',
        { class: 'mr-tc-toolbar' },
        el('button', {
          type: 'button',
          class: 'mr-tc-btn primary',
          onclick: () => { st.activeModule = 'simulation'; refreshModuleData('simulation'); },
        }, 'Open Driver Simulation'),
        el('button', {
          type: 'button',
          class: 'mr-tc-btn',
          onclick: () => { st.activeModule = 'scenarios'; refreshModuleData('scenarios'); },
        }, 'Manage Scenarios'),
        el('button', {
          type: 'button',
          class: 'mr-tc-btn',
          onclick: () => refreshModuleData('overview'),
        }, 'Refresh'),
      ),
      drawer(
        'ov-metrics',
        'Detailed Metrics & Production Snapshot',
        el(
          'div',
          { class: 'mr-tc-stack' },
          el('div', { class: 'mr-tc-grid' },
            ...[
              ['Test Groups', sim.totalGroups],
              ['Total Executions', sim.totalExecutions],
              ['Passed', sim.passedExecutions],
              ['Failed', sim.failedExecutions],
              ['Blocked', sim.blockedExecutions],
              ['Critical Findings', sim.criticalFindings],
              ['Security Findings', sim.securityFindings],
              ['Avg Reroute', sim.avgReroutingResponseMs ? `${sim.avgReroutingResponseMs} ms` : '—'],
            ].map(([label, val]) =>
              el('div', { class: 'mr-tc-card-soft' },
                el('div', { class: 'mr-tc-kpi-lbl' }, label),
                el('div', { class: 'mr-tc-kpi-val', style: 'font-size:1.35rem' }, String(val)),
              ),
            ),
          ),
          el('p', { class: 'mr-note' },
            `Production (Read-Only): ${prod?.activeTrips ?? 0} active trips · ${prod?.onDutyVehicles ?? 0} on-duty · ${prod?.freshGpsVehicles ?? 0} fresh GPS · ${prod?.activeRoadReports ?? 0} reports`,
          ),
        ),
      ),
      drawer(
        'ov-activity',
        `Recent Test Activity (${sim.recentActivity?.length ?? 0})`,
        sim.recentActivity?.length
          ? el('table', { class: 'mr-tc-table' },
              el('thead', null, el('tr', null, el('th', null, 'Scenario'), el('th', null, 'Status'), el('th', null, 'Result'), el('th', null, 'Time'))),
              el('tbody', null,
                ...sim.recentActivity.map((r) =>
                  el('tr', null,
                    el('td', null, r.scenario_name || r.group_name || r.id.slice(0, 8)),
                    el('td', null, badge(r.status, toneForResult(r.status))),
                    el('td', null, badge(r.result, toneForResult(r.result))),
                    el('td', null, new Date(r.created_at).toLocaleString()),
                  ),
                ),
              ),
            )
          : el('p', { class: 'mr-note' }, 'No test executions yet.'),
      ),
    );
  }

  function renderSimulation() {
    const sim = st.activeSim;
    if (!st.simMapNode) {
      st.simMapNode = el('div', { id: 'tc-sim-map', class: 'mr-tc-map' });
    }
    const mapBox = st.simMapNode;
    setTimeout(() => {
      if (!document.body.contains(mapBox)) return;
      if (!st.simMap) {
        st.simMap = createSimulationMap(mapBox, {
          onMapClick: safeRun(async (coord) => {
            if (st.mapClickMode === 'origin') {
              st.draftOrigin = {
                latitude: Number(coord.latitude.toFixed(5)),
                longitude: Number(coord.longitude.toFixed(5)),
              };
              st.mapClickMode = 'destination';
              notify?.('Point A (Origin) set. Now click map for Point B (Destination).');
              render();
            } else if (st.mapClickMode === 'destination') {
              st.draftDest = {
                latitude: Number(coord.latitude.toFixed(5)),
                longitude: Number(coord.longitude.toFixed(5)),
              };
              const origin = st.draftOrigin ?? st.activeSim?.origin ?? { latitude: 22.3072, longitude: 73.1812 };
              st.mapClickMode = null;
              stopPlaybackTimer();
              const res = await api.initSimulation({ origin, destination: st.draftDest });
              st.activeSim = res.simulation;
              st.openDrawers.delete('sim-setup');
              notify?.(res.routingError ? `Route error: ${res.routingError}` : `Point A → Point B ready (${res.routingResponseMs}ms)`);
              render();
            } else if (st.mapClickMode === 'hurdle' && st.activeSim) {
              st.mapClickMode = null;
              const res = await api.tickSimulation(st.activeSim.id, {
                action: 'inject_hurdle',
                hurdle: { type: 'full_blockage', severity: 'critical', latitude: coord.latitude, longitude: coord.longitude },
              });
              st.activeSim = res.simulation;
              notify?.(res.eventNote || 'Blockage injected & Valhalla reroute evaluated.');
              render();
            }
          }),
        });
      }
      if (sim) st.simMap.renderSimulation(sim);
      if (st.mapClickMode === 'origin' || st.mapClickMode === 'destination') {
        st.simMap.setDraftPoints(st.draftOrigin ?? sim?.origin, st.draftDest ?? sim?.destination);
      }
      st.simMap.invalidate();
    }, 0);

    const originVal = st.draftOrigin ?? sim?.origin ?? { latitude: 22.3072, longitude: 73.1812 };
    const destVal = st.draftDest ?? sim?.destination ?? { latitude: 22.3225, longitude: 73.2105 };
    const originLat = el('input', { type: 'number', step: '0.0001', value: originVal.latitude });
    const originLng = el('input', { type: 'number', step: '0.0001', value: originVal.longitude });
    const destLat = el('input', { type: 'number', step: '0.0001', value: destVal.latitude });
    const destLng = el('input', { type: 'number', step: '0.0001', value: destVal.longitude });
    const condSelect = el('select', null, ...GPS_CONDITIONS.map((c) => el('option', { value: c }, c)));

    const tick = async (payload) => {
      if (!st.activeSim) return;
      try {
        const res = await api.tickSimulation(st.activeSim.id, payload);
        st.activeSim = res.simulation;
        if (res.eventNote) notify?.(res.eventNote);
        if (st.activeSim.status !== 'RUNNING') stopPlaybackTimer();
        render();
      } catch (err) {
        notify?.(err.message);
      }
    };

    const startAutoPlay = async () => {
      await tick({ action: 'start' });
      stopPlaybackTimer();
      const ms = Math.max(250, Math.round(1200 / (st.activeSim?.playback_speed || 1)));
      st.playbackTimer = setInterval(async () => {
        if (!st.activeSim || st.activeSim.status !== 'RUNNING') {
          stopPlaybackTimer();
          return;
        }
        await tick({ action: 'step_forward', gpsCondition: 'normal' });
      }, ms);
    };

    // Auto-open setup drawer if no active session yet
    if (!sim && !st.openDrawers.has('sim-setup')) {
      st.openDrawers.add('sim-setup');
    }

    const scenarioSelect = el(
      'select',
      null,
      el('option', { value: '' }, '— Select a saved scenario —'),
      ...st.scenarios.map((s) => el('option', { value: s.id }, `${s.code} · ${s.name}`)),
    );

    const setupForm = el(
      'div',
      { class: 'mr-tc-stack' },
      st.scenarios.length
        ? el('div', { class: 'mr-tc-toolbar' },
            el('div', { class: 'mr-tc-field', style: 'flex:1' }, el('span', null, 'Load Saved Scenario'), scenarioSelect),
            el('button', {
              type: 'button',
              class: 'mr-tc-btn primary',
              style: 'align-self:flex-end',
              onclick: safeRun(async () => {
                const sc = st.scenarios.find((x) => x.id === scenarioSelect.value);
                if (!sc) return notify?.('Select a scenario first.');
                stopPlaybackTimer();
                const res = await api.initSimulation({
                  scenarioId: sc.id,
                  origin: sc.origin,
                  destination: sc.destination,
                  hurdles: sc.hurdles ?? [],
                });
                st.activeSim = res.simulation;
                st.openDrawers.delete('sim-setup');
                notify?.(`Loaded ${sc.code} into live simulation`);
                render();
              }),
            }, 'Load Scenario'),
          )
        : null,
      el('div', { class: 'mr-tc-form-grid' },
        el('label', { class: 'mr-tc-field' }, 'Origin Lat', originLat),
        el('label', { class: 'mr-tc-field' }, 'Origin Lng', originLng),
        el('label', { class: 'mr-tc-field' }, 'Dest Lat', destLat),
        el('label', { class: 'mr-tc-field' }, 'Dest Lng', destLng),
      ),
      el('button', {
        type: 'button',
        class: 'mr-tc-btn primary',
        onclick: safeRun(async () => {
          stopPlaybackTimer();
          const res = await api.initSimulation({
            origin: { latitude: Number(originLat.value), longitude: Number(originLng.value) },
            destination: { latitude: Number(destLat.value), longitude: Number(destLng.value) },
          });
          st.activeSim = res.simulation;
          st.openDrawers.delete('sim-setup');
          notify?.(res.routingError ? `Simulation created (Routing error: ${res.routingError})` : `Simulation ready (${res.routingResponseMs}ms)`);
          render();
        }),
      }, 'Initialize Session'),
    );

    const hurdleControls = el(
      'div',
      { class: 'mr-tc-stack' },
      el('div', { class: 'mr-tc-field' }, el('span', null, 'GPS Condition'), condSelect),
      el('div', { class: 'mr-tc-toolbar' },
        el('button', { type: 'button', class: 'mr-tc-btn', onclick: () => tick({ action: 'inject_gps', gpsCondition: condSelect.value }), disabled: !sim ? 'true' : null }, 'Inject GPS Event'),
        el('button', {
          type: 'button',
          class: `mr-tc-btn ${st.mapClickMode === 'hurdle' ? 'danger' : ''}`,
          onclick: () => { st.mapClickMode = 'hurdle'; notify?.('Click anywhere on the simulation map to place a road blockage.'); render(); },
          disabled: !sim ? 'true' : null,
        }, st.mapClickMode === 'hurdle' ? 'Click Map Now...' : 'Place Blockage on Map'),
      ),
    );

    const stepLogTable = sim?.gps_history?.length
      ? el('div', { class: 'mr-tc-scroll' },
          el('table', { class: 'mr-tc-table' },
            el('thead', null, el('tr', null, el('th', null, 'Step'), el('th', null, 'Condition'), el('th', null, 'Signal'), el('th', null, 'Time'))),
            el('tbody', null,
              ...[...(sim.gps_history ?? [])].reverse().slice(0, 20).map((h) =>
                el('tr', null,
                  el('td', null, String(h.step ?? '—')),
                  el('td', null, String(h.condition ?? '—')),
                  el('td', null, String(h.signalStatus ?? '—')),
                  el('td', null, h.timestamp ? new Date(h.timestamp).toLocaleTimeString() : '—'),
                ),
              ),
            ),
          ),
        )
      : el('p', { class: 'mr-note' }, 'No telemetry steps recorded yet.');

    return el(
      'div',
      { class: 'mr-tc-two-col' },
      el('div', { class: 'mr-tc-map-frame' },
        el('div', { class: 'mr-tc-map-hud' },
          el('strong', null, 'Virtual Ambulance Simulation'),
          el('span', null, sim ? `${sim.id.slice(0, 8)} · ${sim.status}` : 'No active session'),
        ),
        el('div', { class: 'mr-tc-map-wrap' },
          mapBox,
          sim?.current_route
            ? el('div', { class: 'mr-tc-map-float' },
                el('strong', null, `${sim.current_route.distanceKm} km`),
                el('small', null, `ETA ${sim.current_route.durationSeconds} s · ${sim.reroute_count} reroutes`),
              )
            : null,
        ),
        el('div', { class: 'mr-tc-map-bar' },
          el('div', { class: 'mr-tc-toolbar' },
            el('button', {
              type: 'button',
              class: `mr-tc-btn sm ${st.mapClickMode === 'origin' ? 'primary' : ''}`,
              onclick: () => {
                st.mapClickMode = st.mapClickMode === 'origin' ? null : 'origin';
                if (st.mapClickMode === 'origin') notify?.('Click map to pick Point A (Origin)');
                render();
              },
            }, st.mapClickMode === 'origin' ? 'Click Map: Point A...' : 'Set Point A'),
            el('button', {
              type: 'button',
              class: `mr-tc-btn sm ${st.mapClickMode === 'destination' ? 'primary' : ''}`,
              onclick: () => {
                st.mapClickMode = st.mapClickMode === 'destination' ? null : 'destination';
                if (st.mapClickMode === 'destination') notify?.('Click map to pick Point B (Destination)');
                render();
              },
            }, st.mapClickMode === 'destination' ? 'Click Map: Point B...' : 'Set Point B'),
            el('button', { type: 'button', class: 'mr-tc-btn primary sm', onclick: startAutoPlay, disabled: !sim ? 'true' : null }, sim?.status === 'PAUSED' ? 'Resume' : 'Start'),
            el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => { stopPlaybackTimer(); tick({ action: 'pause' }); }, disabled: !sim ? 'true' : null }, 'Pause'),
            el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => tick({ action: 'step_backward' }), disabled: !sim ? 'true' : null }, '◀'),
            el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => tick({ action: 'step_forward', gpsCondition: condSelect.value }), disabled: !sim ? 'true' : null }, '▶'),
            el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => { stopPlaybackTimer(); tick({ action: 'reset' }); }, disabled: !sim ? 'true' : null }, 'Reset'),
            el('button', { type: 'button', class: 'mr-tc-btn danger sm', onclick: () => { stopPlaybackTimer(); tick({ action: 'stop' }); }, disabled: !sim ? 'true' : null }, 'Stop'),
          ),
          el('div', { class: 'mr-tc-toolbar' },
            ...[1, 2, 5, 10].map((spd) =>
              el('button', {
                type: 'button',
                class: `mr-tc-btn sm ${sim?.playback_speed === spd ? 'primary' : ''}`,
                onclick: () => tick({ action: 'set_speed', playbackSpeed: spd }),
                disabled: !sim ? 'true' : null,
              }, `${spd}x`),
            ),
          ),
        ),
      ),
      el('div', { class: 'mr-tc-stack' },
        sim
          ? el('div', { class: 'mr-tc-card' },
              el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
                el('h3', { class: 'mr-tc-card-title' }, 'Live Telemetry'),
                badge(sim.gps_signal_status, toneForResult(sim.gps_signal_status === 'ok' ? 'PASS' : 'WARN')),
              ),
              el('div', { class: 'mr-tc-grid', style: 'grid-template-columns:1fr 1fr;gap:10px' },
                el('div', { class: 'mr-tc-card-soft' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Distance'), el('div', { class: 'mr-tc-kpi-val', style: 'font-size:1.2rem' }, sim.current_route ? `${sim.current_route.distanceKm} km` : '—')),
                el('div', { class: 'mr-tc-card-soft' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Est. Arrival'), el('div', { class: 'mr-tc-kpi-val', style: 'font-size:1.2rem' }, sim.current_route ? `${new Date(Date.now() + sim.current_route.durationSeconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (${sim.current_route.durationSeconds}s)` : '—')),
                el('div', { class: 'mr-tc-card-soft' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Routes (A→B)'), el('div', { class: 'mr-tc-kpi-val', style: 'font-size:1.2rem' }, sim.current_route ? `${1 + (sim.alternative_routes?.length ?? 0)} routes` : '—')),
                el('div', { class: 'mr-tc-card-soft' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Reroutes / Off'), el('div', { class: 'mr-tc-kpi-val', style: 'font-size:1.2rem' }, `${sim.reroute_count} · ${sim.off_route ? 'YES' : 'NO'}`)),
              ),
              el('div', { class: 'mr-tc-toolbar', style: 'margin-top:12px' },
                el('button', {
                  type: 'button',
                  class: 'mr-tc-btn primary sm',
                  onclick: safeRun(async () => {
                    await api.tickSimulation(sim.id, { action: 'inject_gps', gpsCondition: 'route_deviation' });
                    const res = await api.tickSimulation(sim.id, { action: 'inject_gps', gpsCondition: 'route_deviation' });
                    st.activeSim = res.simulation;
                    notify?.(res.eventNote || 'Live deviation reroute evaluated');
                    render();
                  }),
                }, 'Reroute (Deviation)'),
                el('button', {
                  type: 'button',
                  class: 'mr-tc-btn sm',
                  onclick: safeRun(async () => {
                    const pts = sim.gps_points ?? [];
                    const target = pts[Math.min(Math.max(0, pts.length - 2), (sim.current_step_index ?? 0) + 3)] ?? sim.destination;
                    const res = await api.tickSimulation(sim.id, {
                      action: 'inject_hurdle',
                      hurdle: { type: 'full_blockage', severity: 'critical', latitude: target.latitude, longitude: target.longitude },
                    });
                    st.activeSim = res.simulation;
                    notify?.(res.eventNote || 'Blockage ahead injected & rerouted');
                    render();
                  }),
                }, 'Blockage Ahead'),
                el('button', {
                  type: 'button',
                  class: 'mr-tc-btn sm',
                  onclick: safeRun(async () => {
                    const res = await api.tickSimulation(sim.id, { action: 'simulate_delay', delaySeconds: 360 });
                    st.activeSim = res.simulation;
                    notify?.(res.eventNote || '+6m delay evaluated');
                    render();
                  }),
                }, '+6m Delay Reroute'),
              ),
            )
          : null,
        drawer('sim-setup', 'Session Setup & Coordinates', setupForm),
        drawer('sim-hurdles', 'Inject GPS Event & Road Blockage', hurdleControls),
        drawer('sim-log', `Telemetry Step Log (${sim?.gps_history?.length ?? 0})`, stepLogTable),
      ),
    );
  }

  function renderScenarios() {
    const nameIn = el('input', { type: 'text', placeholder: 'e.g. Vadodara Road Blockage Reroute' });
    const catIn = el('select', null, ...['road_traffic', 'gps', 'routing', 'network_infra', 'performance', 'security'].map((c) => el('option', { value: c }, c)));
    const sevIn = el('select', null, ...['low', 'medium', 'high', 'critical'].map((s) => el('option', { value: s }, s)));
    const hurdleIn = el('select', null, ...['full_blockage', 'partial_blockage', 'gps_loss', 'gps_stale', 'gps_invalid', 'route_deviation', 'accident'].map((h) => el('option', { value: h }, h)));
    const expReroute = el('input', { type: 'checkbox', checked: 'true' });

    const createForm = el(
      'div',
      { class: 'mr-tc-card' },
      el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
        el('h3', { class: 'mr-tc-card-title' }, 'New Test Scenario'),
        el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => toggleDrawer('new-scenario') }, 'Close'),
      ),
      el('div', { class: 'mr-tc-form-grid' },
        el('label', { class: 'mr-tc-field' }, 'Scenario Name', nameIn),
        el('label', { class: 'mr-tc-field' }, 'Category', catIn),
        el('label', { class: 'mr-tc-field' }, 'Severity', sevIn),
        el('label', { class: 'mr-tc-field' }, 'Primary Hurdle', hurdleIn),
        el('label', { class: 'mr-tc-field' }, 'Expect Reroute', expReroute),
      ),
      el('button', {
        type: 'button',
        class: 'mr-tc-btn primary',
        style: 'margin-top:14px',
        onclick: async () => {
          if (!nameIn.value.trim()) return notify?.('Scenario name is required.');
          await api.createScenario({
            name: nameIn.value.trim(),
            category: catIn.value,
            severity: sevIn.value,
            origin: { latitude: 22.3072, longitude: 73.1812, label: 'SSG Hospital Area' },
            destination: { latitude: 22.3225, longitude: 73.2105, label: 'Gotri Medical' },
            hurdles: [{ type: hurdleIn.value, severity: sevIn.value, activateAtStep: 2, durationSteps: 6 }],
            expectedOutcomes: {
              reroutingTriggered: expReroute.checked,
              ...(hurdleIn.value.includes('blockage') || hurdleIn.value === 'accident' ? { blockageAvoided: true } : {}),
              ...(hurdleIn.value.startsWith('gps_') ? { gpsConditionHandled: hurdleIn.value.replace('gps_', '') } : {}),
            },
          });
          nameIn.value = '';
          st.openDrawers.delete('new-scenario');
          notify?.('Scenario saved.');
          refreshModuleData('scenarios');
        },
      }, 'Save Scenario'),
    );

    return el(
      'div',
      { class: 'mr-tc-stack' },
      isOpen('new-scenario') ? createForm : null,
      el('div', { class: 'mr-tc-card' },
        el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
          el('h3', { class: 'mr-tc-card-title' }, `Scenarios (${st.scenarios.length})`),
          el('button', {
            type: 'button',
            class: 'mr-tc-btn primary',
            onclick: () => toggleDrawer('new-scenario'),
          }, isOpen('new-scenario') ? 'Cancel' : '+ New Scenario'),
        ),
        st.scenarios.length
          ? el('table', { class: 'mr-tc-table' },
              el('thead', null, el('tr', null, el('th', null, 'Code'), el('th', null, 'Name'), el('th', null, 'Category'), el('th', null, 'Severity'), el('th', null, 'Actions'))),
              el('tbody', null,
                ...st.scenarios.map((s) =>
                  el('tr', null,
                    el('td', null, s.code),
                    el('td', null, s.name),
                    el('td', null, s.category),
                    el('td', null, badge(s.severity, toneForResult(s.severity))),
                    el('td', null,
                      el('div', { class: 'mr-tc-toolbar' },
                        el('button', {
                          type: 'button',
                          class: 'mr-tc-btn primary sm',
                          onclick: async () => {
                            const exec = await api.executeScenario({ scenarioId: s.id });
                            st.selectedExec = await api.getExecution(exec.id);
                            st.activeModule = 'assertions';
                            notify?.(`Executed ${s.code}: ${exec.result}`);
                            refreshModuleData('assertions');
                          },
                        }, 'Execute'),
                        el('button', {
                          type: 'button',
                          class: 'mr-tc-btn sm',
                          onclick: async () => {
                            await api.duplicateScenario(s.id);
                            refreshModuleData('scenarios');
                          },
                        }, 'Duplicate'),
                      ),
                    ),
                  ),
                ),
              ),
            )
          : el('p', { class: 'mr-note' }, 'No scenarios created yet. Click "+ New Scenario" to add one.'),
      ),
    );
  }

  function renderGroups() {
    const gName = el('input', { type: 'text', placeholder: 'e.g. Road Blockage Suite' });
    const gMode = el('select', null, el('option', { value: 'sequential' }, 'Sequential'), el('option', { value: 'parallel' }, 'Parallel (Bounded)'));

    const createForm = el(
      'div',
      { class: 'mr-tc-card' },
      el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
        el('h3', { class: 'mr-tc-card-title' }, 'New Test Group'),
        el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => toggleDrawer('new-group') }, 'Close'),
      ),
      el('div', { class: 'mr-tc-form-grid' },
        el('label', { class: 'mr-tc-field' }, 'Group Name', gName),
        el('label', { class: 'mr-tc-field' }, 'Execution Mode', gMode),
      ),
      el('button', {
        type: 'button',
        class: 'mr-tc-btn primary',
        style: 'margin-top:14px',
        onclick: async () => {
          if (!gName.value.trim()) return notify?.('Group name is required.');
          await api.createGroup({
            name: gName.value.trim(),
            executionMode: gMode.value,
            scenarioIds: st.scenarios.slice(0, 5).map((s) => s.id),
          });
          gName.value = '';
          st.openDrawers.delete('new-group');
          notify?.('Test group created.');
          refreshModuleData('groups');
        },
      }, 'Create Group'),
    );

    return el(
      'div',
      { class: 'mr-tc-stack' },
      isOpen('new-group') ? createForm : null,
      el('div', { class: 'mr-tc-card' },
        el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
          el('h3', { class: 'mr-tc-card-title' }, `Test Groups (${st.groups.length})`),
          el('button', { type: 'button', class: 'mr-tc-btn primary', onclick: () => toggleDrawer('new-group') }, isOpen('new-group') ? 'Cancel' : '+ New Group'),
        ),
        st.groups.length
          ? el('table', { class: 'mr-tc-table' },
              el('thead', null, el('tr', null, el('th', null, 'Name'), el('th', null, 'Mode'), el('th', null, 'Scenarios'), el('th', null, 'Actions'))),
              el('tbody', null,
                ...st.groups.map((g) =>
                  el('tr', null,
                    el('td', null, g.name),
                    el('td', null, `${g.execution_mode} (max ${g.max_concurrency})`),
                    el('td', null, String(g.scenarios?.length ?? 0)),
                    el('td', null,
                      el('button', {
                        type: 'button',
                        class: 'mr-tc-btn primary sm',
                        onclick: async () => {
                          const res = await api.executeGroup(g.id);
                          notify?.(`Group completed ${res.executions?.length ?? 0} scenarios.`);
                          st.activeModule = 'executions';
                          refreshModuleData('executions');
                        },
                      }, 'Run Group'),
                    ),
                  ),
                ),
              ),
            )
          : el('p', { class: 'mr-note' }, 'No test groups created yet.'),
      ),
    );
  }

  function renderExecutions() {
    const exec = st.selectedExec;
    return el(
      'div',
      { class: 'mr-tc-two-col' },
      el('div', { class: 'mr-tc-card' },
        el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
          el('h3', { class: 'mr-tc-card-title' }, `Executions (${st.executions.length})`),
          el('button', {
            type: 'button',
            class: 'mr-tc-btn sm',
            onclick: async () => {
              const r = await api.recoverStaleExecutions();
              notify?.(`Recovered ${r.recovered} stale executions.`);
              refreshModuleData('executions');
            },
          }, 'Recover Stale'),
        ),
        st.executions.length
          ? el('table', { class: 'mr-tc-table' },
              el('thead', null, el('tr', null, el('th', null, 'Scenario'), el('th', null, 'Status'), el('th', null, 'Result'))),
              el('tbody', null,
                ...st.executions.map((e) =>
                  el('tr', { class: 'is-clickable', onclick: async () => { st.selectedExec = await api.getExecution(e.id); render(); } },
                    el('td', null, e.scenario_name || e.id.slice(0, 8)),
                    el('td', null, badge(e.status, toneForResult(e.status))),
                    el('td', null, badge(e.result, toneForResult(e.result))),
                  ),
                ),
              ),
            )
          : el('p', { class: 'mr-note' }, 'No executions recorded yet.'),
      ),
      el('div', { class: 'mr-tc-card' },
        el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
          el('h3', { class: 'mr-tc-card-title' }, exec ? `Logs · ${exec.id.slice(0, 8)}` : 'Select an execution'),
          exec
            ? el('div', { class: 'mr-tc-toolbar' },
                el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => { st.activeModule = 'routing'; render(); } }, 'Routing'),
                el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => { st.activeModule = 'assertions'; render(); } }, 'Assertions'),
              )
            : null,
        ),
        exec?.events?.length
          ? el('div', { class: 'mr-tc-scroll' },
              ...exec.events.map((ev) =>
                el('div', { style: 'padding:8px 0;border-bottom:1px solid var(--border,#e4e6eb);font-size:12px' },
                  badge(ev.level, toneForResult(ev.level === 'error' ? 'FAIL' : ev.level === 'warn' ? 'WARN' : 'PASS')),
                  ' ',
                  el('strong', null, ev.event_type),
                  ': ',
                  ev.message,
                ),
              ),
            )
          : el('p', { class: 'mr-note' }, 'Click any execution on the left to inspect its event log.'),
      ),
    );
  }

  function renderRoutingIntelligence() {
    const exec = st.selectedExec;
    const rc = exec?.routing_comparison;
    const fc = exec?.fuel_comparison;
    if (!exec || !rc) {
      return el('div', { class: 'mr-tc-card' }, el('p', { class: 'mr-note' }, 'Select or execute a scenario to inspect Valhalla routing and fuel/CO₂ comparison.'));
    }
    return el(
      'div',
      { class: 'mr-tc-stack' },
      el('div', { class: 'mr-tc-grid' },
        el('div', { class: 'mr-tc-card' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Initial Route'), el('div', { class: 'mr-tc-kpi-val' }, rc.initialRoute ? `${rc.initialRoute.distanceKm} km` : '—'), el('div', { class: 'mr-note' }, rc.initialRoute ? `${rc.initialRoute.durationSeconds} s` : '')),
        el('div', { class: 'mr-tc-card' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Final Route'), el('div', { class: 'mr-tc-kpi-val' }, rc.finalRoute ? `${rc.finalRoute.distanceKm} km` : '—'), el('div', { class: 'mr-note' }, rc.finalRoute ? `${rc.finalRoute.durationSeconds} s` : '')),
        el('div', { class: 'mr-tc-card' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Reroutes'), el('div', { class: 'mr-tc-kpi-val' }, String(rc.rerouteCount ?? 0))),
        el('div', { class: 'mr-tc-card' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Blockage Cleared'), el('div', { class: 'mr-tc-kpi-val' }, rc.avoidanceVerified === null ? 'N/A' : rc.avoidanceVerified ? `Yes (${rc.minHurdleClearanceM}m)` : `No (${rc.minHurdleClearanceM}m)`)),
      ),
      fc
        ? drawer(
            'routing-fuel',
            'Fuel & CO₂ Validation (Estimated)',
            el('div', { class: 'mr-tc-stack' },
              el('p', { class: 'mr-note' }, fc.note),
              el('div', { class: 'mr-tc-grid' },
                el('div', { class: 'mr-tc-card-soft' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Initial Fuel'), `${fc.initial.estimatedFuelLiters} L (${fc.initial.estimatedCo2Kg} kg CO₂)`),
                el('div', { class: 'mr-tc-card-soft' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Final Fuel'), `${fc.final.estimatedFuelLiters} L (${fc.final.estimatedCo2Kg} kg CO₂)`),
                el('div', { class: 'mr-tc-card-soft' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Fuel Diff'), `${fc.fuelDiffLiters} L`),
                el('div', { class: 'mr-tc-card-soft' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'CO₂ Diff'), `${fc.co2DiffKg} kg`),
              ),
            ),
          )
        : null,
    );
  }

  function renderAssertions() {
    const exec = st.selectedExec;
    const rows = exec?.assertions ?? [];
    return el(
      'div',
      { class: 'mr-tc-card' },
      el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
        el('h3', { class: 'mr-tc-card-title' }, exec ? `Expected vs Actual · ${exec.scenario_name || exec.id.slice(0, 8)}` : 'Expected vs Actual'),
        exec ? badge(exec.result, toneForResult(exec.result)) : null,
      ),
      rows.length
        ? el('table', { class: 'mr-tc-table' },
            el('thead', null, el('tr', null, el('th', null, 'Metric'), el('th', null, 'Expected'), el('th', null, 'Actual'), el('th', null, 'Diff'), el('th', null, 'Status'), el('th', null, 'Evidence'))),
            el('tbody', null,
              ...rows.map((a) =>
                el('tr', null,
                  el('td', null, a.metric),
                  el('td', null, String(a.expected)),
                  el('td', null, String(a.actual)),
                  el('td', null, String(a.difference ?? '—')),
                  el('td', null, badge(a.status, toneForResult(a.status))),
                  el('td', null, a.evidence || '—'),
                ),
              ),
            ),
          )
        : el('p', { class: 'mr-note' }, 'No assertions evaluated yet. Run a scenario to compare Expected vs Actual.'),
    );
  }

  function renderFindings() {
    const fTitle = el('input', { type: 'text', placeholder: 'Finding title' });
    const fCat = el('select', null, ...['functional', 'routing', 'gps', 'security', 'performance', 'ui', 'data_isolation'].map((c) => el('option', { value: c }, c)));
    const fSev = el('select', null, ...['low', 'medium', 'high', 'critical'].map((s) => el('option', { value: s }, s)));
    const nTitle = el('input', { type: 'text', placeholder: 'Observation note title' });
    const nBody = el('input', { type: 'text', placeholder: 'Observation details...' });

    return el(
      'div',
      { class: 'mr-tc-two-col' },
      el('div', { class: 'mr-tc-card' },
        el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
          el('h3', { class: 'mr-tc-card-title' }, `Findings (${st.findings.length})`),
          el('button', { type: 'button', class: 'mr-tc-btn primary sm', onclick: () => toggleDrawer('new-finding') }, isOpen('new-finding') ? 'Cancel' : '+ Log Finding'),
        ),
        isOpen('new-finding')
          ? el('div', { class: 'mr-tc-card-soft', style: 'margin-bottom:12px' },
              el('div', { class: 'mr-tc-form-grid' }, fTitle, fCat, fSev),
              el('button', {
                type: 'button',
                class: 'mr-tc-btn primary sm',
                style: 'margin-top:10px',
                onclick: async () => {
                  if (!fTitle.value.trim()) return notify?.('Finding title is required.');
                  await api.createFinding({
                    title: fTitle.value.trim(),
                    category: fCat.value,
                    severity: fSev.value,
                    executionId: st.selectedExec?.id,
                  });
                  fTitle.value = '';
                  st.openDrawers.delete('new-finding');
                  refreshModuleData('findings');
                },
              }, 'Save Finding'),
            )
          : null,
        st.findings.length
          ? el('table', { class: 'mr-tc-table' },
              el('thead', null, el('tr', null, el('th', null, 'Code'), el('th', null, 'Title'), el('th', null, 'Status'), el('th', null, 'Handoff'))),
              el('tbody', null,
                ...st.findings.map((f) =>
                  el('tr', null,
                    el('td', null, f.code),
                    el('td', null, f.title),
                    el('td', null, badge(f.status, toneForResult(f.status))),
                    el('td', null,
                      f.dev_task
                        ? badge('Dev Task Ready', 'pass')
                        : el('button', {
                            type: 'button',
                            class: 'mr-tc-btn sm',
                            onclick: async () => {
                              await api.updateFinding(f.id, { convertToDevTask: true, status: 'Confirmed' });
                              notify?.(`Converted ${f.code} to structured development task.`);
                              refreshModuleData('findings');
                            },
                          }, 'To Dev Task'),
                    ),
                  ),
                ),
              ),
            )
          : el('p', { class: 'mr-note' }, 'No findings logged yet.'),
      ),
      el('div', { class: 'mr-tc-card' },
        el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
          el('h3', { class: 'mr-tc-card-title' }, `Notes (${st.notes.length})`),
          el('button', { type: 'button', class: 'mr-tc-btn primary sm', onclick: () => toggleDrawer('new-note') }, isOpen('new-note') ? 'Cancel' : '+ Add Note'),
        ),
        isOpen('new-note')
          ? el('div', { class: 'mr-tc-card-soft', style: 'margin-bottom:12px' },
              el('div', { class: 'mr-tc-form-grid' }, nTitle, nBody),
              el('button', {
                type: 'button',
                class: 'mr-tc-btn primary sm',
                style: 'margin-top:10px',
                onclick: async () => {
                  if (!nTitle.value.trim()) return notify?.('Note title is required.');
                  await api.createNote({ title: nTitle.value.trim(), content: nBody.value.trim(), executionId: st.selectedExec?.id });
                  nTitle.value = '';
                  nBody.value = '';
                  st.openDrawers.delete('new-note');
                  refreshModuleData('findings');
                },
              }, 'Save Note'),
            )
          : null,
        st.notes.length
          ? el('div', { class: 'mr-tc-scroll' },
              ...st.notes.map((n) =>
                el('div', { style: 'padding:10px 0;border-bottom:1px solid var(--border,#e4e6eb);display:flex;justify-content:space-between;gap:8px;align-items:center' },
                  el('div', null, el('strong', null, n.title), el('div', { class: 'mr-note' }, n.content)),
                  !n.finding_id
                    ? el('button', {
                        type: 'button',
                        class: 'mr-tc-btn sm',
                        onclick: async () => {
                          await api.updateNote(n.id, { convertToFinding: true });
                          notify?.('Note converted into finding.');
                          refreshModuleData('findings');
                        },
                      }, '→ Finding')
                    : badge('Linked', 'pass'),
                ),
              ),
            )
          : el('p', { class: 'mr-note' }, 'No observation notes yet.'),
      ),
    );
  }

  function renderSecurity() {
    return el(
      'div',
      { class: 'mr-tc-card' },
      el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:14px' },
        el('div', null,
          el('h3', { class: 'mr-tc-card-title' }, 'Security Verification'),
          el('p', { class: 'mr-note', style: 'margin:4px 0 0' }, 'Controlled non-destructive checks for RBAC, isolation, cookies, and config.'),
        ),
        el('button', {
          type: 'button',
          class: 'mr-tc-btn primary',
          onclick: async () => {
            await api.runSecurityChecks();
            notify?.('Security verification checks completed.');
            refreshModuleData('security');
          },
        }, 'Run Security Checks'),
      ),
      st.securityChecks.length
        ? el('table', { class: 'mr-tc-table' },
            el('thead', null, el('tr', null, el('th', null, 'Check'), el('th', null, 'Endpoint'), el('th', null, 'Status'), el('th', null, 'Details'))),
            el('tbody', null,
              ...st.securityChecks.map((c) =>
                el('tr', null,
                  el('td', null, c.check_name),
                  el('td', null, c.endpoint),
                  el('td', null, badge(c.status, toneForResult(c.status))),
                  el('td', null, c.details),
                ),
              ),
            ),
          )
        : el('p', { class: 'mr-note' }, 'No security checks executed yet.'),
    );
  }

  function renderPerformance() {
    const ambIn = el('input', { type: 'number', min: 1, max: 25, value: 5 });
    const evIn = el('input', { type: 'number', min: 5, max: 250, value: 25 });
    const concIn = el('input', { type: 'number', min: 1, max: 5, value: 2 });

    const configForm = el(
      'div',
      { class: 'mr-tc-card' },
      el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
        el('h3', { class: 'mr-tc-card-title' }, 'Configure Bounded Load Test'),
        el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => toggleDrawer('new-perf') }, 'Close'),
      ),
      el('div', { class: 'mr-tc-form-grid' },
        el('label', { class: 'mr-tc-field' }, 'Virtual Ambulances (<=25)', ambIn),
        el('label', { class: 'mr-tc-field' }, 'Total Events (<=250)', evIn),
        el('label', { class: 'mr-tc-field' }, 'Concurrency (<=5)', concIn),
      ),
      el('button', {
        type: 'button',
        class: 'mr-tc-btn primary',
        style: 'margin-top:14px',
        onclick: async () => {
          const vAmb = Number(ambIn.value);
          const maxEv = Number(evIn.value);
          const highLoad = vAmb > 10 || maxEv > 60;
          if (highLoad && !window.confirm(`Confirm high-load simulation (${vAmb} virtual ambulances, ${maxEv} events)?`)) return;
          await api.runPerfTest({
            name: `Load Test (${vAmb} amb / ${maxEv} ev)`,
            virtualAmbulances: vAmb,
            maxEvents: maxEv,
            concurrentScenarios: Number(concIn.value),
            confirmedHighLoad: highLoad,
          });
          st.openDrawers.delete('new-perf');
          notify?.('Bounded performance test completed.');
          refreshModuleData('performance');
        },
      }, 'Run Load Test'),
    );

    return el(
      'div',
      { class: 'mr-tc-stack' },
      isOpen('new-perf') ? configForm : null,
      el('div', { class: 'mr-tc-card' },
        el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
          el('h3', { class: 'mr-tc-card-title' }, `Performance Runs (${st.perfRuns.length})`),
          el('button', { type: 'button', class: 'mr-tc-btn primary', onclick: () => toggleDrawer('new-perf') }, isOpen('new-perf') ? 'Cancel' : '+ New Load Test'),
        ),
        st.perfRuns.length
          ? el('table', { class: 'mr-tc-table' },
              el('thead', null, el('tr', null, el('th', null, 'Name'), el('th', null, 'Samples'), el('th', null, 'Avg / P50 / P95 / P99 (ms)'), el('th', null, 'Success %'))),
              el('tbody', null,
                ...st.perfRuns.map((r) => {
                  const s = r.summary ?? {};
                  return el('tr', null,
                    el('td', null, r.name, s.sampleWarning ? el('div', { class: 'mr-note' }, s.sampleWarning) : null),
                    el('td', null, String(r.samples_count)),
                    el('td', null, `${s.avgLatencyMs ?? '—'} / ${s.p50LatencyMs ?? '—'} / ${s.p95LatencyMs ?? '—'} / ${s.p99LatencyMs ?? '—'}`),
                    el('td', null, s.successRatePct !== undefined ? `${s.successRatePct}%` : '—'),
                  );
                }),
              ),
            )
          : el('p', { class: 'mr-note' }, 'No performance runs yet.'),
      ),
    );
  }

  function renderHistory() {
    const exportCsv = () => {
      const lines = ['ExecutionID,Scenario,Status,Result,RoutingMs,ReroutingMs,CreatedAt'];
      for (const e of st.executions) {
        lines.push(`${e.id},"${(e.scenario_name || '').replace(/"/g, '""')}",${e.status},${e.result},${e.metrics?.routingResponseMs ?? ''},${e.metrics?.reroutingResponseMs ?? ''},${e.created_at}`);
      }
      const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `mediroute-test-report-${Date.now()}.csv`;
      a.click();
    };

    return el(
      'div',
      { class: 'mr-tc-card' },
      el('div', { class: 'mr-tc-card-head', style: 'margin-bottom:12px' },
        el('h3', { class: 'mr-tc-card-title' }, 'Execution History & Reports'),
        el('div', { class: 'mr-tc-toolbar' },
          el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: exportCsv }, 'Export CSV'),
          el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => window.print() }, 'Print / PDF'),
        ),
      ),
      st.executions.length
        ? el('table', { class: 'mr-tc-table' },
            el('thead', null, el('tr', null, el('th', null, 'ID'), el('th', null, 'Scenario'), el('th', null, 'Env'), el('th', null, 'Result'), el('th', null, 'Findings'), el('th', null, 'Date'))),
            el('tbody', null,
              ...st.executions.map((e) =>
                el('tr', null,
                  el('td', null, e.id.slice(0, 8)),
                  el('td', null, e.scenario_name || '—'),
                  el('td', null, e.environment),
                  el('td', null, badge(e.result, toneForResult(e.result))),
                  el('td', null, String(e.findings_count ?? 0)),
                  el('td', null, new Date(e.created_at).toLocaleString()),
                ),
              ),
            ),
          )
        : el('p', { class: 'mr-note' }, 'No execution history yet.'),
    );
  }

  function renderMonitoring() {
    const m = st.monitoring;
    const h = st.healthReady;
    return el(
      'div',
      { class: 'mr-tc-stack' },
      el('div', { class: 'mr-tc-card-head' },
        badge('PRODUCTION MONITORING · READ ONLY', 'info'),
        el('button', { type: 'button', class: 'mr-tc-btn sm', onclick: () => refreshModuleData('monitoring') }, 'Refresh'),
      ),
      el('div', { class: 'mr-tc-grid' },
        el('div', { class: 'mr-tc-card' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'API / DB / Valhalla'), el('div', { class: 'mr-tc-kpi-val' }, h?.status?.toUpperCase?.() || 'UNKNOWN')),
        el('div', { class: 'mr-tc-card' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Active Trips'), el('div', { class: 'mr-tc-kpi-val' }, String(m?.activeTrips ?? 0))),
        el('div', { class: 'mr-tc-card' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'On-Duty Vehicles'), el('div', { class: 'mr-tc-kpi-val' }, String(m?.onDutyVehicles ?? 0))),
        el('div', { class: 'mr-tc-card' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Fresh GPS (<60s)'), el('div', { class: 'mr-tc-kpi-val' }, String(m?.freshGpsVehicles ?? 0))),
        el('div', { class: 'mr-tc-card' }, el('div', { class: 'mr-tc-kpi-lbl' }, 'Active Reports'), el('div', { class: 'mr-tc-kpi-val' }, String(m?.activeRoadReports ?? 0))),
      ),
    );
  }

  function render() {
    if (!st.root) return;
    const activeGroup = primaryGroupFor(st.activeModule);

    const header = el(
      'div',
      { class: 'mr-tc-header' },
      el('div', null,
        el('h2', { class: 'mr-tc-title' }, 'Test Center'),
        el('p', { class: 'mr-tc-subtitle' }, 'Isolated simulation, scenario QA, routing checks & security verification.'),
      ),
    );

    const primaryNav = el(
      'div',
      { class: 'mr-tc-nav-row' },
      el(
        'div',
        { class: 'mr-tc-primary-nav', role: 'tablist' },
        ...PRIMARY_TABS.map(([id, label]) =>
          el('button', {
            type: 'button',
            role: 'tab',
            class: `mr-tc-tab ${activeGroup === id ? 'is-active' : ''}`,
            onclick: () => {
              const target = id === 'quality' ? 'findings' : id;
              st.activeModule = target;
              refreshModuleData(target);
            },
          }, label),
        ),
      ),
    );

    const subtabsList = activeGroup === 'scenarios' ? SCENARIO_SUBTABS : activeGroup === 'quality' ? QUALITY_SUBTABS : null;
    const subtabs = subtabsList
      ? el(
          'div',
          { class: 'mr-tc-subtabs' },
          ...subtabsList.map(([id, label]) =>
            el('button', {
              type: 'button',
              class: `mr-tc-subtab ${st.activeModule === id ? 'is-active' : ''}`,
              onclick: () => {
                st.activeModule = id;
                refreshModuleData(id);
              },
            }, label),
          ),
        )
      : null;

    let body;
    if (st.error) {
      body = el('div', { class: 'mr-tc-card' }, badge('ERROR', 'fail'), ' ', st.error);
    } else if (st.activeModule === 'overview') body = renderOverview();
    else if (st.activeModule === 'simulation') body = renderSimulation();
    else if (st.activeModule === 'scenarios') body = renderScenarios();
    else if (st.activeModule === 'groups') body = renderGroups();
    else if (st.activeModule === 'executions') body = renderExecutions();
    else if (st.activeModule === 'routing') body = renderRoutingIntelligence();
    else if (st.activeModule === 'assertions') body = renderAssertions();
    else if (st.activeModule === 'findings') body = renderFindings();
    else if (st.activeModule === 'security') body = renderSecurity();
    else if (st.activeModule === 'performance') body = renderPerformance();
    else if (st.activeModule === 'history') body = renderHistory();
    else body = renderMonitoring();

    st.root.replaceChildren(...[header, primaryNav, subtabs, body].filter(Boolean));
  }

  return {
    mount(container) {
      st.root = container;
      if (!st.mounted) {
        st.mounted = true;
        refreshModuleData(st.activeModule);
      } else {
        render();
      }
    },
  };
}
