// Performance benchmark for MediRoute (/v1/nav): measures p50 and p95 latencies across routing,
// GPS deviation rerouting, blockage reporting, and concurrent active trips.
// Usage: node tests/perf/nav-perf.mjs http://127.0.0.1:8081 <api-key>
import { performance } from 'node:perf_hooks';

const [baseUrl = 'http://127.0.0.1:8081', apiKey] = process.argv.slice(2);
if (!apiKey) {
  console.error('Usage: node tests/perf/nav-perf.mjs <baseUrl> <apiKey>');
  process.exit(1);
}

const ORIGIN = { latitude: 22.3072, longitude: 73.1812 };
const DEST = { latitude: 22.2907, longitude: 73.3628 };
const OFF_ROUTE = { latitude: 22.33, longitude: 73.25, accuracy: 10 };
const vehicle = { type: 'ambulance' };

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

async function timed(fn) {
  const start = performance.now();
  const value = await fn();
  return { ms: performance.now() - start, value };
}

async function api(method, path, body) {
  const res = await fetch(`${baseUrl}/v1/nav${path}`, {
    method,
    headers: { 'X-API-Key': apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${payload?.error?.message ?? 'failed'}`);
  return payload.data;
}

function report(name, samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const p50 = percentile(sorted, 50).toFixed(1);
  const p95 = percentile(sorted, 95).toFixed(1);
  console.log(`${name.padEnd(36)} n=${String(samples.length).padEnd(3)} p50=${p50} ms   p95=${p95} ms`);
}

const coldRoute = [];
const cachedRoute = [];
for (let i = 0; i < 5; i += 1) {
  const o = { latitude: ORIGIN.latitude + i * 0.002, longitude: ORIGIN.longitude };
  coldRoute.push((await timed(() => api('POST', '/route', { origin: o, destination: DEST, vehicle }))).ms);
  cachedRoute.push((await timed(() => api('POST', '/route', { origin: o, destination: DEST, vehicle }))).ms);
}

const rerouteTimes = [];
const concurrentTrips = await Promise.all(
  Array.from({ length: 5 }, (_, i) =>
    api('POST', '/trips', {
      origin: { latitude: ORIGIN.latitude + i * 0.001, longitude: ORIGIN.longitude },
      destination: DEST,
      vehicle,
    }),
  ),
);

await Promise.all(
  concurrentTrips.map(async (trip) => {
    await api('POST', `/trips/${trip.tripId}/positions`, OFF_ROUTE);
    const { ms, value } = await timed(() => api('POST', `/trips/${trip.tripId}/positions`, OFF_ROUTE));
    if (!value.changed) throw new Error('Expected off-route reroute on second fix');
    rerouteTimes.push(ms);
  }),
);

const reportStart = await timed(() =>
  api('POST', '/reports', { latitude: 22.301, longitude: 73.22, type: 'road_blocked', description: 'Perf test' }),
);
await api('DELETE', `/reports/${reportStart.value.id}`);
await Promise.all(concurrentTrips.map((t) => api('POST', `/trips/${t.tripId}/end`)));

report('Route calculation (cold)', coldRoute);
report('Route calculation (cached)', cachedRoute);
report('Deviation rerouting (5 concurrent)', rerouteTimes);
report('Blockage report creation', [reportStart.ms]);
