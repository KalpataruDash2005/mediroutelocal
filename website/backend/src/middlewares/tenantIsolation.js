import { forbidden, unauthenticated } from '../utils/errors.js';

/**
 * Builds the only request scope services accept. Tenant, actor and record restrictions come from the
 * authenticated user, never from the request.
 */
export function tenantIsolation(req, _res, next) {
  const auth = req.auth;
  if (!auth) return next(unauthenticated());
  if (auth.tenantStatus !== 'active') return next(forbidden('This organization is suspended.'));
  req.context = Object.freeze({
    tenantId: auth.tenantId,
    userId: auth.userId,
    role: auth.role,
    permissions: auth.permissions,
    // Record-level restrictions; null means "not restricted".
    facilityScope: auth.role === 'hospital_operator' ? auth.facilityId : null,
    ambulanceScope:
      auth.role === 'DRIVER' || auth.role === 'ambulance_operator' ? auth.ambulanceId : null,
    driverScope: auth.role === 'DRIVER' ? auth.userId : null,
    requestId: req.id,
  });
  next();
}
