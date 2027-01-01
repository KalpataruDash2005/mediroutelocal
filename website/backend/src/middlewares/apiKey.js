import * as navigation from '../repositories/postgres/navigation.js';
import { hashKey, newKey } from '../services/nav/keys.js';
import { unauthenticated } from '../utils/errors.js';

let defaultDriverCache = null;

async function getDefaultDriverClient() {
  if (defaultDriverCache) return defaultDriverCache;
  let client = await navigation.findDefaultDriverClient();
  if (!client) {
    client = await navigation.insertClient({
      name: 'Public Driver',
      keyHash: hashKey(newKey()),
      role: 'driver',
    });
  }
  defaultDriverCache = client;
  return client;
}

export async function apiKey(req, _res, next) {
  const key = req.get('x-api-key')?.trim();
  if (!key) {
    req.navClient = await getDefaultDriverClient();
    return next();
  }
  const client = key.length <= 200 ? await navigation.findClientByKeyHash(hashKey(key)) : null;
  if (!client) throw unauthenticated('Invalid credential.');
  req.navClient = client;
  next();
}
