import * as facilityService from '../services/facilityService.js';
import { ok } from '../utils/respond.js';

export async function capabilities(_req, res) {
  ok(res, await facilityService.listCapabilities());
}

export async function list(req, res) {
  ok(res, await facilityService.listFacilities(req.context));
}

export async function get(req, res) {
  ok(res, await facilityService.getFacility(req.context, req.validated.params.id));
}

export async function create(req, res) {
  ok(res, await facilityService.createFacility(req.context, req.validated.body), 201);
}

export async function update(req, res) {
  ok(res, await facilityService.updateFacility(req.context, req.validated.params.id, req.validated.body));
}

export async function reportCapabilities(req, res) {
  ok(res, await facilityService.reportCapabilities(req.context, req.validated.params.id, req.validated.body));
}

export async function reportStatus(req, res) {
  ok(res, await facilityService.reportStatus(req.context, req.validated.params.id, req.validated.body), 201);
}

export async function statusHistory(req, res) {
  ok(res, await facilityService.statusHistory(req.context, req.validated.params.id));
}

export async function getProfile(req, res) {
  ok(res, await facilityService.getProfile(req.context, req.validated.params.id));
}

export async function updateProfile(req, res) {
  ok(res, await facilityService.updateProfile(req.context, req.validated.params.id, req.validated.body));
}
