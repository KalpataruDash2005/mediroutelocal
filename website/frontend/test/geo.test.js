import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distanceKm } from '../src/geo.js';

test('measures great-circle distance', () => {
  const km = distanceKm({ latitude: 22.3, longitude: 73.17 }, { latitude: 22.3, longitude: 73.19 });
  assert.ok(km > 2 && km < 2.1);
});
