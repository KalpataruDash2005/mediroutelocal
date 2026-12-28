import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoute, nextManeuver, positionAt, seedOf } from '../src/driver/route.js';
import { formatMeters, routeTotals } from '../src/driver/travel.js';

test('a route is stable for one mission and ends straight ahead', () => {
  const route = buildRoute(seedOf('incident-1'));
  assert.deepEqual(route, buildRoute(seedOf('incident-1')));
  assert.equal(positionAt(route, 0).y, 0);
  assert.equal(positionAt(route, 1).y, route.points.at(-1).y);
});

test('turn direction follows the geometry', () => {
  // An odd seed bends right first, an even seed bends left first.
  assert.equal(nextManeuver(buildRoute(1), 0).type, 'right');
  assert.equal(nextManeuver(buildRoute(2), 0).type, 'left');
  assert.equal(nextManeuver(buildRoute(1), 1).type, 'arrive');
});

test('totals scale the decision by the share still to travel', () => {
  const pickup = { latitude: 0, longitude: 0 };
  const hospital = { latitude: 1, longitude: 0 };
  const half = { latitude: 0.5, longitude: 0 };
  const totals = routeTotals({ distanceKm: 10, etaMinutes: 20 }, half, hospital, pickup);
  assert.ok(Math.abs(totals.km - 5) < 0.01);
  assert.ok(Math.abs(totals.minutes - 10) < 0.01);
  assert.equal(routeTotals(null, pickup, hospital, pickup).minutes, null);
});

test('short distances are shown in metres', () => {
  assert.equal(formatMeters(0.351), '350 m');
  assert.equal(formatMeters(4.8), '4.8 km');
});
