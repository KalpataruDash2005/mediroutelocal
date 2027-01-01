import { forbidden, unauthenticated } from '../utils/errors.js';

/** Passes when the user holds any of the listed permissions. */
export const authorizePermission =
  (...permissions) =>
  (req, _res, next) => {
    if (!req.auth) return next(unauthenticated());
    if (!permissions.some((p) => req.auth.permissions.includes(p))) return next(forbidden());
    next();
  };
