import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMeters, measure, nextManeuver, pointAt } from '../src/navigation.js';

// About 1.1 km north, then about 1.1 km east.

test('names the next turn and how far it is', () => {
  const steps = [
    { turn: 'straight', street: 'First Road', atKm: 0 },
    { turn: 'left', street: 'Station Road', atKm: 1 },
    { turn: 'arrive', street: null, atKm: 2 }
  ];
  const next = nextManeuver(steps, 0.4, 2);
  assert.equal(next.title, 'Turn Left');
  assert.equal(next.street, 'Station Road');
  assert.equal(formatMeters(next.km), '600 m');
  assert.equal(nextManeuver(steps, 1.5, 2).title, 'Arrive');
});

test('finds the point and heading part way along a path', () => {
  const path = measure([
    [22.3, 73.17],
    [22.3, 73.19]
  ]);
  const point = pointAt(path, 0.5);
  assert.ok(Math.abs(point.longitude - 73.18) < 0.0001);
  assert.equal(Math.round(point.heading), 90);
});
