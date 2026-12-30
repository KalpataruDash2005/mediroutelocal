import express, { Router } from 'express';
import { z } from 'zod';
import * as fleetService from '../services/fleetService.js';
import { ok } from '../utils/respond.js';
import { guard } from './guard.js';

const gpsSchema = {
  body: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().min(0).max(5000).optional(),
    speedKph: z.number().min(0).max(300).optional(),
    heading: z.number().min(0).max(360).optional(),
    source: z.enum(['gps', 'manual', 'simulated']).optional(),
  }),
};

const networkSchema = {
  body: z.object({
    networkStatus: z.enum(['online', 'degraded', 'offline']),
  }),
};

export function driverRoutes() {
  const router = Router();
  router.use(express.json({ limit: '16kb' }));

  router.get('/dashboard', ...guard('driver:dashboard'), async (req, res) => {
    ok(res, await fleetService.getDriverDashboard(req.context));
  });

  router.post('/gps', ...guard('ambulance:location', gpsSchema), async (req, res) => {
    ok(res, await fleetService.recordDriverGps(req.context, req.validated.body));
  });

  router.post('/network', ...guard('driver:dashboard', networkSchema), async (req, res) => {
    ok(res, await fleetService.updateDriverNetwork(req.context, req.validated.body.networkStatus));
  });

  router.get('/trips', ...guard('driver:trip:own'), async (req, res) => {
    ok(res, await fleetService.listDriverTrips(req.context));
  });

  return router;
}
