import express, { Router } from 'express';
import { z } from 'zod';
import * as fleetService from '../services/fleetService.js';
import { subscribeFleetEvents } from '../services/fleetEvents.js';
import { resolveSession } from '../services/authService.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { authorizePermission } from '../middlewares/authorizePermission.js';
import { tenantIsolation } from '../middlewares/tenantIsolation.js';
import { unauthenticated } from '../utils/errors.js';
import { ok } from '../utils/respond.js';
import { guard } from './guard.js';

const uuidParam = { params: z.object({ id: z.string().uuid() }) };
const updateVehicleSchema = {
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    displayName: z.string().trim().min(1).max(80).optional(),
    fuelConsumptionLPer100Km: z.number().positive().max(100).optional(),
    status: z.enum(['available', 'assigned', 'out_of_service']).optional(),
    networkStatus: z.enum(['online', 'offline', 'degraded']).optional(),
  }),
};
const tripsQuerySchema = {
  query: z.object({
    status: z.enum(['active', 'ended']).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  }),
};

async function authenticateSse(req, res, next) {
  const headerToken = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  const token = headerToken || queryToken;
  if (!token) return next(unauthenticated());
  req.auth = await resolveSession(verifyAccessToken(token));
  return tenantIsolation(req, res, next);
}

export function fleetRoutes() {
  const router = Router();
  router.use(express.json({ limit: '16kb' }));

  router.get('/overview', ...guard('fleet:read'), async (req, res) => {
    ok(res, await fleetService.getFleetOverview(req.context.tenantId));
  });

  router.get('/stream', authenticateSse, authorizePermission('fleet:read'), (req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ tenantId: req.context.tenantId })}\n\n`);

    const unsubscribe = subscribeFleetEvents(req.context.tenantId, (event) => {
      res.write(`event: fleet\ndata: ${JSON.stringify(event)}\n\n`);
    });
    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  router.get('/ambulances/:id', ...guard('fleet:ambulances:read', uuidParam), async (req, res) => {
    ok(res, await fleetService.getFleetAmbulance(req.context.tenantId, req.validated.params.id));
  });

  router.patch('/ambulances/:id', ...guard('fleet:vehicles:manage', updateVehicleSchema), async (req, res) => {
    ok(
      res,
      await fleetService.updateFleetAmbulance(
        req.context.tenantId,
        req.validated.params.id,
        req.validated.body,
      ),
    );
  });

  router.get('/trips', ...guard('fleet:trips:read', tripsQuerySchema), async (req, res) => {
    ok(res, await fleetService.listFleetTrips(req.context.tenantId, req.validated.query));
  });

  router.get('/incidents', ...guard('fleet:incidents:read'), async (req, res) => {
    ok(res, await fleetService.listFleetIncidents(req.context.tenantId));
  });

  return router;
}
