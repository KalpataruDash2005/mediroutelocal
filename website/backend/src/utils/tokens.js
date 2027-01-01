import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError, unauthenticated } from './errors.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADER_B64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

function signHmac(input) {
  return createHmac('sha256', env.JWT_SECRET).update(input).digest('base64url');
}

export function signAccessToken({ userId, tenantId, sessionId }) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: userId,
    tid: tenantId,
    sid: sessionId,
    iss: env.JWT_ISSUER,
    aud: env.JWT_AUDIENCE,
    iat: now,
    exp: now + env.ACCESS_TOKEN_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${HEADER_B64}.${body}`;
  return `${signingInput}.${signHmac(signingInput)}`;
}

export function verifyAccessToken(token) {
  if (typeof token !== 'string') throw unauthenticated('Invalid access token.');
  const parts = token.split('.');
  if (parts.length !== 3) throw unauthenticated('Invalid access token.');
  const [headerB64, bodyB64, sigB64] = parts;
  const expectedSig = signHmac(`${headerB64}.${bodyB64}`);
  const actualBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    throw unauthenticated('Invalid access token.');
  }

  let payload;
  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    if (header.alg !== 'HS256') throw new Error('bad alg');
    payload = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8'));
  } catch {
    throw unauthenticated('Invalid access token.');
  }

  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== env.JWT_ISSUER || payload.aud !== env.JWT_AUDIENCE) {
    throw unauthenticated('Invalid access token.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= now) {
    throw new AppError('TOKEN_EXPIRED', 'The access token has expired.');
  }
  const { sub, tid, sid } = payload;
  if (![sub, tid, sid].every((value) => GUID.test(value ?? ''))) {
    throw unauthenticated('Invalid access token.');
  }
  return { userId: sub, tenantId: tid, sessionId: sid };
}

/** High-entropy opaque token (refresh and invite tokens). Only its hash is stored. */
export const randomToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
