import { rateLimit } from '../repositories/redis/index.js';
import { AppError } from '../utils/errors.js';
import { verifyAccessToken } from '../utils/tokens.js';

/** The signed-in user where the token verifies, so users behind one address are counted apart. */
export function callerKey(req) {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  if (scheme === 'Bearer' && token) {
    try {
      return `user:${verifyAccessToken(token).userId}`;
    } catch {
      // Invalid or expired: counted against the address.
    }
  }
  return `ip:${req.ip}`;
}

/** Fixed-window limiter. The repository falls back to process memory while Redis is down. */
export function rateLimiter({ scope, max, windowSeconds, keyOf = (req) => req.ip }) {
  return async (req, res, next) => {
    const { count, resetSeconds } = await rateLimit.hitRateLimit(scope, keyOf(req), windowSeconds);
    if (count > max) {
      res.set('Retry-After', String(Math.max(resetSeconds, 1)));
      throw new AppError('RATE_LIMITED', 'Too many requests. Try again shortly.');
    }
    next();
  };
}
