import * as ambulanceService from '../services/ambulanceService.js';
import { ok } from '../utils/respond.js';

export async function list(req, res) {
  ok(res, await ambulanceService.listAmbulances(req.context));
}

export async function create(req, res) {
  ok(res, await ambulanceService.createAmbulance(req.context, req.validated.body), 201);
}

export async function update(req, res) {
  ok(res, await ambulanceService.updateAmbulance(req.context, req.validated.params.id, req.validated.body));
}

export async function addLocation(req, res) {
  ok(res, await ambulanceService.addLocation(req.context, req.validated.params.id, req.validated.body));
}
