import { Router } from 'express';
import * as controller from '../controllers/adminController.js';
import * as schemas from '../validators/users.js';
import { guard } from './guard.js';

export function adminRoutes() {
  const router = Router();
  router.get('/users', guard('user:manage'), controller.listUsers);
  router.post('/users/invite', guard('user:manage', schemas.invite), controller.inviteUser);
  router.post('/users/:id/reinvite', guard('user:manage', schemas.byId), controller.reinviteUser);
  router.patch('/users/:id', guard('user:manage', schemas.update), controller.updateUser);
  router.get('/tenant', guard(), controller.getTenant);
  router.patch('/tenant', guard('tenant:manage', schemas.updateTenant), controller.updateTenant);
  router.get('/audit', guard('audit:read', schemas.auditQuery), controller.listAudit);
  return router;
}
