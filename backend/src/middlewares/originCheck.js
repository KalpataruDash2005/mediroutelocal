import { env } from '../config/env.js';
import { forbidden } from '../utils/errors.js';

const allowed = new Set(env.CORS_ORIGIN.split(',').map((origin) => origin.trim().replace(/\/$/, '')));

function isAllowedOrigin(origin, req) {
  const normalized = origin.trim().replace(/\/$/, '');
  if (allowed.has(normalized)) return true;
  try {
    const parsed = new URL(normalized);
    const reqHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    if (reqHost && parsed.host === reqHost) return true;
    if (parsed.protocol === 'https:' && (parsed.hostname.endsWith('.trycloudflare.com') || parsed.hostname.endsWith('.lhr.life'))) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * CSRF defence for cookie endpoints, on top of SameSite=Strict: a browser-supplied Origin must be one of
 * CORS_ORIGIN (comma separated), same-host via reverse proxy, or an authorized HTTPS tunnel.
 */
export function originCheck(req, _res, next) {
  const origin = req.get('origin');
  if (origin !== undefined && !isAllowedOrigin(origin, req)) {
    return next(forbidden('Request origin is not allowed.'));
  }
  next();
}
