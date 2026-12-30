import { nearestOnLine } from './geo.js';

// Real-world baseline consumption & emission factors (India fleet averages).
const VEHICLE_PROFILES = {
  two_wheeler: { kmPerLiter: 45, fuelPriceInr: 100, co2KgPerLiter: 2.31 },
  car: { kmPerLiter: 15, fuelPriceInr: 100, co2KgPerLiter: 2.31 },
  ambulance: { kmPerLiter: 10, fuelPriceInr: 95, co2KgPerLiter: 2.68 },
  truck: { kmPerLiter: 5, fuelPriceInr: 95, co2KgPerLiter: 2.68 },
  bus: { kmPerLiter: 5, fuelPriceInr: 95, co2KgPerLiter: 2.68 },
};

const HURDLE_NEAR_M = 250;

export function countTurns(steps = []) {
  let turnCount = 0;
  let uTurnCount = 0;
  for (const s of steps) {
    if (!s.turn || s.turn === 'straight' || s.turn === 'arrive') continue;
    turnCount += 1;
    if (s.turn === 'uturn') uTurnCount += 1;
  }
  return { turnCount, uTurnCount };
}

export function estimateResources(route, vehicle = { type: 'ambulance' }, blocks = []) {
  const profile = VEHICLE_PROFILES[vehicle?.type] ?? VEHICLE_PROFILES.ambulance;
  const distanceKm = Math.max(0, Number(route.distanceKm) || 0);
  const durationSeconds = Math.max(1, Number(route.durationSeconds) || 1);
  const avgSpeedKph = distanceKm > 0 ? Math.round((distanceKm / (durationSeconds / 3600)) * 10) / 10 : 0;

  const { turnCount, uTurnCount } = countTurns(route.steps);
  const hurdleCount = blocks.filter(
    (b) => nearestOnLine(b, route.geometry ?? []).distance <= HURDLE_NEAR_M,
  ).length;

  // Stop-and-go penalty when speed drops below 25 km/h + maneuver braking/acceleration penalty.
  const speedPenalty = avgSpeedKph > 0 && avgSpeedKph < 25 ? 1 + Math.min(0.35, (25 - avgSpeedKph) / 50) : 1;
  const turnPenalty = 1 + Math.min(0.18, turnCount * 0.008 + uTurnCount * 0.02);
  const baseLiters = distanceKm / profile.kmPerLiter;
  const fuelLiters = Math.round(baseLiters * speedPenalty * turnPenalty * 1000) / 1000;
  const fuelCostInr = Math.round(fuelLiters * profile.fuelPriceInr * 10) / 10;
  const co2Kg = Math.round(fuelLiters * profile.co2KgPerLiter * 1000) / 1000;

  return {
    fuelLiters,
    fuelCostInr,
    co2Kg,
    avgSpeedKph,
    turnCount,
    uTurnCount,
    hurdleCount,
  };
}

/**
 * Scores candidate routes on travel time, fuel/CO2, turns/signals, and nearby hurdles.
 * Lower score is better.
 */
function scoreCandidate(route, metrics, minDuration, minFuel) {
  const timeRatio = route.durationSeconds / Math.max(1, minDuration);
  const fuelRatio = metrics.fuelLiters / Math.max(0.001, minFuel);
  const hurdlePenalty = metrics.hurdleCount * 0.35;
  const turnPenalty = metrics.turnCount * 0.002 + metrics.uTurnCount * 0.008;
  return 0.55 * timeRatio + 0.35 * fuelRatio + hurdlePenalty + turnPenalty;
}

/**
 * Evaluates multiple real Valhalla route candidates and returns the optimal route
 * with honest resource metrics and comparison savings against the unoptimized baseline.
 */
export function selectBestRoute(candidates, vehicle = { type: 'ambulance' }, blocks = []) {
  if (!candidates?.length) throw new Error('No route candidates to evaluate.');

  const evaluated = candidates.map((route, index) => ({
    index,
    route,
    metrics: estimateResources(route, vehicle, blocks),
  }));

  const minDuration = Math.min(...evaluated.map((c) => c.route.durationSeconds));
  const minFuel = Math.min(...evaluated.map((c) => c.metrics.fuelLiters));
  for (const c of evaluated) {
    c.score = scoreCandidate(c.route, c.metrics, minDuration, minFuel);
  }

  evaluated.sort((a, b) => a.score - b.score);
  const best = evaluated[0];
  // Baseline for comparison: the highest-cost (or original main) alternative among valid candidates.
  const baseline =
    evaluated.find((c) => c.index === 0 && c !== best) ??
    evaluated[evaluated.length - 1];

  const savedSeconds = Math.max(0, baseline.route.durationSeconds - best.route.durationSeconds);
  const savedFuelLiters = Math.max(0, Math.round((baseline.metrics.fuelLiters - best.metrics.fuelLiters) * 1000) / 1000);
  const savedCostInr = Math.max(0, Math.round((baseline.metrics.fuelCostInr - best.metrics.fuelCostInr) * 10) / 10);
  const savedCo2Kg = Math.max(0, Math.round((baseline.metrics.co2Kg - best.metrics.co2Kg) * 1000) / 1000);
  const turnsAvoided = Math.max(0, baseline.metrics.turnCount - best.metrics.turnCount);

  return {
    ...best.route,
    optimization: {
      ...best.metrics,
      candidatesEvaluated: evaluated.length,
      selectedIndex: best.index,
      savings: {
        savedSeconds,
        savedFuelLiters,
        savedCostInr,
        savedCo2Kg,
        turnsAvoided,
      },
    },
  };
}
