import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMeters, measure, nextManeuver, pointAt } from '../src/driver/navigation.js';

// About 1.1 km north, then about 1.1 km east.
const path = measure([
  [22.3, 73.18],
  [22.31, 73.18],
  [22.31, 73.1908]
]);

test('position and heading follow the path', () => {
  const start = pointAt(path, 0);
  assert.deepEqual([start.latitude, start.longitude, start.heading], [22.3, 73.18, 0]);
  const end = pointAt(path, 1);
  assert.ok(Math.abs(end.longitude - 73.1908) < 1e-6);
  assert.ok(Math.abs(end.heading - 90) < 0.5);
  assert.equal(pointAt(path, 0.25).longitude, 73.18);
});

test('the next instruction skips passed steps', () => {
  const steps = [
    { type: 'depart', modifier: null, street: 'A Road', atKm: 0 },
    { type: 'turn', modifier: 'right', street: 'B Road', atKm: 1.1 },
    { type: 'arrive', modifier: null, street: null, atKm: 2.2 }
  ];
  const turn = nextManeuver(steps, 0, 2.2);
  assert.deepEqual(
    [turn.title, turn.icon, turn.street],
    ['Turn Right', 'corner-up-right', 'B Road']
  );
  assert.equal(nextManeuver(steps, 1.5, 2.2).title, 'Arrive');
  assert.equal(nextManeuver([], 1, 3).title, 'Head to hospital');
});

test('short distances are shown in metres', () => {
  assert.equal(formatMeters(0.351), '350 m');
  assert.equal(formatMeters(4.8), '4.8 km');
});
