import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// The client is given its server and fetch here, so nothing is contacted.
import { fetchRoute, parseRoute } from '../../src/services/routingClient.js';

const from = { latitude: 12.97, longitude: 77.59 };
const to = { latitude: 12.98, longitude: 77.6 };
const answer = {
  code: 'Ok',
  routes: [
    {
      distance: 2000,
      duration: 240,
      geometry: {
        coordinates: [
          [77.59, 12.97],
          [77.6, 12.98],
        ],
      },
      legs: [
        {
          steps: [
            { distance: 500, name: 'First Road', maneuver: { type: 'depart' } },
            { distance: 1500, name: '', maneuver: { type: 'turn', modifier: 'left' } },
          ],
        },
      ],
    },
  ],
};

describe('road routing', () => {
  it('reads an OSRM answer as latitude-first geometry with placed steps', () => {
    const route = parseRoute(answer);
    assert.deepEqual(route.geometry[0], [12.97, 77.59]);
    assert.equal(route.distanceKm, 2);
    assert.equal(route.durationMinutes, 4);
    assert.deepEqual(route.steps[1], { type: 'turn', modifier: 'left', street: null, atKm: 0.5 });
  });

  it('falls back to a labelled straight line when the server fails', async () => {
    const fetcher = async () => ({ ok: false, status: 429 });
    const route = await fetchRoute(from, to, { fetcher, baseUrl: 'http://routing.test' });
    assert.equal(route.source, 'straight_line');
    assert.equal(route.geometry.length, 2);
  });
});
