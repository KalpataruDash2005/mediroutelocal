import { forbidden, unauthenticated } from '../utils/errors.js';

export const authorizeRole =
  (...roles) =>
  (req, _res, next) => {
    if (!req.auth) return next(unauthenticated());
    if (!roles.includes(req.auth.role)) return next(forbidden());
    next();
  };
