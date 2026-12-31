import L from 'leaflet';

export function createSimulationMap(container, { onMapClick } = {}) {
  const map = L.map(container, { zoomControl: true }).setView([22.3072, 73.1812], 13);
  const tileUrl = import.meta.env.VITE_MAP_TILE_URL || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  L.tileLayer(tileUrl, { attribution: '&copy; OpenStreetMap', maxZoom: 19 }).addTo(map);

  const layers = {
    initialRoute: null,
    currentRoute: null,
    alternatives: [],
    hurdles: [],
    ambulance: null,
    origin: null,
    destination: null,
  };

  if (onMapClick) {
    map.on('click', (e) => onMapClick({ latitude: e.latlng.lat, longitude: e.latlng.lng }));
  }

  function clearLayers() {
    for (const key of ['initialRoute', 'currentRoute', 'ambulance', 'origin', 'destination']) {
      if (layers[key]) {
        map.removeLayer(layers[key]);
        layers[key] = null;
      }
    }
    for (const arrKey of ['alternatives', 'hurdles']) {
      for (const l of layers[arrKey]) map.removeLayer(l);
      layers[arrKey] = [];
    }
  }

  function renderSimulation(sim) {
    clearLayers();
    if (!sim) return;

    const bounds = [];
    if (sim.initial_route?.geometry?.length >= 2) {
      layers.initialRoute = L.polyline(sim.initial_route.geometry, {
        color: '#64748b',
        weight: 4,
        dashArray: '6 6',
        opacity: 0.75,
      }).addTo(map);
      bounds.push(...sim.initial_route.geometry);
    }

    if (sim.current_route?.geometry?.length >= 2) {
      layers.currentRoute = L.polyline(sim.current_route.geometry, {
        color: '#2563eb',
        weight: 5,
        opacity: 0.9,
      }).addTo(map);
      bounds.push(...sim.current_route.geometry);
    }

    for (const alt of sim.alternative_routes ?? []) {
      if (alt?.geometry?.length >= 2) {
        layers.alternatives.push(
          L.polyline(alt.geometry, { color: '#94a3b8', weight: 3, dashArray: '3 5', opacity: 0.5 }).addTo(map),
        );
      }
    }

    if (sim.origin?.latitude && sim.origin?.longitude) {
      layers.origin = L.circleMarker([sim.origin.latitude, sim.origin.longitude], {
        radius: 6,
        color: '#16a34a',
        fillColor: '#22c55e',
        fillOpacity: 0.9,
      })
        .bindPopup('Origin')
        .addTo(map);
      bounds.push([sim.origin.latitude, sim.origin.longitude]);
    }

    if (sim.destination?.latitude && sim.destination?.longitude) {
      layers.destination = L.circleMarker([sim.destination.latitude, sim.destination.longitude], {
        radius: 7,
        color: '#dc2626',
        fillColor: '#ef4444',
        fillOpacity: 0.9,
      })
        .bindPopup('Destination')
        .addTo(map);
      bounds.push([sim.destination.latitude, sim.destination.longitude]);
    }

    for (const h of sim.active_hurdles ?? []) {
      if (Number.isFinite(h.latitude) && Number.isFinite(h.longitude)) {
        const marker = L.circleMarker([h.latitude, h.longitude], {
          radius: 9,
          color: '#b91c1c',
          fillColor: h.active ? '#f97316' : '#94a3b8',
          fillOpacity: 0.85,
        })
          .bindPopup(`SIMULATED HURDLE: ${h.type} (${h.severity})`)
          .addTo(map);
        layers.hurdles.push(marker);
      }
    }

    if (sim.current_position?.latitude && sim.current_position?.longitude) {
      layers.ambulance = L.circleMarker([sim.current_position.latitude, sim.current_position.longitude], {
        radius: 8,
        color: '#0f172a',
        weight: 3,
        fillColor: sim.off_route ? '#ef4444' : '#00e5a3',
        fillOpacity: 1,
      })
        .bindPopup(`Virtual Ambulance (${sim.gps_signal_status})`)
        .addTo(map);
    }

    if (bounds.length >= 2) {
      map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
    }
  }

  function setDraftPoints(origin, destination) {
    if (layers.origin) { map.removeLayer(layers.origin); layers.origin = null; }
    if (layers.destination) { map.removeLayer(layers.destination); layers.destination = null; }
    if (origin?.latitude && origin?.longitude) {
      layers.origin = L.circleMarker([origin.latitude, origin.longitude], {
        radius: 7,
        color: '#16a34a',
        fillColor: '#22c55e',
        fillOpacity: 0.95,
      }).bindPopup('Point A (Origin)').addTo(map);
    }
    if (destination?.latitude && destination?.longitude) {
      layers.destination = L.circleMarker([destination.latitude, destination.longitude], {
        radius: 7,
        color: '#dc2626',
        fillColor: '#ef4444',
        fillOpacity: 0.95,
      }).bindPopup('Point B (Destination)').addTo(map);
    }
  }

  return {
    map,
    renderSimulation,
    setDraftPoints,
    invalidate: () => setTimeout(() => map.invalidateSize(), 60),
    destroy: () => map.remove(),
  };
}
