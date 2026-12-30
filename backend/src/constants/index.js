export const ERROR_STATUS = Object.freeze({
  VALIDATION_ERROR: 400,
  INVALID_INPUT: 400,
  UNAUTHENTICATED: 401,
  TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  NO_ROUTE: 422,
  RATE_LIMITED: 429,
  ROUTING_UNAVAILABLE: 503,
  HOSPITALS_UNAVAILABLE: 503,
  INTERNAL: 500,
});

export const PASSWORD_MIN_BYTES = 8;
export const PASSWORD_MAX_BYTES = 128;
export const LOGIN_MAX_FAILURES = 10;
export const REFRESH_COOKIE = 'mediroute_refresh';
export const REFRESH_COOKIE_PATH = '/v1/auth';

/** Per-window request ceilings; `createApp({ rateLimits })` can override them. */
export const RATE_LIMITS = Object.freeze({
  // One company key carries its whole fleet, and a whole fleet can sit behind one address.
  navClient: { max: 6000, windowSeconds: 60 },
  navAddress: { max: 12000, windowSeconds: 60 },
  auth: { max: 60, windowSeconds: 60 },
  refresh: { max: 120, windowSeconds: 60 },
});
