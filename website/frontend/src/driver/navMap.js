// Flat Leaflet map for the driver: road route, ambulance, pickup and hospital.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { h } from '../lib/dom.js';
import { HOME, addTiles } from '../ui/map.js';

const FOLLOW_ZOOM = 16;
const AHEAD = { color: '#0f8b8d', weight: 7, opacity: 0.95 };
const BEHIND = { color: '#8a9aa8', weight: 6, opacity: 0.8 };

const icon = (element, size) =>
  L.divIcon({ html: element, className: 'drv-marker', iconSize: [size, size] });

export function createNavMap(container) {
  const map = L.map(container, { zoomControl: false }).setView(HOME, 13);
  addTiles(map);

  const casing = L.polyline([], { color: '#fff', weight: 11 }).addTo(map);
  const behind = L.polyline([], BEHIND).addTo(map);
  const ahead = L.polyline([], AHEAD).addTo(map);

  const arrow = h('span', { class: 'drv-arrow' });
  const spread = L.circle(HOME, { radius: 0, weight: 1, color: '#0f8b8d', fillOpacity: 0.12 });
  const unit = L.marker(HOME, {
    icon: icon(arrow, 34),
    zIndexOffset: 500,
    keyboard: false
  });
  const pickup = L.circleMarker(HOME, {
    radius: 8,
    color: '#fff',
    weight: 3,
    fillColor: '#d93a45',
    fillOpacity: 1
  });
  const hospital = L.marker(HOME, { icon: icon(h('span', { class: 'drv-hospital' }, '+'), 34) });
  const hospitalName = h('span', null);
  const pickupName = h('span', null);
  hospital.bindTooltip(hospitalName, { permanent: true, direction: 'right', offset: [16, 0] });
  pickup.bindTooltip(pickupName, { direction: 'top' });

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
    /** scene: { key, path, position, accuracy, driving, straight, pickup, hospital } */
    show(scene) {
      const { path, key, driving } = scene;
      position = scene.position;
      place(unit, position);
      place(spread, scene.accuracy ? position : null);
      if (scene.accuracy) spread.setRadius(scene.accuracy);
      place(pickup, scene.pickup);
      place(hospital, scene.hospital);
      pickupName.textContent = scene.pickup?.label ?? '';
      hospitalName.textContent = scene.hospital?.label ?? '';
      if (position) arrow.style.transform = `rotate(${position.heading ?? 0}deg)`;

      const line = path?.geometry ?? [];
      const passed = position && path ? [...line.slice(0, position.next), position] : [];
      const rest = position && path ? [position, ...line.slice(position.next)] : line;
      const latLng = (p) => (Array.isArray(p) ? p : [p.latitude, p.longitude]);
      casing.setLatLngs(line);
      behind.setLatLngs(passed.map(latLng));
      ahead.setLatLngs(rest.map(latLng));
      ahead.setStyle({ dashArray: scene.straight ? '10 10' : null });

      // A new mission or route shows the whole trip once; driving then follows the ambulance.
      const frame = `${key}:${line.length}`;
      if (frame !== framed && position) {
        framed = frame;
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
    zoomIn: () => map.zoomIn(),
    zoomOut: () => map.zoomOut(),
    recentre() {
      follow = true;
      if (position) centreOn(position, FOLLOW_ZOOM);
    }
  };
}
