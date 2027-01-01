import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { pool } from '../../src/config/database/postgres.js';
import { seedFleet } from '../../scripts/seedFleet.js';
import { calculateEstimatedFuel } from '../../src/services/nav/fuelCalculator.js';
import { classifyGpsFreshness } from '../../src/services/fleetService.js';
import { client, expectStatus, setup } from '../helpers/setup.js';

function encode(points) {
  let out = '';
  const last = [0, 0];
  for (const point of points) {
    point.forEach((value, axis) => {
      const scaled = Math.round(value * 1e6);
      let delta = scaled - last[axis];
      last[axis] = scaled;
      delta = delta < 0 ? ~(delta << 1) : delta << 1;
      while (delta >= 32) {
        out += String.fromCharCode((32 | (delta & 31)) + 63);
        delta >>= 5;
      }
      out += String.fromCharCode(delta + 63);
    });
  }
  return out;
}

const fakeRouter = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = JSON.parse(raw);
    if (body.shape) {
      return res.end(
        JSON.stringify({
          shape: encode([[22.3, 73.175], [22.3, 73.18]]),
          edges: [{ id: 5, speed: 40, begin_shape_index: 0, end_shape_index: 1 }],
        }),
      );
    }
    const from = body.locations[0];
    const to = body.locations.at(-1);
    const points = [[from.lat, from.lon], [to.lat, to.lon]];
    res.end(
      JSON.stringify({
        trip: {
          summary: { length: 5.0, time: 420 },
          legs: [{ shape: encode(points), maneuvers: [] }],
        },
      }),
    );
  });
});

let ctx;
let call;
let org1AdminToken;
let org1Driver1Token;
let org1Driver2Token;
let org2AdminToken;
let org2Driver1Token;

const ORG1_AMB1 = '11111111-1111-4111-8111-aaaaaaaa0001';
const ORG2_AMB1 = '22222222-2222-4222-8222-aaaaaaaa0001';

const A = { latitude: 22.3072, longitude: 73.1812 };
const B = { latitude: 22.3215, longitude: 73.187 };

async function devLogin(userId) {
  const res = await call('post', '/v1/auth/dev-login', { body: { userId } });
  expectStatus(res, 200);
  return res.body.data.accessToken;
}

describe('Fleet RBAC, Organization Isolation, Fuel & Live Updates', () => {
  before(async () => {
    await new Promise((resolve) => fakeRouter.listen(0, '127.0.0.1', resolve));
    const { port } = fakeRouter.address();
    ctx = await setup({ VALHALLA_URL: `http://127.0.0.1:${port}` });
    call = client(ctx.app);
    await seedFleet({ log: () => {} });

    // Clean any leftover test trips/locations for clean assertions
    await pool.query("DELETE FROM nav_trips WHERE tenant_id IS NOT NULL");
    await pool.query("DELETE FROM ambulance_locations");
    await pool.query("UPDATE ambulances SET network_status = 'online', last_seen_at = NULL");

    org1AdminToken = await devLogin('11111111-1111-4111-8111-bbbbbbbb0000');
    org1Driver1Token = await devLogin('11111111-1111-4111-8111-bbbbbbbb0001');
    org1Driver2Token = await devLogin('11111111-1111-4111-8111-bbbbbbbb0002');
    org2AdminToken = await devLogin('22222222-2222-4222-8222-bbbbbbbb0000');
    org2Driver1Token = await devLogin('22222222-2222-4222-8222-bbbbbbbb0001');
  });

  after(async () => {
    await ctx?.close();
    await new Promise((resolve) => fakeRouter.close(resolve));
  });

  it('1-3. Driver cannot open organization fleet routes, stats, or another driver trip', async () => {
    const overviewRes = await call('get', '/v1/fleet/overview', {
      headers: { Authorization: `Bearer ${org1Driver1Token}` },
    });
    expectStatus(overviewRes, 403);

    const fleetTripsRes = await call('get', '/v1/fleet/trips', {
      headers: { Authorization: `Bearer ${org1Driver1Token}` },
    });
    expectStatus(fleetTripsRes, 403);

    const navStatsRes = await call('get', '/v1/nav/stats', {
      headers: { Authorization: `Bearer ${org1Driver1Token}` },
    });
    expectStatus(navStatsRes, 403);

    // Driver 1 starts a trip
    const tripRes = await call('post', '/v1/nav/trips', {
      headers: { Authorization: `Bearer ${org1Driver1Token}` },
      body: { origin: A, destination: B, vehicle: { type: 'ambulance' } },
    });
    expectStatus(tripRes, 201);
    const driver1TripId = tripRes.body.data.tripId;

    // Driver 2 cannot retrieve Driver 1's trip
    const crossDriverRes = await call('get', `/v1/nav/trips/${driver1TripId}`, {
      headers: { Authorization: `Bearer ${org1Driver2Token}` },
    });
    expectStatus(crossDriverRes, 403);

    // Driver 2 listTrips does not include Driver 1's trip
    const listDriver2 = await call('get', '/v1/nav/trips', {
      headers: { Authorization: `Bearer ${org1Driver2Token}` },
    });
    expectStatus(listDriver2, 200);
    assert.equal(listDriver2.body.data.some((t) => t.tripId === driver1TripId), false);
  });

  it('4-5. Organization Admin views own fleet and cannot access another organization data', async () => {
    const org1Ov = await call('get', '/v1/fleet/overview', {
      headers: { Authorization: `Bearer ${org1AdminToken}` },
    });
    expectStatus(org1Ov, 200);
    assert.equal(org1Ov.body.data.metrics.totalRegisteredAmbulances, 4);
    assert.deepEqual(
      org1Ov.body.data.ambulances.map((a) => a.displayName),
      ['Ambulance 1', 'Ambulance 2', 'Ambulance 3', 'Ambulance 4'],
    );

    // Org 2 Admin only sees Org 2 ambulances
    const org2Ov = await call('get', '/v1/fleet/overview', {
      headers: { Authorization: `Bearer ${org2AdminToken}` },
    });
    expectStatus(org2Ov, 200);
    assert.equal(org2Ov.body.data.metrics.totalRegisteredAmbulances, 2);
    assert.equal(org2Ov.body.data.ambulances.some((a) => a.id === ORG1_AMB1), false);

    // Org 2 Admin cannot fetch or patch Org 1's ambulance
    const crossAmbGet = await call('get', `/v1/fleet/ambulances/${ORG1_AMB1}`, {
      headers: { Authorization: `Bearer ${org2AdminToken}` },
    });
    expectStatus(crossAmbGet, 404);

    const crossAmbPatch = await call('patch', `/v1/fleet/ambulances/${ORG1_AMB1}`, {
      headers: { Authorization: `Bearer ${org2AdminToken}` },
      body: { fuelConsumptionLPer100Km: 20 },
    });
    expectStatus(crossAmbPatch, 404);

    // Org 1 Admin cannot fetch Org 2's ambulance
    const reverseCross = await call('get', `/v1/fleet/ambulances/${ORG2_AMB1}`, {
      headers: { Authorization: `Bearer ${org1AdminToken}` },
    });
    expectStatus(reverseCross, 404);
  });

  it('6-14. GPS updates, trip start/complete counts, fuel formula, network offline, and incident updates', async () => {
    // Driver 2 reports live GPS
    const gpsRes = await call('post', '/v1/driver/gps', {
      headers: { Authorization: `Bearer ${org1Driver2Token}` },
      body: { latitude: 22.31, longitude: 73.185, accuracy: 12, speedKph: 45 },
    });
    expectStatus(gpsRes, 200);

    // Driver 2 starts a trip & sends two positions ~1.1 km apart
    const startRes = await call('post', '/v1/nav/trips', {
      headers: { Authorization: `Bearer ${org1Driver2Token}` },
      body: { origin: A, destination: B, vehicle: { type: 'ambulance' } },
    });
    expectStatus(startRes, 201);
    const tripId = startRes.body.data.tripId;

    await call('post', `/v1/nav/trips/${tripId}/positions`, {
      headers: { Authorization: `Bearer ${org1Driver2Token}` },
      body: { latitude: 22.3072, longitude: 73.1812, accuracy: 10 },
    });
    await call('post', `/v1/nav/trips/${tripId}/positions`, {
      headers: { Authorization: `Bearer ${org1Driver2Token}` },
      body: { latitude: 22.3172, longitude: 73.1812, accuracy: 10 },
    });

    // Driver 2 reports an incident
    const repRes = await call('post', '/v1/nav/reports', {
      headers: { Authorization: `Bearer ${org1Driver2Token}` },
      body: { latitude: 22.315, longitude: 73.183, type: 'road_blocked', description: 'Waterlogging' },
    });
    expectStatus(repRes, 201);

    // Org 1 Admin checks overview: active trips = 2 (Driver 1 + Driver 2), incident = 1, GPS live
    const midOv = await call('get', '/v1/fleet/overview', {
      headers: { Authorization: `Bearer ${org1AdminToken}` },
    });
    expectStatus(midOv, 200);
    assert.equal(midOv.body.data.metrics.activeTrips, 2);
    assert.equal(midOv.body.data.metrics.activeReportedIncidents, 1);
    const amb2 = midOv.body.data.ambulances.find((a) => a.displayName === 'Ambulance 2');
    assert.ok(amb2);
    assert.equal(amb2.gps.freshness, 'live');
    assert.ok(amb2.activeTrip.distanceTravelledKm > 0.5);

    // Verify exact fuel formula: Distance Travelled * Configured L/100km / 100
    const expectedFuel = calculateEstimatedFuel({
      distanceTravelledKm: amb2.activeTrip.distanceTravelledKm,
      consumptionLPer100Km: amb2.fuelConsumptionLPer100km,
    });
    assert.equal(amb2.activeTrip.fuel.estimatedFuelLitres, expectedFuel.estimatedFuelLitres);
    assert.equal(amb2.activeTrip.fuel.isEstimated, true);
    assert.equal(amb2.activeTrip.fuel.telemetryAvailable, false);

    // Driver 2 completes trip -> activeTrips decreases, completedTrips increases
    const endRes = await call('post', `/v1/nav/trips/${tripId}/end`, {
      headers: { Authorization: `Bearer ${org1Driver2Token}` },
    });
    expectStatus(endRes, 200);

    // Driver 2 goes network offline
    const netRes = await call('post', '/v1/driver/network', {
      headers: { Authorization: `Bearer ${org1Driver2Token}` },
      body: { networkStatus: 'offline' },
    });
    expectStatus(netRes, 200);

    const endOv = await call('get', '/v1/fleet/overview', {
      headers: { Authorization: `Bearer ${org1AdminToken}` },
    });
    expectStatus(endOv, 200);
    assert.equal(endOv.body.data.metrics.activeTrips, 1);
    assert.equal(endOv.body.data.metrics.completedTrips, 1);
    const amb2After = endOv.body.data.ambulances.find((a) => a.displayName === 'Ambulance 2');
    assert.equal(amb2After.operationalStatus, 'offline');
    assert.equal(amb2After.networkStatus, 'offline');

    // Verify GPS freshness classification (live <= 30s, stale 31-120s, unavailable > 120s)
    const now = Date.now();
    assert.equal(classifyGpsFreshness(new Date(now - 10_000).toISOString(), now).freshness, 'live');
    assert.equal(classifyGpsFreshness(new Date(now - 60_000).toISOString(), now).freshness, 'stale');
    assert.equal(classifyGpsFreshness(new Date(now - 180_000).toISOString(), now).freshness, 'unavailable');
    assert.equal(classifyGpsFreshness(null, now).freshness, 'unavailable');
  });
});
