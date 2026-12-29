// Flat Leaflet map for the driver: road route, ambulance, pickup and hospital.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { h } from './dom.js';

const TILE_URL =
  import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const HOME = [22.3072, 73.1812]; // Vadodara: where the service operates for now

const FOLLOW_ZOOM = 16;
const AHEAD = { color: '#0f8b8d', weight: 7, opacity: 0.95 };
const BEHIND = { color: '#8a9aa8', weight: 6, opacity: 0.8 };

const icon = (element, size) =>
  L.divIcon({ html: element, className: 'drv-marker', iconSize: [size, size] });

export function createNavMap(container) {
  const map = L.map(container, { zoomControl: false }).setView(HOME, 13);
  L.tileLayer(TILE_URL, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(map);

  const casing = L.polyline([], { color: '#fff', weight: 11 }).addTo(map);
  const behind = L.polyline([], BEHIND).addTo(map);
  const ahead = L.polyline([], AHEAD).addTo(map);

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
    const { clientWidth, clientHeight } = container;
    const card = document.querySelector('.drv-turn').getBoundingClientRect();
    const status = document.querySelector('.drv-live').getBoundingClientRect();
    // A narrow card sits beside the route; a full-width one sits above it.
    return card.width < clientWidth / 2
      ? { paddingTopLeft: [card.right + 30, 90], paddingBottomRight: [110, 170] }
      : {
          paddingTopLeft: [30, card.bottom + 20],
          paddingBottomRight: [70, clientHeight - status.top + 20]
        };
  }

  /** Centres the ambulance in the part of the map the cards leave open. */
  function centreOn({ latitude, longitude }, zoom) {
    const { paddingTopLeft: from, paddingBottomRight: to } = clearOfCards();
    const offset = L.point((from[0] - to[0]) / 2, (from[1] - to[1]) / 2);
    const centre = map.unproject(map.project([latitude, longitude], zoom).subtract(offset), zoom);
    map.setView(centre, zoom, { animate: false });
  }

  let follow = true;
  let framed = '';
  let position = null;
  map.on('dragstart', () => (follow = false));

  const place = (marker, at) => {
    if (!at) return marker.remove();
    marker.setLatLng([at.latitude, at.longitude]).addTo(map);
  };

  return {
    /** scene: { key, path, position, accuracy, driving, hospital, offer, reports } */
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
        if (line.length) {
          // No animation: it does not finish while the page is in the background.
          map.fitBounds(line, { ...clearOfCards(), animate: false });
        } else {
          map.setView(latLng(position), FOLLOW_ZOOM - 1, { animate: false });
        }
      } else if (driving && follow && position) {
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
