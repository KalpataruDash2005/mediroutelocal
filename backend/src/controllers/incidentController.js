import * as destinationService from '../services/destinationService.js';
import * as incidentService from '../services/incidentService.js';
import * as receivingService from '../services/receivingService.js';
import * as recommendationService from '../services/recommendationService.js';
import * as routeService from '../services/routeService.js';
import { ok } from '../utils/respond.js';

/** Handler for `(context, incidentId, body)` services. */
const onIncident =
  (service, status = 200) =>
  async (req, res) => {
    ok(res, await service(req.context, req.validated.params.id, req.validated.body), status);
  };

export async function create(req, res) {
  const { created, incident } = await incidentService.createIncident(
    req.context,
    req.validated.body,
    req.validated.headers['idempotency-key'],
  );
  ok(res, incident, created ? 201 : 200);
}

export async function list(req, res) {
  ok(res, await incidentService.listIncidents(req.context, req.validated.query));
}

export const get = onIncident(incidentService.getIncident);
export const route = onIncident(routeService.routeToDestination);
export const timeline = onIncident(incidentService.timeline);
export const assignAmbulance = onIncident(incidentService.assignAmbulance);
export const setRequirements = onIncident(incidentService.setRequirements);
export const recommend = onIncident(recommendationService.recommend);
export const latestRecommendation = onIncident(recommendationService.latest);
export const sendReceivingRequests = onIncident(receivingService.sendRequests, 201);
export const confirmDestination = onIncident(destinationService.confirmDestination);
export const arrival = onIncident(incidentService.recordArrival);
export const handover = onIncident(incidentService.recordHandover);
export const patientOnBoard = onIncident(incidentService.recordPatientOnBoard);
export const revertArrival = onIncident(incidentService.revertArrival);
export const acknowledgeDriverReports = onIncident(incidentService.acknowledgeDriverReports);
export const cancel = onIncident(incidentService.cancelIncident);
export const driverReport = onIncident(incidentService.recordDriverReport);

export async function listReceivingRequests(req, res) {
  ok(res, await receivingService.listRequests(req.context, req.validated.query));
}

export async function respondToRequest(req, res) {
  ok(res, await receivingService.respond(req.context, req.validated.body));
}

export async function optimizationRun(req, res) {
  ok(res, await recommendationService.getRun(req.context, req.validated.params.id));
}
