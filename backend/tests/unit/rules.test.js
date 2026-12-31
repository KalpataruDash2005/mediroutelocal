import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Pure modules only; env values satisfy the configuration check where no .env exists.
process.env.NODE_ENV ??= 'test';
process.env.DATABASE_URL ??= 'postgres://u:p@localhost:1/db';
process.env.MONGODB_URL ??= 'mongodb://localhost:1/';
process.env.REDIS_URL ??= 'redis://localhost:1';
process.env.JWT_SECRET ??= 'x'.repeat(40);
process.env.OPTIMIZATION_TOKEN ??= 'y'.repeat(20);

const { availabilityOf } = await import('../../src/utils/availability.js');
const { eligibilityProblems, receivingStatusOf } = await import('../../src/services/eligibility.js');
const { alertsOf } = await import('../../src/services/alertService.js');
const { isAcceptablePassword, hashPassword, verifyPassword } = await import('../../src/utils/password.js');

const now = new Date('2026-01-01T12:00:00Z');
const at = (minutesAgo) => new Date(now.getTime() - minutesAgo * 60_000);
const report = (minutesAgo, status = 'accepting') => ({ status, source: 's', reportedAt: at(minutesAgo) });

describe('availability (same rules as the optimizer)', () => {
  it('is fresh exactly at the limit and stale just after', () => {
    assert.equal(availabilityOf(report(30), 30, now).state, 'fresh');
    assert.equal(availabilityOf(report(30.01), 30, now).state, 'stale');
  });
  it('is unknown without a report, with status unknown, or dated more than 2 minutes ahead', () => {
    assert.equal(availabilityOf(null, 30, now).state, 'unknown');
    assert.equal(availabilityOf(null, 30, now).openBays, null);
    assert.equal(availabilityOf({ ...report(1), openBays: 0 }, 30, now).openBays, 0);
    assert.equal(availabilityOf(report(1, 'unknown'), 30, now).state, 'unknown');
    assert.equal(availabilityOf(report(-2), 30, now).state, 'fresh');
    assert.equal(availabilityOf(report(-2.01), 30, now).state, 'unknown');
  });
});

describe('eligibility', () => {
  const facility = (status, extra = {}) => ({
    isActive: true,
    capabilities: status ? [{ code: 'icu', status }] : [],
    latestStatus: null,
    ...extra,
  });
  const codes = (f, requests) => eligibilityProblems(f, ['icu'], requests).map((p) => p.code);

  it('accepts only an available capability', () => {
    assert.deepEqual(codes(facility('available')), []);
    assert.deepEqual(codes(facility('unavailable')), ['CAPABILITY_UNAVAILABLE']);
    assert.deepEqual(codes(facility('unknown')), ['CAPABILITY_UNKNOWN']);
    assert.deepEqual(codes(facility(null)), ['MISSING_CAPABILITY']);
  });
  it('excludes inactive, refusing, declined and withdrawn facilities', () => {
    const ok = facility('available');
    assert.deepEqual(codes({ ...ok, isActive: false }), ['FACILITY_INACTIVE']);
    assert.deepEqual(codes({ ...ok, latestStatus: report(999, 'not_accepting') }), ['NOT_ACCEPTING']);
    assert.deepEqual(codes(ok, [{ status: 'declined' }]), ['DECLINED']);
    assert.deepEqual(codes(ok, [{ status: 'cancelled' }, { status: 'withdrawn' }]), ['WITHDRAWN']);
    assert.equal(receivingStatusOf([{ status: 'accepted' }]), 'accepted');
  });
  it('raises alerts for an endangered destination', () => {
    const alerts = alertsOf({
      incident: { status: 'destination_confirmed', destinationRequestStatus: 'withdrawn' },
      facility: {
        id: 'f',
        name: 'F',
        ...facility('unavailable', { latestStatus: report(1, 'not_accepting') }),
      },
      requirements: [{ code: 'icu' }],
      requests: [],
    });
    assert.deepEqual(
      alerts.map((a) => a.code),
      ['DESTINATION_WITHDRAWN', 'DESTINATION_NOT_ACCEPTING', 'DESTINATION_CAPABILITY_UNAVAILABLE'],
    );
  });
});

describe('passwords', () => {
  it('limits new passwords to 8-128 bytes, counting bytes', () => {
    assert.equal(isAcceptablePassword('a'.repeat(7)), false);
    assert.equal(isAcceptablePassword('a'.repeat(8)), true);
    assert.equal(isAcceptablePassword('a'.repeat(128)), true);
    assert.equal(isAcceptablePassword('a'.repeat(129)), false);
    assert.equal(isAcceptablePassword('é'.repeat(65)), false);
  });
  it('uses scrypt and never matches a truncated, overlong, or unknown password', async () => {
    const hash = await hashPassword('a'.repeat(72));
    assert.match(hash, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
    assert.equal(await verifyPassword('a'.repeat(72), hash), true);
    assert.equal(await verifyPassword(`${'a'.repeat(72)}extra`, hash), false);
    assert.equal(await verifyPassword('anything-at-all', undefined), false);
  });
});
