import { Router } from 'express';
import * as controller from '../controllers/facilityController.js';
import * as schemas from '../validators/facilities.js';
import { guard } from './guard.js';

export function medicalRoutes() {
  const router = Router();
  const read = (s) => guard('facility:read', s);
  const manage = (s) => guard('facility:manage', s);
  const report = (s) => guard('facility:report', s);

  router.get('/capabilities', read(), controller.capabilities);
  router.get('/facilities', read(), controller.list);
  router.post('/facilities', manage(schemas.create), controller.create);
  router.get('/facilities/:id', read(schemas.byId), controller.get);
  router.patch('/facilities/:id', manage(schemas.update), controller.update);
  router.put('/facilities/:id/capabilities', report(schemas.capabilities), controller.reportCapabilities);
  router.post('/facilities/:id/status', report(schemas.status), controller.reportStatus);
  router.get('/facilities/:id/status-history', read(schemas.byId), controller.statusHistory);
  router.get('/facilities/:id/profile', read(schemas.byId), controller.getProfile);
  router.put('/facilities/:id/profile', report(schemas.profile), controller.updateProfile);
  return router;
}
