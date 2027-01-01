// When a driver should be given a different route. Pure, so it can be tested without a router.
export const RECHECK_MS = 30_000;
export const REROUTE_DELAY_SECONDS = 300; // 5 minutes: avoid rerouting for minor <5 min delays
export const MIN_SAVING_SECONDS = 60;
export const MIN_SAVING_SHARE = 0.1;
export const OFF_ROUTE_M = 50; // plus the fix's own accuracy
export const OFF_ROUTE_FIXES = 2; // one stray fix is not a wrong turn
export const BLOCK_NEAR_M = 30;

/** Classifies ETA deterioration (new - previous, in seconds) into operational severity zones. */
export function etaSeverity(etaDiffSeconds = 0) {
  if (etaDiffSeconds >= 600) return 'emergency';
  if (etaDiffSeconds > 300) return 'critical';
  if (etaDiffSeconds >= 180) return 'warning';
  return 'normal';
}

/** `currentSeconds` is null when the present route cannot be timed (for example it is blocked). */
export function offerReason({
  currentSeconds,
  bestSeconds,
  blockedAhead,
  etaDiffSeconds,
  currentFuelLiters,
  bestFuelLiters,
}) {
  if (blockedAhead) return 'blocked_ahead';
  if (currentSeconds === null) return null;
  // Do not reroute for minor delays under 5 minutes (<= 300s).
  if (etaDiffSeconds !== undefined && etaDiffSeconds <= REROUTE_DELAY_SECONDS) {
    return null;
  }
  const saving = currentSeconds - bestSeconds;
  if (saving < Math.max(MIN_SAVING_SECONDS, MIN_SAVING_SHARE * currentSeconds)) return null;
  // Economic guard: skip detour if it burns >35% more fuel for a <3 min saving.
  if (
    Number.isFinite(currentFuelLiters) &&
    Number.isFinite(bestFuelLiters) &&
    bestFuelLiters > currentFuelLiters * 1.35 &&
    saving < 180
  ) {
    return null;
  }
  return 'faster';
}
