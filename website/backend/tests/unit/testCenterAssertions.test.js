import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateScenarioAssertions } from '../../src/services/testCenter/assertionEngine.js';
import { buildPlaybackPoints, distanceToRouteMetres } from '../../src/services/testCenter/simulationEngine.js';
import { parseCookies } from '../../src/middlewares/cookies.js';

describe('Test Center Assertion Engine', () => {
  const baseSim = {
    initial_route: { distanceKm: 4.2, durationSeconds: 420, geometry: [[22.3072, 73.1812], [22.3225, 73.2105]] },
    reroute_count: 1,
    deviation_count: 0,
  };

  it('returns PASS when all expected outcomes are satisfied', () => {
    const res = evaluateScenarioAssertions({
      scenario: { expected_outcomes: { reroutingTriggered: true, blockageAvoided: true, maxRoutingMs: 500 } },
      simulation: baseSim,
      routingResult: { ok: true, avoidanceVerified: true, minHurdleClearanceM: 180, responseMs: 120 },
      events: [],
    });
    assert.equal(res.overallResult, 'PASS');
    assert.equal(res.assertions.every((a) => a.status === 'PASS'), true);
  });

  it('returns PARTIAL when initial route succeeds but blockage avoidance fails', () => {
    const res = evaluateScenarioAssertions({
      scenario: { expected_outcomes: { reroutingTriggered: true, blockageAvoided: true } },
      simulation: baseSim,
      routingResult: { ok: true, avoidanceVerified: false, minHurdleClearanceM: 5, responseMs: 100 },
      events: [],
    });
    assert.equal(res.overallResult, 'PARTIAL');
    assert.equal(res.assertions.find((a) => a.metric === 'Road blockage avoided').status, 'FAIL');
  });

  it('returns BLOCKED when initial route is unavailable', () => {
    const res = evaluateScenarioAssertions({
      scenario: { expected_outcomes: {} },
      simulation: { initial_route: null, reroute_count: 0, deviation_count: 0 },
      routingResult: { ok: false, error: 'Valhalla down' },
      events: [],
    });
    assert.equal(res.overallResult, 'BLOCKED');
  });
});

describe('Simulation Engine Geo Helpers', () => {
  it('samples playback points and measures distance to route', () => {
    const geom = [[22.30, 73.18], [22.31, 73.19], [22.32, 73.20]];
    const pts = buildPlaybackPoints(geom, 10);
    assert.equal(pts.length, 3);
    const dist = distanceToRouteMetres({ latitude: 22.31, longitude: 73.19 }, { geometry: geom });
    assert.equal(dist, 0);
  });
});

describe('parseCookies middleware', () => {
  it('parses valid and URI-encoded cookies without throwing on malformed pairs', () => {
    const req = { headers: { cookie: 'mediroute_refresh=abc%20123; bad=%E0%A4%A; empty=' } };
    let called = false;
    parseCookies(req, {}, () => {
      called = true;
    });
    assert.equal(called, true);
    assert.equal(req.cookies.mediroute_refresh, 'abc 123');
    assert.equal(req.cookies.bad, '%E0%A4%A');
    assert.equal(req.cookies.empty, '');
  });
});
