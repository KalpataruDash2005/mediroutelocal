// Flat Leaflet map for the driver: route, live traffic, vehicle and hospital. While following a trip it
// turns so the direction of travel points up, by rotating the map element (Leaflet has no rotation).
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { h } from './dom.js';

const TILE_URL =
  import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const SAT_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const HOME = [22.3072, 73.1812]; // Vadodara: where the service operates for now

const FOLLOW_ZOOM = 16;
const PALETTES = {
  light: {
    traffic: { free: '#16a34a', slow: '#d97706', heavy: '#dc2626' },
    ahead: { color: '#0f8b8d', weight: 7, opacity: 0.96 },
    behind: { color: '#8a9aa8', weight: 6, opacity: 0.82 },
    casing: { color: '#ffffff', weight: 11, opacity: 0.95 },
    offered: { color: '#d97706', weight: 6, dashArray: '10 8', opacity: 0.95 },
    blockFill: '#dc2626',
    incidentFill: '#d97706',
    markerStroke: '#ffffff'
  },
  dark: {
    traffic: { free: '#22c55e', slow: '#f59e0b', heavy: '#ef4444' },
    ahead: { color: '#14b8a6', weight: 7, opacity: 0.98 },
    behind: { color: '#475569', weight: 6, opacity: 0.85 },
    casing: { color: '#0f172a', weight: 12, opacity: 0.9 },
    offered: { color: '#f59e0b', weight: 6, dashArray: '10 8', opacity: 0.95 },
    blockFill: '#ef4444',
    incidentFill: '#f59e0b',
    markerStroke: '#0f172a'
  }
};

const icon = (element, size) =>
  L.divIcon({ html: element, className: 'drv-marker', iconSize: [size, size] });

export function createNavMap(container, { getKey = () => '', getToken = () => '', onSelectAmbulance = null } = {}) {
  // The attribution is in the page: inside a turned map it would leave the screen.
  const map = L.map(container, { zoomControl: false, attributionControl: false }).setView(HOME, 13);
  const osmLayer = L.tileLayer(TILE_URL, { maxZoom: 19 }).addTo(map);
  const satLayer = L.tileLayer(SAT_URL, { maxZoom: 19 });
  const BLANK_TILE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const LiveFlowLayer = L.TileLayer.extend({
    createTile(coords, done) {
      const tile = document.createElement('img');
      tile.alt = '';
      const token = getToken();
      const key = getKey();
      if (!token && !key) {
        tile.src = BLANK_TILE;
        queueMicrotask(() => done(null, tile));
        return tile;
      }
      const headers = token ? { Authorization: `Bearer ${token}` } : { 'X-API-Key': key };
      fetch(`/v1/nav/traffic/tiles/${coords.z}/${coords.x}/${coords.y}.png`, {
        headers
      })
        .then((res) => (res.status === 200 ? res.blob() : null))
        .then((blob) => {
          if (!blob) {
            tile.src = BLANK_TILE;
            return done(null, tile);
          }
          const url = URL.createObjectURL(blob);
          tile.onload = () => {
            URL.revokeObjectURL(url);
            done(null, tile);
          };
          tile.onerror = () => {
            URL.revokeObjectURL(url);
            tile.src = BLANK_TILE;
            done(null, tile);
          };
          tile.src = url;
        })
        .catch(() => {
          tile.src = BLANK_TILE;
          done(null, tile);
        });
      return tile;
    }
  });
  const liveFlow = new LiveFlowLayer('', { maxZoom: 19, opacity: 0.85 }).addTo(map);
  const screen = container.parentElement;

  let currentTheme = 'light';
  const palette = () => PALETTES[currentTheme] ?? PALETTES.light;

  const casing = L.polyline([], palette().casing).addTo(map);
  const behind = L.polyline([], palette().behind).addTo(map);
  const ahead = L.polyline([], palette().ahead).addTo(map);

  const traffic = L.layerGroup().addTo(map);
  const offered = L.polyline([], palette().offered).addTo(map);
  const blocks = L.layerGroup().addTo(map);
  const incidents = L.layerGroup().addTo(map);
  const signalsLayer = L.layerGroup().addTo(map);
  const fleetRoutes = L.layerGroup().addTo(map);
  const fleet = L.layerGroup().addTo(map);
  const arrow = h('span', { class: 'drv-arrow' });
  const spread = L.circle(HOME, { radius: 0, weight: 1, color: '#0f8b8d', fillOpacity: 0.12 });
  const unit = L.marker(HOME, {
    icon: icon(arrow, 34),
    zIndexOffset: 500,
    keyboard: false
  });
  const hospital = L.marker(HOME, { icon: icon(h('span', { class: 'drv-hospital' }, '+'), 34) });
  // Leaflet renders tooltip strings as HTML, so the name goes in as an element with text only.
  const hospitalName = h('span', null);
  hospital.bindTooltip(hospitalName, { permanent: true, direction: 'right', offset: [16, 0] });

  /** Padding that keeps the route out from under the instruction and status cards. */
  function clearOfCards() {
    const { clientWidth, clientHeight } = screen;
    const panelEl = document.querySelector('.mr-panel.is-open');
    const railEl = document.querySelector('.mr-rail');
    const mobile = clientWidth < 768;
    if (mobile) {
      const panelRect = panelEl?.getBoundingClientRect();
      return {
        paddingTopLeft: [20, 76],
        paddingBottomRight: [20, panelRect ? Math.min(clientHeight * 0.55, clientHeight - panelRect.top + 16) : 96]
      };
    }
    const leftPad = panelEl ? panelEl.getBoundingClientRect().right + 24 : (railEl?.getBoundingClientRect().right ?? 64) + 24;
    return {
      paddingTopLeft: [leftPad, 76],
      paddingBottomRight: [80, 96]
    };
  }

  let bearing = null; // degrees the map is turned by; null: north up

  /** Keep map North-up so touch pan/pinch always follows the user's finger; rotate only the vehicle arrow. */
  function face(heading) {
    if (container.classList.contains('turned')) {
      Object.assign(container.style, { inset: '', width: '', height: '', left: '', top: '', transform: '' });
      container.classList.remove('turned');
      map.invalidateSize({ animate: false });
    }
    bearing = null;
    const arrowTurn = heading !== null && Number.isFinite(heading) ? heading : 0;
    arrow.style.transform = `rotate(${arrowTurn}deg)`;
    container.style.setProperty('--turn', `${arrowTurn}deg`);
  }

  /** Centres the vehicle cleanly in the visible map area (centered on mobile navigation). */
  function centreOn({ latitude, longitude }, zoom) {
    const { clientWidth } = screen;
    const panelEl = document.querySelector('.mr-panel.is-open');
    if (clientWidth < 768 && !panelEl) {
      map.setView([latitude, longitude], zoom, { animate: false });
      return;
    }
    const { paddingTopLeft: from, paddingBottomRight: to } = clearOfCards();
    const x = (from[0] - to[0]) / 2;
    const y = (from[1] - to[1]) / 2;
    const offset = L.point(x, y);
    const centre = map.unproject(map.project([latitude, longitude], zoom).subtract(offset), zoom);
    map.setView(centre, zoom, { animate: false });
  }

  let follow = true;
  let framed = '';
  let position = null;
  let lastDriving = false;
  let lastHasPath = false;
  let lastRoads = null;
  let lastReports = null;
  let lastIncidents = null;
  let lastSignalsKey = '';
  let lastFleetKey = '';
  let lastFleetRoutesKey = '';

  map.on('dragstart zoomstart', () => {
    follow = false;
  });
  map.on('zoomend', () => {
    const showSig = map.getZoom() >= 14;
    if (showSig && !map.hasLayer(signalsLayer)) signalsLayer.addTo(map);
    else if (!showSig && map.hasLayer(signalsLayer)) map.removeLayer(signalsLayer);
  });

  const resize = () => {
    if (bearing !== null) face(bearing);
    else map.invalidateSize({ animate: false });
    if (follow && position) centreOn(position, Math.max(map.getZoom(), FOLLOW_ZOOM));
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(screen);
  else window.addEventListener('resize', resize);

  map.on('dragstart', () => (follow = false));
  // Dragging and pinching only work on an upright map, so touching it goes back to north up.
  for (const type of ['pointerdown', 'wheel']) {
    container.addEventListener(
      type,
      () => {
        if (bearing === null) return;
        follow = false;
        face(null);
      },
      { capture: true, passive: true }
    );
  }

  const place = (marker, at) => {
    if (!at) return marker.remove();
    marker.setLatLng([at.latitude, at.longitude]).addTo(map);
  };

  return {
    /** scene: { key, path, position, accuracy, driving, hospital, offer, reports, roads } */
    show(scene) {
      const { path, key, driving } = scene;
      position = scene.position;
      lastDriving = Boolean(driving);
      lastHasPath = Boolean(path);
      place(unit, position);
      place(spread, scene.accuracy ? position : null);
      if (scene.accuracy) spread.setRadius(scene.accuracy);
      place(hospital, scene.hospital);
      hospitalName.textContent = scene.hospital?.name ?? '';
      if (position) arrow.style.transform = `rotate(${position.heading ?? 0}deg)`;

      const line = path?.geometry ?? [];
      const passed = position && path ? [...line.slice(0, position.next), position] : [];
      const rest = position && path ? [position, ...line.slice(position.next)] : line;
      const latLng = (p) => (Array.isArray(p) ? p : [p.latitude, p.longitude]);
      casing.setLatLngs(line);
      behind.setLatLngs(passed.map(latLng));
      ahead.setLatLngs(rest.map(latLng));
      offered.setLatLngs(scene.offer ?? []);

      const p = palette();
      if (scene.roads !== lastRoads) {
        lastRoads = scene.roads;
        traffic.clearLayers();
        for (const road of scene.roads) {
          L.polyline(road.path, { color: p.traffic[road.level] ?? p.traffic.free, weight: 5 }).addTo(traffic);
        }
      }

      if (scene.reports !== lastReports) {
        lastReports = scene.reports;
        blocks.clearLayers();
        for (const report of scene.reports) {
          const label = report.description
            ? `${report.type.replace('_', ' ')}: ${report.description}`
            : report.type.replace('_', ' ');
          L.circleMarker(latLng(report), { radius: 6, color: p.markerStroke, weight: 1.5, fillOpacity: 0.92 })
            .setStyle({ fillColor: p.blockFill })
            .bindTooltip(h('span', null, label))
            .addTo(blocks);
        }
      }

      if (scene.incidents !== lastIncidents) {
        lastIncidents = scene.incidents;
        incidents.clearLayers();
        for (const item of scene.incidents ?? []) {
          const label = item.from ? `${item.description} (${item.from})` : item.description;
          L.circleMarker(latLng(item), { radius: 5, color: p.markerStroke, weight: 1.5, fillOpacity: 0.82 })
            .setStyle({ fillColor: p.incidentFill })
            .bindTooltip(h('span', null, label))
            .addTo(incidents);
        }
      }

      const sigList = scene.signals ?? [];
      const sigKey = sigList.map((s) => s.id).join(',');
      if (sigKey !== lastSignalsKey) {
        lastSignalsKey = sigKey;
        signalsLayer.clearLayers();
        for (const sig of sigList) {
          if (sig.latitude == null || sig.longitude == null) continue;
          const el = h(
            'span',
            { class: 'mr-signal-pin', title: sig.name },
            h('i', { class: 'sig-r' }),
            h('i', { class: 'sig-y' }),
            h('i', { class: 'sig-g' })
          );
          const m = L.marker([sig.latitude, sig.longitude], {
            icon: L.divIcon({ html: el, className: 'mr-signal-wrap', iconSize: [18, 18], iconAnchor: [9, 9] }),
            zIndexOffset: 250
          });
          m.bindTooltip(h('span', null, `${sig.name} · ${sig.statusLabel}`));
          m.addTo(signalsLayer);
        }
      }
      if (map.getZoom() < 14 && map.hasLayer(signalsLayer)) map.removeLayer(signalsLayer);

      const ambulances = scene.ambulances ?? [];
      const selectedId = scene.selectedAmbulanceId ?? '';
      const ROUTE_COLORS = ['#14b8a6', '#3b82f6', '#f59e0b', '#ec4899', '#8b5cf6', '#10b981'];

      const fleetRoutesKey = ambulances
        .map((a) => `${a.id}:${a.route?.geometry?.length ?? 0}:${a.id === selectedId ? 1 : 0}`)
        .join('|');
      if (fleetRoutesKey !== lastFleetRoutesKey) {
        lastFleetRoutesKey = fleetRoutesKey;
        fleetRoutes.clearLayers();
        ambulances.forEach((amb, idx) => {
          const geom = amb.route?.geometry;
          if (!Array.isArray(geom) || geom.length < 2) return;
          const selected = amb.id === selectedId;
          const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
          if (selected) {
            L.polyline(geom, { color: p.markerStroke, weight: 10, opacity: 0.85 }).addTo(fleetRoutes);
          }
          L.polyline(geom, {
            color,
            weight: selected ? 6 : 4,
            opacity: selected ? 0.98 : 0.72,
            dashArray: selected ? undefined : '8 6'
          })
            .bindTooltip(h('span', null, `${amb.displayName} route · ${amb.etaLabel}`))
            .addTo(fleetRoutes);
          if (amb.destination) {
            L.circleMarker([amb.destination.latitude, amb.destination.longitude], {
              radius: selected ? 7 : 5,
              color: p.markerStroke,
              weight: 2,
              fillColor: color,
              fillOpacity: 1
            })
              .bindTooltip(h('span', null, `${amb.displayName} destination`))
              .addTo(fleetRoutes);
          }
        });
      }

      const fleetKey = ambulances
        .map(
          (a) =>
            `${a.id}:${a.status}:${a.gpsFreshness}:${a.lat}:${a.lng}:${a.hasDeviation ? 1 : 0}:${a.hasIncident ? 1 : 0}:${a.id === selectedId ? 1 : 0}`
        )
        .join('|');
      if (fleetKey !== lastFleetKey) {
        lastFleetKey = fleetKey;
        fleet.clearLayers();
        ambulances.forEach((amb, idx) => {
          if (amb.lat == null || amb.lng == null) return;
          const selected = amb.id === selectedId;
          const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
          const statusClass =
            amb.status === 'active'
              ? 'is-active'
              : amb.status === 'offline' || amb.gpsFreshness === 'unavailable'
                ? 'is-offline'
                : 'is-ended';
          const badge = amb.initials
            ? h(
                'button',
                {
                  type: 'button',
                  class: `mr-pin-amb ${statusClass} ${selected ? 'is-selected' : ''}`,
                  'aria-label': amb.displayName
                },
                h(
                  'span',
                  { class: 'mr-pin-amb-icon', style: amb.status === 'active' ? `background:${color}` : '' },
                  h(
                    'svg',
                    { viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
                    h('path', { d: 'M10 10H6' }),
                    h('path', { d: 'M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2' }),
                    h('path', { d: 'M19 18h2a1 1 0 0 0 1-1v-3.28a1 1 0 0 0-.684-.948l-1.923-.641a1 1 0 0 1-.578-.502l-1.539-3.076A1 1 0 0 0 16.382 8H14' }),
                    h('path', { d: 'M8 8v4' }),
                    h('circle', { cx: '17', cy: '18', r: '2' }),
                    h('circle', { cx: '7', cy: '18', r: '2' })
                  )
                ),
                h('span', { class: 'mr-pin-amb-id' }, amb.shortId || amb.initials)
              )
            : h(
                'button',
                {
                  type: 'button',
                  class: `mr-fleet-marker ${statusClass} ${selected ? 'is-selected' : ''} ${amb.hasDeviation ? 'is-deviation' : ''} ${amb.hasIncident ? 'is-incident' : ''}`,
                  'aria-label': amb.displayName
                },
                h('span', { class: 'mr-fleet-dot', style: amb.status === 'active' ? `background:${color}` : '' }),
                h('span', { class: 'mr-fleet-tag' }, amb.displayName)
              );
          const marker = L.marker([amb.lat, amb.lng], {
            icon: L.divIcon({
              html: badge,
              className: 'mr-fleet-wrap',
              iconSize: amb.initials ? [96, 48] : [114, 30],
              iconAnchor: amb.initials ? [48, 22] : [57, 15]
            }),
            zIndexOffset: selected ? 600 : amb.status === 'active' ? 400 : 200
          });
          marker.bindTooltip(
            h('span', null, `${amb.displayName} · ${amb.status} · GPS: ${amb.gpsFreshness} · ${amb.etaLabel}`)
          );
          if (onSelectAmbulance) {
            marker.on('click', () => onSelectAmbulance(amb.id));
          }
          marker.addTo(fleet);
        });
      }

      // A new route shows the whole trip once; driving then follows the vehicle.
      if (key !== framed && position) {
        framed = key;
        follow = true;
        face(null);
        if (line.length) {
          // No animation: it does not finish while the page is in the background.
          map.fitBounds(line, { ...clearOfCards(), animate: false });
        } else {
          map.setView(latLng(position), FOLLOW_ZOOM - 1, { animate: false });
        }
      } else if (driving && follow && position) {
        face(path ? (position.heading ?? 0) : null);
        centreOn(position, Math.max(map.getZoom(), FOLLOW_ZOOM));
      }
    },
    bounds() {
      const b = map.getBounds();
      return { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() };
    },
    zoomIn: () => map.zoomIn(),
    zoomOut: () => map.zoomOut(),
    refreshTrafficTiles: () => liveFlow.redraw(),
    setTheme(nextTheme) {
      const normalized = nextTheme === 'dark' ? 'dark' : 'light';
      if (normalized === currentTheme) return;
      currentTheme = normalized;
      const p = palette();
      casing.setStyle(p.casing);
      behind.setStyle(p.behind);
      ahead.setStyle(p.ahead);
      offered.setStyle(p.offered);
      // Force re-coloring of traffic, blocks, and incidents on next show()
      lastRoads = null;
      lastReports = null;
      lastIncidents = null;
    },
    focusPoint(lat, lng, zoom = 15) {
      follow = false;
      face(null);
      map.setView([lat, lng], Math.max(map.getZoom(), zoom), { animate: true });
    },
    fitPoints(points) {
      if (!points?.length) return;
      follow = false;
      face(null);
      map.fitBounds(points, { ...clearOfCards(), animate: true, maxZoom: 15 });
    },
    recentre() {
      follow = true;
      if (lastDriving && lastHasPath && position) face(position.heading ?? 0);
      if (position) centreOn(position, Math.max(map.getZoom(), FOLLOW_ZOOM));
      else {
        face(null);
        map.setView(HOME, 13, { animate: true });
      }
    },
    setBaseLayer(kind) {
      const isSat = kind === 'satellite';
      if (isSat) {
        if (map.hasLayer(osmLayer)) map.removeLayer(osmLayer);
        if (!map.hasLayer(satLayer)) satLayer.addTo(map);
      } else {
        if (map.hasLayer(satLayer)) map.removeLayer(satLayer);
        if (!map.hasLayer(osmLayer)) osmLayer.addTo(map);
      }
      container.classList.toggle('is-satellite', isSat);
    },
    setTrafficVisible(visible) {
      if (visible) {
        if (!map.hasLayer(liveFlow)) liveFlow.addTo(map);
      } else if (map.hasLayer(liveFlow)) {
        map.removeLayer(liveFlow);
      }
    },
    resize() {
      map.invalidateSize({ animate: false });
    }
  };
}
