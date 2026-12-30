import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { PASSWORD_MAX_BYTES, PASSWORD_MIN_BYTES } from '../constants/index.js';

const scryptAsync = promisify(scrypt);
const KEY_LEN = 64;

export const passwordByteLength = (password) => Buffer.byteLength(password, 'utf8');

export function isAcceptablePassword(password) {
  const bytes = passwordByteLength(password);
  return bytes >= PASSWORD_MIN_BYTES && bytes <= PASSWORD_MAX_BYTES;
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, KEY_LEN);
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

let dummyHash;

/** Always performs one scrypt comparison so unknown accounts take about as long as wrong passwords. */
export async function verifyPassword(password, hash) {
  dummyHash ??= await hashPassword('dummy-password-for-timing-only');
  const target = hash || dummyHash;
  const tooLong = passwordByteLength(password) > PASSWORD_MAX_BYTES;
  const parts = target.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  const expected = Buffer.from(hexKey, 'hex');
  const derived = await scryptAsync(password ?? '', salt, expected.length);
  const matches = expected.length === derived.length && timingSafeEqual(expected, derived);
  return Boolean(hash) && !tooLong && matches;
}
