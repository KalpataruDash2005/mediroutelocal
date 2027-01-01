/**
 * Phase 5: Estimated fuel consumption and route efficiency helpers.
 * Formula: Estimated Fuel (Litres) = Distance Travelled (km) * Configured Vehicle Consumption (L/100km) / 100
 * Explicitly distinguishes estimated fuel from actual fuel telemetry.
 */

export const DEFAULT_CONSUMPTION_L_PER_100KM = 14.0;

export function calculateEstimatedFuel({
  distanceTravelledKm = 0,
  consumptionLPer100Km = DEFAULT_CONSUMPTION_L_PER_100KM,
} = {}) {
  const dist = Math.max(0, Number(distanceTravelledKm) || 0);
  const rate = Number(consumptionLPer100Km) > 0 ? Number(consumptionLPer100Km) : DEFAULT_CONSUMPTION_L_PER_100KM;
  const estimatedFuelLitres = Math.round(((dist * rate) / 100) * 1000) / 1000;

  return {
    estimatedFuelLitres,
    isEstimated: true,
    telemetryAvailable: false,
    distanceTravelledKm: Math.round(dist * 1000) / 1000,
    configuredConsumptionLPer100Km: Math.round(rate * 100) / 100,
    basis: `${dist.toFixed(2)} km × ${rate.toFixed(1)} L/100km / 100`,
  };
}

/**
 * Computes honest route efficiency metrics.
 * Never claims fuel savings unless a valid alternative route baseline exists.
 */
export function buildRouteEfficiency({
  currentRoute,
  alternativeRoute = null,
  reroutes = 0,
  rerouteHistory = [],
  consumptionLPer100Km = DEFAULT_CONSUMPTION_L_PER_100KM,
} = {}) {
  const currentDistanceKm = Math.max(0, Number(currentRoute?.distanceKm) || 0);
  const currentDurationSeconds = Math.max(0, Number(currentRoute?.durationSeconds) || 0);
  const hasValidBaseline = Boolean(
    alternativeRoute &&
      Number.isFinite(alternativeRoute.distanceKm) &&
      Number.isFinite(alternativeRoute.durationSeconds),
  );

  const alternativeDistanceKm = hasValidBaseline ? Math.round(alternativeRoute.distanceKm * 100) / 100 : null;
  const distanceDifferenceKm = hasValidBaseline
    ? Math.round((alternativeRoute.distanceKm - currentDistanceKm) * 100) / 100
    : null;
  const etaDifferenceSeconds = hasValidBaseline
    ? Math.round(alternativeRoute.durationSeconds - currentDurationSeconds)
    : null;

  const avoidableReroutes = Array.isArray(rerouteHistory)
    ? rerouteHistory.filter((r) => r.reason === 'deviation').length
    : 0;

  const rate = Number(consumptionLPer100Km) > 0 ? Number(consumptionLPer100Km) : DEFAULT_CONSUMPTION_L_PER_100KM;
  const estimatedFuelDifferenceLitres =
    hasValidBaseline && distanceDifferenceKm !== null
      ? Math.round(((distanceDifferenceKm * rate) / 100) * 1000) / 1000
      : null;

  return {
    currentRouteDistanceKm: Math.round(currentDistanceKm * 100) / 100,
    alternativeRouteDistanceKm: alternativeDistanceKm,
    distanceDifferenceKm,
    etaDifferenceSeconds,
    routeChanges: Number(reroutes) || 0,
    avoidableReroutes,
    hasValidBaseline,
    estimatedFuelDifferenceLitres:
      hasValidBaseline && estimatedFuelDifferenceLitres > 0 ? estimatedFuelDifferenceLitres : null,
  };
}
