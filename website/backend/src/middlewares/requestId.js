import { randomUUID } from 'node:crypto';

const ACCEPTABLE = /^[A-Za-z0-9-]{8,64}$/;

export function requestId(req, res, next) {
  const supplied = req.get('x-request-id');
  req.id = supplied && ACCEPTABLE.test(supplied) ? supplied : randomUUID();
  res.set('X-Request-Id', req.id);
  next();
}
