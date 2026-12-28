import { env } from '../config/env.js';
import { forbidden } from '../utils/errors.js';

const allowed = new Set(env.CORS_ORIGIN.split(',').map((origin) => origin.trim().replace(/\/$/, '')));

/**
 * CSRF defence for cookie endpoints, on top of SameSite=Strict: a browser-supplied Origin must be one of
 * CORS_ORIGIN (comma separated). Non-browser clients send no Origin and carry no ambient cookie.
 */
export function originCheck(req, _res, next) {
  const origin = req.get('origin');
  if (origin !== undefined && !allowed.has(origin)) return next(forbidden('Request origin is not allowed.'));
  next();
}
