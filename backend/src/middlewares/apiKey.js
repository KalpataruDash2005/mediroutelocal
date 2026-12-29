import * as navigation from '../repositories/postgres/navigation.js';
import { hashKey } from '../services/nav/keys.js';
import { unauthenticated } from '../utils/errors.js';

export async function apiKey(req, _res, next) {
  const key = req.get('x-api-key');
  const client = key && key.length <= 200 ? await navigation.findClientByKeyHash(hashKey(key)) : null;
  if (!client) throw unauthenticated('A valid API key is required in the X-API-Key header.');
  req.navClient = client;
  next();
}
