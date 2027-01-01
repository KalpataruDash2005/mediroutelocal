import { withTransaction } from '../config/database/postgres.js';
import { ambulances } from '../repositories/postgres/index.js';
import { conflict, notFound } from '../utils/errors.js';
import { record } from './auditService.js';

const present = ({ id, callSign, vehicleType, status, isSynthetic, location }) => ({
  id,
  callSign,
  vehicleType,
  status,
  isSynthetic,
  location,
});

export async function listAmbulances(ctx) {
  const scope = { ambulanceId: ctx.ambulanceScope ?? undefined };
  return (await ambulances.listAmbulances(ctx.tenantId, scope)).map(present);
}

async function requireAmbulance(ctx, ambulanceId, db) {
  if (ctx.ambulanceScope && ctx.ambulanceScope !== ambulanceId) throw notFound('Ambulance');
  const ambulance = await ambulances.findAmbulanceById(ctx.tenantId, ambulanceId, { lock: 'update' }, db);
  if (!ambulance) throw notFound('Ambulance');
  return ambulance;
}

export async function createAmbulance(ctx, input) {
  try {
    return await withTransaction(async (db) => {
      const ambulance = await ambulances.createAmbulance(ctx.tenantId, input, db);
      await record(ctx, 'ambulance.created', { targetType: 'ambulance', targetId: ambulance.id }, db);
      return present(ambulance);
    });
  } catch (error) {
    if (error.code === '23505') throw conflict('An ambulance with this call sign already exists.');
    throw error;
  }
}

export function updateAmbulance(ctx, ambulanceId, patch) {
  return withTransaction(async (db) => {
    const current = await requireAmbulance(ctx, ambulanceId, db);
    if (patch.status && current.status === 'assigned') {
      throw conflict('The ambulance is assigned to an active incident.');
    }
    const ambulance = await ambulances.updateAmbulance(ctx.tenantId, ambulanceId, patch, db);
    await record(
      ctx,
      'ambulance.updated',
      { targetType: 'ambulance', targetId: ambulanceId, details: patch },
      db,
    );
    return present(ambulance);
  });
}

export function addLocation(ctx, ambulanceId, location) {
  return withTransaction(async (db) => {
    await requireAmbulance(ctx, ambulanceId, db);
    await ambulances.addAmbulanceLocation(
      { ...location, tenantId: ctx.tenantId, ambulanceId, recordedBy: ctx.userId },
      db,
    );
    await record(
      ctx,
      'ambulance.location_recorded',
      { targetType: 'ambulance', targetId: ambulanceId, details: { source: location.source } },
      db,
    );
    return present(await ambulances.findAmbulanceById(ctx.tenantId, ambulanceId, undefined, db));
  });
}
