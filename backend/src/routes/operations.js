import { Router } from 'express';
import * as ambulanceController from '../controllers/ambulanceController.js';
import * as controller from '../controllers/incidentController.js';
import { authorizePermission } from '../middlewares/authorizePermission.js';
import { authorizeRole } from '../middlewares/authorizeRole.js';
import { validateRequest } from '../middlewares/validateRequest.js';
import * as ambulances from '../validators/ambulances.js';
import * as incidents from '../validators/incidents.js';
import * as receiving from '../validators/receiving.js';
import { authenticated, guard } from './guard.js';

export function operationRoutes() {
  const router = Router();

  router.get('/ambulances', guard('ambulance:read'), ambulanceController.list);
  router.post('/ambulances', guard('ambulance:manage', ambulances.create), ambulanceController.create);
  router.patch('/ambulances/:id', guard('ambulance:manage', ambulances.update), ambulanceController.update);
  router.post(
    '/ambulances/:id/locations',
    guard('ambulance:location', ambulances.location),
    ambulanceController.addLocation,
  );

  router.post('/incidents', guard('incident:create', incidents.create), controller.create);
  router.get('/incidents', guard('incident:read', incidents.list), controller.list);
  router.get('/incidents/:id', guard('incident:read', incidents.byId), controller.get);
  router.get('/incidents/:id/timeline', guard('incident:read', incidents.byId), controller.timeline);
  router.get('/incidents/:id/route', guard('incident:read', incidents.byId), controller.route);
  router.patch(
    '/incidents/:id/ambulance',
    guard('incident:manage', incidents.ambulance),
    controller.assignAmbulance,
  );
  router.put(
    '/incidents/:id/requirements',
    guard('incident:manage', incidents.requirements),
    controller.setRequirements,
  );
  router.post(
    '/incidents/:id/recommendations',
    guard('recommendation:run', incidents.recommendations),
    controller.recommend,
  );
  router.get(
    '/incidents/:id/recommendations/latest',
    guard('recommendation:run', incidents.byId),
    controller.latestRecommendation,
  );
  router.post(
    '/incidents/:id/receiving-requests',
    guard('receiving:request', incidents.receivingRequests),
    controller.sendReceivingRequests,
  );
  router.post(
    '/incidents/:id/destination',
    guard('destination:confirm', incidents.destination),
    controller.confirmDestination,
  );
  router.post('/incidents/:id/arrival', guard('incident:progress', incidents.arrival), controller.arrival);
  router.post(
    '/incidents/:id/arrival/revert',
    guard('incident:progress', incidents.cancel),
    controller.revertArrival,
  );
  router.post(
    '/incidents/:id/patient-on-board',
    guard('incident:progress', incidents.arrival),
    controller.patientOnBoard,
  );
  router.post(
    '/incidents/:id/driver-reports/acknowledge',
    guard('incident:manage', incidents.byId),
    controller.acknowledgeDriverReports,
  );
  router.post('/incidents/:id/handover', guard('incident:progress', incidents.handover), controller.handover);
  router.post('/incidents/:id/cancel', guard('incident:manage', incidents.cancel), controller.cancel);

  router.get(
    '/receiving-requests',
    guard('receiving:read', receiving.list),
    controller.listReceivingRequests,
  );
  // The receiving facility answers itself, or its phone/radio answer is recorded with their name (D19).
  // Both paths exist: the UI amendment names the /medical one.
  router.post(
    ['/receiving-responses', '/medical/receiving-responses'],
    ...authenticated,
    authorizeRole('hospital_operator', 'paramedic', 'tenant_admin'),
    authorizePermission('receiving:respond', 'receiving:record'),
    validateRequest(receiving.respond),
    controller.respondToRequest,
  );
  router.post(
    ['/medical/incidents/:id/driver-reports', '/incidents/:id/driver-reports'],
    guard('incident:progress', incidents.driverReport),
    controller.driverReport,
  );

  router.get('/optimization/runs/:id', guard('incident:read', incidents.byId), controller.optimizationRun);
  return router;
}
