import { resolveSession } from '../services/authService.js';
import { unauthenticated } from '../utils/errors.js';
import { verifyAccessToken } from '../utils/tokens.js';

/** Verifies the bearer token, then loads session and user so revocation applies immediately. */
export async function authenticateJwt(req, _res, next) {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthenticated();
  req.auth = await resolveSession(verifyAccessToken(token));
  next();
}
