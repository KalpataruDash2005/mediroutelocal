import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmableRequests, destinationStands, statusLabel } from '../src/utils/incident.js';
import { canOpen, homeFor } from '../src/utils/roles.js';
import { detailLines } from '../src/api/errors.js';

test('only accepted, non-current facilities can be confirmed', () => {
  const request = (id, status) => ({ status, facility: { id } });
  const incident = {
    destination: { id: 'a' },
    receivingRequests: [request('a', 'accepted'), request('b', 'accepted'), request('c', 'pending')]
  };
  assert.deepEqual(
    confirmableRequests(incident).map((r) => r.facility.id),
    ['b']
  );
});

test("only the superadmin may open other roles' pages", () => {
  assert.equal(canOpen('tenant_admin', '/driver.html'), true);
  assert.equal(canOpen('paramedic', '/driver.html'), false);
  assert.equal(canOpen('ambulance_operator', '/driver.html'), true);
  assert.equal(homeFor('dispatcher'), null);
});

test('error details become readable lines', () => {
  assert.deepEqual(detailLines([{ name: 'City', reasons: [{ message: 'No ICU' }] }]), [
    'City: No ICU'
  ]);
  assert.deepEqual(detailLines(undefined), []);
});

test('a destination is not confirmed once acceptance is withdrawn or an alert is raised', () => {
  const incident = (requestStatus, alerts = []) => ({
    status: 'destination_confirmed',
    destination: { id: 'a' },
    alerts,
    receivingRequests: [{ status: requestStatus, facility: { id: 'a' } }]
  });
  assert.equal(destinationStands(incident('accepted')), true);
  assert.equal(destinationStands(incident('withdrawn')), false);
  assert.equal(destinationStands(incident('accepted', [{ code: 'DESTINATION_INACTIVE' }])), false);
  assert.match(statusLabel(incident('withdrawn')), /NOT confirmed/);
  assert.match(statusLabel({ status: 'destination_confirmed', destinationAtRisk: true }), /NOT confirmed/);
});
