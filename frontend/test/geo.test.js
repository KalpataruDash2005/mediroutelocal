import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distanceKm, interpolate, relativeTo } from '../src/utils/geo.js';

const origin = { latitude: 0, longitude: 0 };
const north = { latitude: 1, longitude: 0 };

test('distance of one degree of latitude is about 111 km', () => {
  assert.ok(Math.abs(distanceKm(origin, north) - 111.2) < 0.2);
});

test('interpolate moves a fraction of the way', () => {
  assert.deepEqual(interpolate(origin, north, 0.5), { latitude: 0.5, longitude: 0 });
});

test('relativeTo reports forward and right shares of the line', () => {
  const at = relativeTo(origin, north, { latitude: 0.5, longitude: 0.25 });
  assert.equal(at.forward, 0.5);
  assert.equal(at.right, 0.25);
  assert.deepEqual(relativeTo(origin, origin, north), { forward: 0, right: 0 });
});
