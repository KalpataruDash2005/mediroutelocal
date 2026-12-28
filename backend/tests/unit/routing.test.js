import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// The client is given its server and fetch here, so nothing is contacted.
import { fetchRoadFigures, fetchRoute, parseRoute } from '../../src/services/routingClient.js';

const from = { latitude: 12.97, longitude: 77.59 };
const to = { latitude: 12.98, longitude: 77.6 };
const near = [{ distance: 12 }, { distance: 4 }];
const answer = {
  code: 'Ok',
  waypoints: near,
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

  it('reads road figures for every destination, or none of them', async () => {
    const answering = (body) => async () => ({ ok: true, json: async () => body });
    const options = (body) => ({ fetcher: answering(body), baseUrl: 'http://routing.test' });
    const full = {
      code: 'Ok',
      sources: near,
      destinations: near,
      durations: [[60.4, 120]],
      distances: [[500.6, 900]],
    };
    assert.deepEqual(await fetchRoadFigures(from, [to, from], options(full)), [
      { distanceMeters: 501, durationSeconds: 60 },
      { distanceMeters: 900, durationSeconds: 120 },
    ]);
    const unreachable = {
      code: 'Ok',
      sources: near,
      destinations: near,
      durations: [[60, null]],
      distances: [[500, null]],
    };
    assert.equal(await fetchRoadFigures(from, [to, from], options(unreachable)), null);
  });

  it('refuses an answer for a point moved far to reach the map', async () => {
    const far = [{ distance: 12 }, { distance: 250_000 }];
    const answering = (body) => ({
      fetcher: async () => ({ ok: true, json: async () => body }),
      baseUrl: 'http://routing.test',
    });
    const route = await fetchRoute(from, to, answering({ ...answer, waypoints: far }));
    assert.equal(route.source, 'straight_line');
    const table = { code: 'Ok', sources: near, destinations: far, durations: [[1, 2]], distances: [[1, 2]] };
    assert.equal(await fetchRoadFigures(from, [to, from], answering(table)), null);
  });
});
