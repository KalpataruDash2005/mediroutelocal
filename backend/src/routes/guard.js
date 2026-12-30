import { authenticateJwt } from '../middlewares/authenticateJwt.js';
import { authorizePermission } from '../middlewares/authorizePermission.js';
import { tenantIsolation } from '../middlewares/tenantIsolation.js';
import { validateRequest } from '../middlewares/validateRequest.js';

export const authenticated = [authenticateJwt, tenantIsolation];

/** Middleware chain of a protected route. */
export const guard = (permission, schemas) => [
  ...authenticated,
  ...(permission ? [authorizePermission(permission)] : []),
  validateRequest(schemas),
];
