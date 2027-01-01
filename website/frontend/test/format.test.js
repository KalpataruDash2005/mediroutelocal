import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDistance, formatEta, humanize, newIdempotencyKey } from '../src/utils/format.js';

test('humanize makes enum values readable', () => {
  assert.equal(humanize('awaiting_acceptance'), 'Awaiting acceptance');
});

test('missing distance and ETA are reported as unavailable', () => {
  assert.equal(formatDistance(null), 'unavailable');
  assert.equal(formatEta(undefined), 'unavailable');
  assert.equal(formatEta(12.4), '12 min');
});

test('idempotency keys are unique 32-character hex', () => {
  const first = newIdempotencyKey();
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.notEqual(first, newIdempotencyKey());
});
