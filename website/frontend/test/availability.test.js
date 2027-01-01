import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeAvailability } from '../src/utils/availability.js';

const report = { source: 'phone call', reportedAt: '2026-01-01T10:00:00Z' };

test('stale and unknown are always "not confirmed"', () => {
  for (const availability of [
    { ...report, state: 'stale', status: 'accepting' },
    { state: 'unknown', status: 'unknown', source: null, reportedAt: null },
    undefined
  ]) {
    assert.match(describeAvailability(availability).label, /not confirmed/i);
  }
});

test('stale reports show source and never look positive', () => {
  const result = describeAvailability({ ...report, state: 'stale', status: 'accepting' });
  assert.match(result.origin, /phone call/);
  assert.notEqual(result.tone, 'good');
});

test('only a fresh report is presented as current', () => {
  const result = describeAvailability({ ...report, state: 'fresh', status: 'accepting' });
  assert.match(result.label, /current report/);
  assert.equal(result.tone, 'good');
});
