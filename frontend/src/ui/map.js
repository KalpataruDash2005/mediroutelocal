import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { h } from '../lib/dom.js';

const TILE_URL =
  import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Vadodara: where the service operates for now. */
export const HOME = [22.3072, 73.1812];

export const addTiles = (map) =>
  L.tileLayer(TILE_URL, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(map);

/** Leaflet renders tooltip strings as HTML, so labels are passed as elements with text only. */
const tooltip = (text) => h('span', null, text);

function dot(marker) {
  return L.circleMarker([marker.latitude, marker.longitude], {
    radius: 9,
    color: '#0e1116',
    weight: 2,
    fillColor: marker.color ?? '#00e5a3',
    fillOpacity: 1
  }).bindTooltip(tooltip(marker.label), { permanent: true });
}

/**
 * Small map over a container that is already in the document.
 * update(markers, line) draws labelled points and an optional simulated straight line.
 */
export function createMap(container, { onPick } = {}) {
  const map = L.map(container).setView(HOME, 12);
  addTiles(map);
  const layer = L.layerGroup().addTo(map);
  let fitted = '';
  map.on('click', (event) => {
    const { lat, lng } = event.latlng.wrap();
    onPick?.({ latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) });
  });

  return {
    update(markers, line) {
      layer.clearLayers();
      markers.forEach((marker) => dot(marker).addTo(layer));
      if (line) {
        const points = line.map((point) => [point.latitude, point.longitude]);
        L.polyline(points, { dashArray: '8 8', weight: 3, color: '#0e1116' })
          .bindTooltip(tooltip('Simulated straight line, not a road route'))
          .addTo(layer);
      }
      // Re-fit only when the markers change, so polling keeps the user's zoom.
      const signature = markers.map((m) => `${m.latitude},${m.longitude}`).join('|');
      if (markers.length && signature !== fitted) {
        const bounds = markers.map((m) => [m.latitude, m.longitude]);
        map.fitBounds(bounds, { padding: [30, 30], maxZoom: 13 });
        fitted = signature;
      }
    },
    resize: () => map.invalidateSize(),
    remove: () => map.remove()
  };
}
