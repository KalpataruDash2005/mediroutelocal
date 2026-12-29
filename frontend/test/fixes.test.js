import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { api, TIMEOUT_MS } from '../src/api/client.js';
import { missionNotice } from '../src/driver/notice.js';
import { changedCapabilities, changedFields } from '../src/utils/facility.js';
import { destinationStands, statusLabel } from '../src/utils/incident.js';
import { askable, newestRanking } from '../src/utils/ranking.js';

const facility = {
  id: 'f',
  isActive: true,
  availability: { status: 'accepting' },
  capabilities: [
    { code: 'icu', status: 'available', updatedAt: 't1' },
    { code: 'burns', status: 'unknown', updatedAt: 't2' }
  ]
};

describe('hospital form', () => {
  it('sends no facility that was not ticked or unticked', () => {
    const same = [
      { code: 'icu', checked: true },
      { code: 'burns', checked: false },
      { code: 'trauma', checked: false }
    ];
    assert.deepEqual(changedCapabilities(facility, same), []);
    assert.deepEqual(changedCapabilities(facility, [{ code: 'icu', checked: false }]), [
      { code: 'icu', status: 'unavailable', expectedUpdatedAt: 't1' }
    ]);
    assert.deepEqual(changedCapabilities(null, [{ code: 'icu', checked: true }]), [
      { code: 'icu', status: 'available', expectedUpdatedAt: null }
    ]);
  });

  it('sends only the edited fields', () => {
    const before = { name: 'A', contactPhone: '1' };
    assert.deepEqual(changedFields(before, { name: 'A', contactPhone: '2' }), {
      contactPhone: '2'
    });
  });
});

describe('asking without a ranking', () => {
  const incident = { requirements: [{ code: 'icu' }], receivingRequests: [] };

  it('lists only hospitals that meet the requirements and have not been asked', () => {
    assert.equal(askable(incident, [facility]).length, 1);
    assert.equal(askable({ ...incident, requirements: [{ code: 'burns' }] }, [facility]).length, 0);
    const asked = { ...incident, receivingRequests: [{ status: 'declined', facility }] };
    assert.equal(askable(asked, [facility]).length, 0);
  });

  it('prefers the newer ranking and survives a missing one', () => {
    const [old, fresh] = [{ createdAt: '2026-01-01' }, { createdAt: '2026-01-02' }];
    assert.equal(newestRanking(null, fresh), fresh);
    assert.equal(newestRanking(old, fresh), fresh);
    assert.equal(newestRanking(fresh, old), fresh);
    assert.equal(newestRanking(null, undefined), null);
  });
});

describe('driver', () => {
  const mission = { id: 'm', reference: 'R1', status: 'destination_confirmed' };
  const at = (id) => ({ ...mission, destination: { id, name: id } });

  it('is told when the mission disappears or the destination changes', () => {
    assert.match(missionNotice(mission, [], null), /no longer assigned/);
    assert.match(missionNotice(at('a'), [mission], at('b')), /DESTINATION CHANGED/);
    assert.equal(missionNotice(at('a'), [mission], at('a')), null);
    assert.equal(missionNotice({ ...mission, status: 'arrived' }, [], null), null);
    assert.equal(missionNotice(null, [], null), null);
  });

  it('keeps the destination confirmed when the only alert is the driver report', () => {
    const incident = {
      ...at('a'),
      alerts: [{ code: 'DRIVER_OBSTRUCTION' }],
      receivingRequests: [{ status: 'accepted', facility: { id: 'a' } }]
    };
    assert.equal(destinationStands(incident), true);
    assert.equal(statusLabel({ ...mission, hasAlert: true, destinationAtRisk: false }), null);
  });
});

describe('requests to a silent server', () => {
  it('give up after the time limit', async (t) => {
    assert.equal(TIMEOUT_MS, 10_000);
    t.mock.method(
      globalThis,
      'fetch',
      (_path, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        })
    );
    const alive = setTimeout(() => {}, 5000);
    await assert.rejects(api('/v1/x', { timeout: 20 }), /did not answer in time/);
    clearTimeout(alive);
  });
});
