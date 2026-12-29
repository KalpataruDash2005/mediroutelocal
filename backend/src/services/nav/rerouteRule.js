// When a driver should be given a different route. Pure, so it can be tested without a router.
export const RECHECK_MS = 30_000;
export const MIN_SAVING_SECONDS = 60;
export const MIN_SAVING_SHARE = 0.1;
export const OFF_ROUTE_M = 50; // plus the fix's own accuracy
export const OFF_ROUTE_FIXES = 2; // one stray fix is not a wrong turn
export const BLOCK_NEAR_M = 30;

/** `currentSeconds` is null when the present route cannot be timed (for example it is blocked). */
export function offerReason({ currentSeconds, bestSeconds, blockedAhead }) {
  if (blockedAhead) return 'blocked_ahead';
  if (currentSeconds === null) return null;
  const saving = currentSeconds - bestSeconds;
  return saving >= Math.max(MIN_SAVING_SECONDS, MIN_SAVING_SHARE * currentSeconds) ? 'faster' : null;
}
