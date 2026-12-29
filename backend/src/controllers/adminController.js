import * as auditService from '../services/auditService.js';
import * as tenantService from '../services/tenantService.js';
import * as userService from '../services/userService.js';
import { ok } from '../utils/respond.js';

export async function listUsers(req, res) {
  ok(res, await userService.listUsers(req.context));
}

export async function inviteUser(req, res) {
  ok(res, await userService.inviteUser(req.context, req.validated.body), 201);
}

export async function reinviteUser(req, res) {
  ok(res, await userService.reinviteUser(req.context, req.validated.params.id));
}

export async function updateUser(req, res) {
  ok(res, await userService.updateUser(req.context, req.validated.params.id, req.validated.body));
}

export async function getTenant(req, res) {
  ok(res, await tenantService.getTenant(req.context));
}

export async function updateTenant(req, res) {
  ok(res, await tenantService.updateTenant(req.context, req.validated.body));
}

export async function listAudit(req, res) {
  ok(res, await auditService.listEvents(req.context, req.validated.query));
}
