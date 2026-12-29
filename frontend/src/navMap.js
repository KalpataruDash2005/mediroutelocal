// Flat Leaflet map for the driver: route, live traffic, vehicle and hospital. While following a trip it
// turns so the direction of travel points up, by rotating the map element (Leaflet has no rotation).
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { h } from './dom.js';

const TILE_URL =
  import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const HOME = [22.3072, 73.1812]; // Vadodara: where the service operates for now

const FOLLOW_ZOOM = 16;
const TRAFFIC = { free: '#2e9e5b', slow: '#f08c00', heavy: '#d93a45' };
const AHEAD = { color: '#0f8b8d', weight: 7, opacity: 0.95 };
const BEHIND = { color: '#8a9aa8', weight: 6, opacity: 0.8 };

const icon = (element, size) =>
  L.divIcon({ html: element, className: 'drv-marker', iconSize: [size, size] });

export function createNavMap(container) {
  // The attribution is in the page: inside a turned map it would leave the screen.
  const map = L.map(container, { zoomControl: false, attributionControl: false }).setView(HOME, 13);
  L.tileLayer(TILE_URL, { maxZoom: 19 }).addTo(map);
  const screen = container.parentElement;

  const casing = L.polyline([], { color: '#fff', weight: 11 }).addTo(map);
  const behind = L.polyline([], BEHIND).addTo(map);
  const ahead = L.polyline([], AHEAD).addTo(map);

  const traffic = L.layerGroup().addTo(map);
  const offered = L.polyline([], { color: '#0b2a44', weight: 5, dashArray: '8 10' }).addTo(map);
  const blocks = L.layerGroup().addTo(map);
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
    const card = document.querySelector('.drv-turn:not(.hidden)').getBoundingClientRect();
    const status = document.querySelector('.drv-live').getBoundingClientRect();
    // A narrow card sits beside the route; a full-width one sits above it.
    return card.width < clientWidth / 2
      ? { paddingTopLeft: [card.right + 30, 90], paddingBottomRight: [110, 170] }
      : {
          paddingTopLeft: [30, card.bottom + 20],
          paddingBottomRight: [70, clientHeight - status.top + 20]
        };
  }

  let bearing = null; // degrees the map is turned by; null: north up
  let turn = 0; // the same, unwrapped so that 359 to 0 does not spin the map round

  let shaped = ''; // the screen size the turned map was made for

  /** Turns the map so `heading` points up, or back to north with `null`. */
  function face(heading) {
    const turned = heading !== null;
    // A turned map must cover the screen's corners: a square as wide as the diagonal.
    const side = turned ? Math.ceil(Math.hypot(screen.clientWidth, screen.clientHeight)) : 0;
    // Checked every time: the screen changes size when the phone is turned on its side.
    const shape = turned ? `${side}:${screen.clientWidth}` : '';
    if (shape !== shaped) {
      shaped = shape;
      Object.assign(container.style, {
        inset: turned ? 'auto' : '',
        width: turned ? `${side}px` : '',
        height: turned ? `${side}px` : '',
        left: turned ? `${(screen.clientWidth - side) / 2}px` : '',
        top: turned ? `${(screen.clientHeight - side) / 2}px` : ''
      });
      container.classList.toggle('turned', turned);
      map.invalidateSize({ animate: false });
    }
    bearing = heading;
    turn = turned ? turn + ((((heading - turn) % 360) + 540) % 360) - 180 : 0;
    container.style.transform = turned ? `rotate(${-turn}deg)` : '';
    container.style.setProperty('--turn', `${turn}deg`);
  }

  /** Centres the vehicle in the part of the screen the cards leave open. */
  function centreOn({ latitude, longitude }, zoom) {
    const { paddingTopLeft: from, paddingBottomRight: to } = clearOfCards();
    const x = (from[0] - to[0]) / 2;
    const y = (from[1] - to[1]) / 2;
    const angle = ((bearing ?? 0) * Math.PI) / 180;
    // The offset is measured on the screen; the map may be turned under it.
    const offset = L.point(
      x * Math.cos(angle) - y * Math.sin(angle),
      x * Math.sin(angle) + y * Math.cos(angle)
    );
    const centre = map.unproject(map.project([latitude, longitude], zoom).subtract(offset), zoom);
    map.setView(centre, zoom, { animate: false });
  }

  let follow = true;
  let framed = '';
  let position = null;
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

      traffic.clearLayers();
      for (const road of scene.roads) {
        L.polyline(road.path, { color: TRAFFIC[road.level], weight: 5 }).addTo(traffic);
      }

      blocks.clearLayers();
      for (const report of scene.reports) {
        L.circleMarker(latLng(report), { radius: 9, color: '#fff', weight: 3, fillOpacity: 1 })
          .setStyle({ fillColor: '#d93a45' })
          .bindTooltip(h('span', null, report.type.replace('_', ' ')))
          .addTo(blocks);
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
    recentre() {
      follow = true;
      if (position) centreOn(position, FOLLOW_ZOOM);
    }
  };
}
