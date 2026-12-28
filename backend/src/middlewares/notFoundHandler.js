import { notFound } from '../utils/errors.js';

export function notFoundHandler(_req, _res, next) {
  next(notFound('Route'));
}
