export const ERROR_STATUS = Object.freeze({
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VERSION_CONFLICT: 409,
  FACILITY_NOT_ELIGIBLE: 422,
  ACCEPTANCE_REQUIRED: 422,
  RATE_LIMITED: 429,
  OPTIMIZER_UNAVAILABLE: 503,
  INTERNAL: 500,
});

export const REFRESH_COOKIE = 'mr_refresh';
export const REFRESH_COOKIE_PATH = '/v1/auth';
export const PASSWORD_MIN_BYTES = 10;
export const PASSWORD_MAX_BYTES = 72; // bcrypt ignores anything beyond this
export const LOGIN_MAX_FAILURES = 5;
export const INVITE_TTL_DAYS = 7;
export const MAX_CANDIDATES = 500; // optimizer limit
/** An older ambulance position is not used to route from. */
export const POSITION_MAX_AGE_MS = 2 * 60 * 1000;
export const DETAIL_VIEW_AUDIT_WINDOW_MS = 15 * 60 * 1000;
export const OUTBOX_MAX_ATTEMPTS = 8;
export const OUTBOX_DEAD_COOLDOWN_SECONDS = 15 * 60;
export const RUN_RECORDED_EVENT = 'optimization_run.recorded';

export const ACTIVE_INCIDENT_STATUSES = Object.freeze([
  'open',
  'awaiting_acceptance',
  'destination_confirmed',
]);

/** Per-window request ceilings; `createApp({ rateLimits })` can override them. */
export const RATE_LIMITS = Object.freeze({
  auth: { max: 20, windowSeconds: 60 },
  refresh: { max: 60, windowSeconds: 60 },
  api: { max: 600, windowSeconds: 60 }, // per signed-in user
  // Ceiling per address: a whole station or hospital can sit behind one.
  apiAddress: { max: 3000, windowSeconds: 60 },
});
