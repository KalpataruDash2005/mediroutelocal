import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

interface MapHospital {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

interface MapReport {
  id: string;
  type: string;
  latitude: number;
  longitude: number;
}

interface MapRoute {
  id: string;
  coords: [number, number][];
  selected?: boolean;
  hasObstacle?: boolean;
}

interface LeafletMapViewProps {
  center: { latitude: number; longitude: number };
  recenterSeq?: number;
  userLocation?: { latitude: number; longitude: number } | null;
  routes?: MapRoute[];
  hospitals?: MapHospital[];
  selectedHospitalId?: string | null;
  reports?: MapReport[];
  onSelectHospital?: (hospitalId: string) => void;
  onSelectRoute?: (routeId: string) => void;
}

const MAP_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #eaecef; }
    .pulse-dot {
      width: 16px; height: 16px; border-radius: 50%;
      background: #0a0b0d; border: 3px solid #fff;
      box-shadow: 0 0 0 6px rgba(10, 11, 13, 0.22);
    }
    .hosp-pin {
      background: #dc2626; color: #fff; font-weight: 700; font-size: 11px;
      font-family: -apple-system, sans-serif;
      width: 24px; height: 24px; border-radius: 12px;
      display: flex; align-items: center; justify-content: center;
      border: 2px solid #fff; box-shadow: 0 2px 6px rgba(10,11,13,0.3);
    }
    .hosp-pin.selected { background: #0a0b0d; transform: scale(1.2); }
    .rep-pin {
      background: #d97706; color: #ffffff; font-weight: 800; font-size: 12px;
      width: 22px; height: 22px; border-radius: 6px;
      display: flex; align-items: center; justify-content: center;
      border: 2px solid #fff; box-shadow: 0 2px 6px rgba(10,11,13,0.28);
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    const map = L.map('map', { zoomControl: false }).setView([22.3072, 73.1812], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OSM'
    }).addTo(map);

    function escapeHtml(str) {
      return String(str || '').replace(/[&<>"']/g, function(ch) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
      });
    }

    let userMarker = null;
    const routeLayer = L.layerGroup().addTo(map);
    const hospitalLayer = L.layerGroup().addTo(map);
    const reportLayer = L.layerGroup().addTo(map);
    let hasCentered = false;
    let lastRecenterSeq = 0;

    window.updateMapState = function(state) {
      if (state.center && (!hasCentered || (state.recenterSeq && state.recenterSeq !== lastRecenterSeq))) {
        map.setView([state.center.latitude, state.center.longitude], 14);
        hasCentered = true;
        lastRecenterSeq = state.recenterSeq || 0;
      }
      if (state.userLocation) {
        const ll = [state.userLocation.latitude, state.userLocation.longitude];
        if (!userMarker) {
          userMarker = L.marker(ll, {
            icon: L.divIcon({ className: '', html: '<div class="pulse-dot"></div>', iconSize: [16, 16], iconAnchor: [8, 8] })
          }).addTo(map);
        } else {
          userMarker.setLatLng(ll);
        }
      }

      routeLayer.clearLayers();
      let selectedBounds = null;
      (state.routes || []).forEach(r => {
        if (!r.coords || r.coords.length < 2) return;
        const color = r.selected ? (r.hasObstacle ? '#dc2626' : '#0a0b0d') : '#5a6170';
        const line = L.polyline(r.coords, {
          color: color,
          weight: r.selected ? 6 : 4,
          opacity: r.selected ? 0.95 : 0.6,
          dashArray: r.selected ? null : '8 6',
          lineJoin: 'round'
        });
        line.on('click', () => {
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'selectRoute', id: r.id }));
        });
        line.addTo(routeLayer);
        if (r.selected) selectedBounds = line.getBounds();
      });
      if (selectedBounds && state.fitRoute) {
        map.fitBounds(selectedBounds, { padding: [52, 52] });
      }

      hospitalLayer.clearLayers();
      (state.hospitals || []).forEach(h => {
        const sel = h.id === state.selectedHospitalId ? ' selected' : '';
        const m = L.marker([h.latitude, h.longitude], {
          icon: L.divIcon({ className: '', html: '<div class="hosp-pin' + sel + '">H</div>', iconSize: [24, 24], iconAnchor: [12, 12] })
        });
        m.on('click', () => {
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'selectHospital', id: h.id }));
        });
        m.addTo(hospitalLayer);
      });

      reportLayer.clearLayers();
      (state.reports || []).forEach(r => {
        L.marker([r.latitude, r.longitude], {
          icon: L.divIcon({ className: '', html: '<div class="rep-pin">!</div>', iconSize: [22, 22], iconAnchor: [11, 11] })
        }).bindPopup(escapeHtml(r.type)).addTo(reportLayer);
      });
    };
  </script>
</body>
</html>`;

export function LeafletMapView(props: LeafletMapViewProps) {
  const webRef = useRef<WebView>(null);
  const payload = useMemo(
    () =>
      JSON.stringify({
        center: props.center,
        recenterSeq: props.recenterSeq ?? 0,
        userLocation: props.userLocation,
        routes: props.routes,
        hospitals: props.hospitals,
        selectedHospitalId: props.selectedHospitalId,
        reports: props.reports,
      }),
    [
      props.center,
      props.recenterSeq,
      props.userLocation,
      props.routes,
      props.hospitals,
      props.selectedHospitalId,
      props.reports,
    ],
  );

  useEffect(() => {
    webRef.current?.injectJavaScript(`window.updateMapState(${payload}); true;`);
  }, [payload]);

  return (
    <View style={styles.container}>
      <WebView
        ref={webRef}
        source={{ html: MAP_HTML }}
        style={styles.webview}
        javaScriptEnabled
        domStorageEnabled
        originWhitelist={['*']}
        onLoadEnd={() => {
          webRef.current?.injectJavaScript(`window.updateMapState(${payload}); true;`);
        }}
        onMessage={(event) => {
          try {
            const msg = JSON.parse(event.nativeEvent.data);
            if (msg.type === 'selectHospital' && msg.id && props.onSelectHospital) {
              props.onSelectHospital(msg.id);
            } else if (msg.type === 'selectRoute' && msg.id && props.onSelectRoute) {
              props.onSelectRoute(msg.id);
            }
          } catch {
            // ignore
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#eaecef' },
  webview: { flex: 1, backgroundColor: 'transparent' },
});
