import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { estimateResources, selectBestRoute } from '../../src/services/nav/routeOptimizer.js';

describe('route optimizer', () => {
  it('estimates realistic fuel, cost, CO2, and turns for a route', () => {
    const route = {
      distanceKm: 10,
      durationSeconds: 900,
      geometry: [[22.3, 73.17], [22.32, 73.19]],
      steps: [
        { turn: 'straight' },
        { turn: 'left' },
        { turn: 'right' },
        { turn: 'uturn' },
        { turn: 'arrive' },
      ],
    };
    const m = estimateResources(route, { type: 'ambulance' }, []);
    assert.equal(m.turnCount, 3);
    assert.equal(m.uTurnCount, 1);
    assert.equal(m.avgSpeedKph, 40);
    assert.ok(m.fuelLiters > 1 && m.fuelLiters < 1.2);
    assert.ok(m.fuelCostInr > 95);
    assert.ok(m.co2Kg > 2.6);
  });

  it('prefers a cleaner route with fewer hurdles and turns when ETA is competitive', () => {
    const congested = {
      distanceKm: 8.5,
      durationSeconds: 700,
      geometry: [[22.30, 73.18], [22.31, 73.19]],
      steps: Array.from({ length: 14 }, () => ({ turn: 'left' })),
    };
    const clean = {
      distanceKm: 8.2,
      durationSeconds: 690,
      geometry: [[22.30, 73.18], [22.32, 73.20]],
      steps: [{ turn: 'left' }, { turn: 'right' }, { turn: 'arrive' }],
    };

    const best = selectBestRoute([congested, clean], { type: 'car' }, []);
    assert.equal(best.optimization.selectedIndex, 1);
    assert.equal(best.optimization.candidatesEvaluated, 2);
    assert.ok(best.optimization.savings.savedFuelLiters > 0);
    assert.equal(best.optimization.savings.turnsAvoided, 12);
  });
});
