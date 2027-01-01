import express, { Router } from 'express';
import { navOrJwtAuth } from '../middlewares/navOrJwtAuth.js';
import { rateLimiter } from '../middlewares/rateLimiter.js';
import { validateRequest } from '../middlewares/validateRequest.js';
import * as navigationRepo from '../repositories/postgres/navigation.js';
import * as vehiclesRepo from '../repositories/postgres/vehicles.js';
import { hashKey, newKey } from '../services/nav/keys.js';
import { findHospitals } from '../services/nav/hospitals.js';
import * as tomtom from '../services/nav/tomtomClient.js';
import * as trips from '../services/nav/tripService.js';
import { conflict, forbidden, invalid, notFound, unauthenticated } from '../utils/errors.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import * as schemas from '../validators/navigation.js';

const ADMIN_EMAIL = (process.env.SUPERADMIN_EMAIL || (process.env.NODE_ENV === 'production' ? '' : 'admin@mediroute.local')).toLowerCase();
const ADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD || (process.env.NODE_ENV === 'production' ? '' : 'MediRoute@2026');

export function navigationRoutes(limits) {
  const router = Router();
  router.use(rateLimiter({ scope: 'nav-address', ...limits.navAddress }));
  router.get('/track/:token', async (req, res) => {
    res.json({ data: await trips.getSharedTrip(req.params.token) });
  });
  router.post('/admin-login', express.json({ limit: '4kb' }), async (req, res) => {
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      throw unauthenticated('Legacy admin login is disabled until SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD are configured.');
    }
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    if (email !== ADMIN_EMAIL || password !== ADMIN_PASSWORD) {
      throw unauthenticated('Invalid superadmin email or password.');
    }
    const token = newKey();
    const client = await navigationRepo.upsertAdminKey({ name: 'MediRoute Owner', keyHash: hashKey(token) });
    res.json({ data: { token, role: 'admin', name: client.name } });
  });
  router.use(express.json({ limit: '10kb' }), navOrJwtAuth);
  router.use(rateLimiter({ scope: 'nav-client', ...limits.navClient, keyOf: (req) => req.navClient.id }));

  const requireRbac = (...permissions) => (req, _res, next) => {
    if (!req.auth) return next(); // X-API-Key clients do not carry req.auth
    const userPerms = req.auth.permissions ?? [];
    if (permissions.some((p) => userPerms.includes(p))) return next();
    return next(forbidden('You do not have permission to perform this action.'));
  };

  const handle = (method, path, schema, work, status = 200, perms = null) => {
    const chain = perms ? [requireRbac(...perms), validateRequest(schema)] : [validateRequest(schema)];
    router[method](path, ...chain, async (req, res) => {
      res.status(status).json({
        data: await work(req.navClient.id, req.validated, req.navClient, req.context ?? null),
      });
    });
  };

  handle('get', '/hospitals', schemas.hospitals, (_client, { query }) => findHospitals(query), 200, [
    'facility:read',
    'driver:route:navigate',
  ]);
  router.get('/me', (req, res) => {
    res.json({
      data: {
        id: req.navClient.id,
        name: req.navClient.name,
        role: req.context?.role ?? req.navClient.role ?? 'driver',
      },
    });
  });
  router.get('/stats', requireRbac('fleet:analytics:read', 'fleet:read'), async (req, res) => {
    if (req.context?.role === 'DRIVER') {
      throw forbidden('Drivers cannot access organization fleet statistics.');
    }
    res.json({ data: await trips.getStats(req.navClient.id) });
  });
  router.get('/trips', requireRbac('fleet:trips:read', 'fleet:read'), async (req, res) => {
    const isAdmin =
      req.navClient.role === 'admin' ||
      req.context?.role === 'SUPERADMIN' ||
      req.context?.role === 'SUPER_ADMIN' ||
      req.context?.role === 'ORGANIZATION_ADMIN' ||
      req.context?.role === 'tenant_admin';
    if (!isAdmin) {
      throw forbidden('Superadmin access is required to view fleet trips.');
    }
    res.json({ data: await trips.listTrips(null, req.context ?? null) });
  });

  // --- Driver Account, Vehicle Registration & ELD Duty Logbook ---
  router.post('/drivers/register', async (req, res) => {
    const name = String(req.body?.name ?? '').trim();
    const phone = String(req.body?.phone ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase() || null;
    const password = String(req.body?.password ?? '');
    if (!name || !phone || password.length < 4) {
      throw invalid('Name, phone/ID, and password (min 4 chars) are required.');
    }
    const existing = await vehiclesRepo.findDriverByPhone(phone);
    if (existing) throw conflict('A driver with this phone/ID is already registered.');
    const driver = await vehiclesRepo.createDriver({
      name,
      phone,
      email,
      passwordHash: await hashPassword(password),
    });
    res.status(201).json({ data: { driver, vehicles: [] } });
  });

  router.post('/drivers/login', async (req, res) => {
    const phone = String(req.body?.phone ?? '').trim();
    const password = String(req.body?.password ?? '');
    const driver = await vehiclesRepo.findDriverByPhone(phone);
    const ok = await verifyPassword(password, driver?.passwordHash);
    if (!driver || !ok) throw unauthenticated('Invalid phone/ID or password.');
    const vehicles = await vehiclesRepo.listVehicles(driver.id);
    res.json({
      data: {
        driver: { id: driver.id, name: driver.name, phone: driver.phone, email: driver.email ?? null },
        vehicles,
      },
    });
  });

  router.post('/drivers/session', async (req, res) => {
    const email = String(req.body?.email ?? req.auth?.email ?? '').trim().toLowerCase() || null;
    const phone = String(req.body?.phone ?? req.auth?.phone ?? email ?? '').trim();
    const name = String(req.body?.name ?? req.auth?.fullName ?? email ?? 'Driver').trim();
    if (!phone && !email) {
      throw invalid('Driver phone or email is required to start logbook session.');
    }
    let driver = (phone ? await vehiclesRepo.findDriverByPhone(phone) : null) ||
      (email ? await vehiclesRepo.findDriverByEmail(email) : null);
    if (!driver) {
      driver = await vehiclesRepo.createDriver({
        name,
        phone: phone || email,
        email,
        passwordHash: await hashPassword(newKey()),
      });
    }
    const vehicles = await vehiclesRepo.listVehicles(driver.id);
    res.json({
      data: {
        driver: { id: driver.id, name: driver.name, phone: driver.phone, email: driver.email ?? email },
        vehicles,
      },
    });
  });

  router.get('/vehicles/summary', requireRbac('fleet:read', 'fleet:ambulances:read'), async (req, res) => {
    const isAdmin =
      req.navClient.role === 'admin' ||
      req.context?.role === 'SUPERADMIN' ||
      req.context?.role === 'SUPER_ADMIN' ||
      req.context?.role === 'ORGANIZATION_ADMIN' ||
      req.context?.role === 'tenant_admin';
    if (!isAdmin) {
      throw forbidden('Superadmin access is required.');
    }
    res.json({ data: await vehiclesRepo.getFleetSummary() });
  });

  router.get('/vehicles', async (req, res) => {
    const driverId = typeof req.query?.driverId === 'string' && req.query.driverId.trim() ? req.query.driverId.trim() : null;
    const isAdmin =
      req.navClient.role === 'admin' ||
      req.context?.role === 'SUPERADMIN' ||
      req.context?.role === 'SUPER_ADMIN' ||
      req.context?.role === 'ORGANIZATION_ADMIN' ||
      req.context?.role === 'tenant_admin';
    if (!driverId && !isAdmin) {
      throw forbidden('Driver ID or Superadmin access is required.');
    }
    res.json({ data: await vehiclesRepo.listVehicles(driverId) });
  });

  router.post('/vehicles', async (req, res) => {
    const callSign = String(req.body?.callSign ?? '').trim();
    const vehicleType = String(req.body?.vehicleType ?? 'ambulance').trim();
    const driverId = typeof req.body?.driverId === 'string' && req.body.driverId.trim() ? req.body.driverId.trim() : null;
    if (!callSign) throw invalid('Vehicle registration / call sign is required.');
    const vehicle = await vehiclesRepo.createVehicle({ driverId, callSign, vehicleType });
    res.status(201).json({ data: vehicle });
  });

  router.post('/vehicles/:id/duty', async (req, res) => {
    const existing = await vehiclesRepo.findVehicleById(req.params.id);
    if (!existing) throw notFound('Vehicle');
    const enabled = Boolean(req.body?.enabled);
    const updated = await vehiclesRepo.setVehicleDuty(req.params.id, enabled);
    res.json({ data: updated });
  });

  router.post('/vehicles/:id/location', async (req, res) => {
    const existing = await vehiclesRepo.findVehicleById(req.params.id);
    if (!existing) throw notFound('Vehicle');
    if (!existing.dutyEnabled) {
      throw conflict('Vehicle logbook is Off Duty. Enable vehicle before recording vehicle GPS.');
    }
    const latitude = Number(req.body?.latitude);
    const longitude = Number(req.body?.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      throw invalid('Valid latitude and longitude are required.');
    }
    const updated = await vehiclesRepo.recordVehicleLocation(req.params.id, {
      latitude,
      longitude,
      accuracy: req.body?.accuracy != null ? Number(req.body.accuracy) : null,
      speedKph: req.body?.speedKph != null ? Number(req.body.speedKph) : null,
    });
    res.json({ data: updated });
  });
  handle('post', '/route', schemas.route, (_client, { body }) => trips.planRoute(body), 200, [
    'driver:route:navigate',
    'fleet:trips:read',
  ]);
  handle('post', '/trips', schemas.route, (client, { body }, _nc, ctx) => trips.startTrip(client, body, ctx), 201, [
    'driver:trip:own',
    'fleet:trips:read',
  ]);
  handle(
    'get',
    '/trips/:id',
    schemas.byId,
    (client, { params }, _nc, ctx) => trips.getTrip(client, params.id, ctx),
    200,
    ['driver:trip:own', 'fleet:trips:read'],
  );
  handle(
    'post',
    '/trips/:id/positions',
    schemas.position,
    (_id, { params, body }, client, ctx) => trips.addPosition(client, params.id, body, ctx),
    200,
    ['driver:trip:own', 'ambulance:location'],
  );
  handle(
    'post',
    '/trips/:id/accept',
    schemas.accept,
    (client, { params, body }, _nc, ctx) => trips.acceptOffer(client, params.id, body.offerId, ctx),
    200,
    ['driver:trip:own'],
  );
  handle('post', '/trips/:id/end', schemas.endTrip, async (_id, { params, body }, client, ctx) => {
    const trip = await trips.getTrip(client, params.id, ctx).catch(() => null);
    const ended = await trips.endTrip(client, params.id, ctx);
    const vehicleId = typeof body?.vehicleId === 'string' && body.vehicleId.trim() ? body.vehicleId.trim() : null;
    if (vehicleId && trip?.route) {
      const opt = trip.route.optimization;
      await vehiclesRepo
        .recordVehicleTripCompletion(vehicleId, {
          distanceKm: trip.route.distanceKm ?? 0,
          durationSeconds: trip.route.durationSeconds ?? 0,
          fuelLiters: opt?.fuelLiters ?? (trip.route.distanceKm ? trip.route.distanceKm / 7.5 : 0),
          co2Kg: opt?.co2Kg ?? (trip.route.distanceKm ? (trip.route.distanceKm / 7.5) * 2.68 : 0),
        })
        .catch(() => {});
    }
    return ended;
  });
  handle('post', '/trips/:id/share', schemas.byId, (client, { params }) => trips.shareTrip(client, params.id));
  handle('post', '/reports', schemas.report, (client, { body }, _nc, ctx) => trips.addReport(client, body, ctx), 201);
  handle('get', '/traffic', schemas.reportArea, (_client, { query }) => trips.listTraffic(query));
  handle('get', '/incidents', schemas.reportArea, (_client, { query }) => tomtom.incidents(query));
  router.get('/traffic/tiles/:z/:x/:y.png', async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    if (![z, x, y].every((n) => Number.isInteger(n) && n >= 0) || z > 22) return res.status(400).end();
    const tile = await tomtom.flowTile(z, x, y);
    if (!tile) return res.status(204).end();
    res.set('Cache-Control', 'public, max-age=30').type('image/png').send(tile);
  });
  handle('get', '/reports', schemas.reportArea, (_client, { query }) => trips.listReports(query));
  handle('delete', '/reports/:id', schemas.byId, (client, { params }) => trips.removeReport(client, params.id));

  const signalCache = new Map();
  router.get('/signals', async (req, res) => {
    const south = Number(req.query?.south ?? 22.22);
    const west = Number(req.query?.west ?? 73.10);
    const north = Number(req.query?.north ?? 22.39);
    const east = Number(req.query?.east ?? 73.28);
    if (![south, west, north, east].every(Number.isFinite) || north <= south || east <= west) {
      throw invalid('Valid bounding box coordinates are required.');
    }
    const key = [south, west, north, east].map((n) => n.toFixed(2)).join(':');
    const cached = signalCache.get(key);
    if (cached && Date.now() - cached.at < 30 * 60 * 1000) {
      return res.json({ data: cached.data });
    }
    const query = `[out:json][timeout:10];(node["highway"="traffic_signals"](${south},${west},${north},${east});node["crossing"="traffic_signals"](${south},${west},${north},${east}););out body;`;
    try {
      const resp = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'MediRoute/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) throw new Error(`Overpass HTTP ${resp.status}`);
      const json = await resp.json();
      const signals = (json.elements ?? []).slice(0, 120).map((el) => ({
        id: String(el.id),
        latitude: el.lat,
        longitude: el.lon,
        name: el.tags?.name || el.tags?.['name:en'] || 'Traffic Signal Junction',
        status: 'unverified_phase',
        statusLabel: 'OSM Signal Junction (live red/green phase not broadcast)',
      }));
      const data = { signals, livePhaseAvailable: false, count: signals.length };
      signalCache.set(key, { at: Date.now(), data });
      res.json({ data });
    } catch {
      res.json({ data: { signals: cached?.data?.signals ?? [], livePhaseAvailable: false, count: 0 } });
    }
  });
  return router;
}
