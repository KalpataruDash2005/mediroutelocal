import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isStale, shouldRecord } from '../src/driver/gps.js';
import { measure, snap } from '../src/driver/navigation.js';

const path = measure([
  [22.3, 73.18],
  [22.31, 73.18]
]);

test('a position is placed along the route with its distance from it', () => {
  const half = snap(path, { latitude: 22.305, longitude: 73.18 });
  assert.ok(Math.abs(half.progress - 0.5) < 0.01);
  assert.ok(half.offKm < 0.001);
  const aside = snap(path, { latitude: 22.305, longitude: 73.182 });
  assert.ok(aside.offKm > 0.18 && aside.offKm < 0.22);
  assert.equal(snap(path, { latitude: 22.32, longitude: 73.18 }).progress, 1);
});

test('only usable, sufficiently new positions are recorded', () => {
  const fix = { latitude: 22.3, longitude: 73.18, accuracy: 10, at: 100_000 };
  assert.equal(shouldRecord(fix, null, 100_000), true);
  assert.equal(shouldRecord({ ...fix, accuracy: 500 }, null, 100_000), false);
  const standing = { ...fix, at: 85_000 };
  assert.equal(shouldRecord(fix, standing, 100_000), false);
  assert.equal(shouldRecord(fix, { ...standing, latitude: 22.301 }, 100_000), true);
  assert.equal(shouldRecord(fix, { ...fix, at: 60_000 }, 100_000), true);
  assert.equal(isStale(fix, 100_000), false);
  assert.equal(isStale(fix, 140_000), true);
});
