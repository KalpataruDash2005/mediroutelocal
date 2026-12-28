import bcrypt from 'bcrypt';
import { env } from '../config/env.js';
import { PASSWORD_MAX_BYTES, PASSWORD_MIN_BYTES } from '../constants/index.js';

export const passwordByteLength = (password) => Buffer.byteLength(password, 'utf8');

export function isAcceptablePassword(password) {
  const bytes = passwordByteLength(password);
  return bytes >= PASSWORD_MIN_BYTES && bytes <= PASSWORD_MAX_BYTES;
}

export const hashPassword = (password) => bcrypt.hash(password, env.BCRYPT_ROUNDS);

let dummyHash;

/**
 * Always performs one bcrypt comparison, so unknown accounts take about as long as wrong passwords.
 * Over-long passwords never match (bcrypt would silently truncate them).
 */
export async function verifyPassword(password, hash) {
  dummyHash ??= hashPassword('dummy-password-for-timing-only');
  const tooLong = passwordByteLength(password) > PASSWORD_MAX_BYTES;
  const matches = await bcrypt.compare(password, hash || (await dummyHash));
  return Boolean(hash) && !tooLong && matches;
}
