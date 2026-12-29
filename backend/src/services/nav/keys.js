import { createHash, randomBytes } from 'node:crypto';

// Keys are random and long, so a plain hash is enough and allows a direct lookup.
export const hashKey = (key) => createHash('sha256').update(key).digest('hex');
export const newKey = () => `mr_${randomBytes(24).toString('base64url')}`;
