import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError, unauthenticated } from './errors.js';

const ALGORITHM = 'HS256';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const signAccessToken = ({ userId, tenantId, sessionId }) =>
  jwt.sign({ tid: tenantId, sid: sessionId }, env.JWT_SECRET, {
    algorithm: ALGORITHM,
    subject: userId,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
  });

export function verifyAccessToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, {
      algorithms: [ALGORITHM],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      throw new AppError('TOKEN_EXPIRED', 'The access token has expired.');
    }
    throw unauthenticated('Invalid access token.');
  }
  const { sub, tid, sid, exp } = payload;
  if (typeof exp !== 'number' || ![sub, tid, sid].every((value) => GUID.test(value ?? ''))) {
    throw unauthenticated('Invalid access token.');
  }
  return { userId: sub, tenantId: tid, sessionId: sid };
}

/** High-entropy opaque token (refresh and invite tokens). Only its hash is stored. */
export const randomToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
