import { env } from '../config/env.js';
import { withTransaction } from '../config/database/postgres.js';
import { facilities, incidents, reference } from '../repositories/postgres/index.js';
import { facilityProfiles } from '../repositories/mongodb/index.js';
import { facilityCache } from '../repositories/redis/index.js';
import { availabilityOf } from '../utils/availability.js';
import { AppError, conflict, invalid, notFound } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { record } from './auditService.js';
import { auditDestinationRisk } from './destinationRisk.js';

export function presentFacility(f) {
  return {
    id: f.id,
    name: f.name,
    latitude: f.latitude,
    longitude: f.longitude,
    address: f.address,
    contactName: f.contactName,
    contactPhone: f.contactPhone,
    dataOwner: f.dataOwner,
    verifiedAt: f.verifiedAt,
    isSynthetic: f.isSynthetic,
    isActive: f.isActive,
    capabilities: f.capabilities.map(({ code, label, status, source, updatedAt }) => ({
      code,
      label,
      status,
      source,
      updatedAt,
    })),
    availability: availabilityOf(f.latestStatus, env.STATUS_FRESHNESS_MINUTES),
  };
}

/** A hospital operator sees only their own facility; anything else looks like it does not exist. */
async function requireFacility(ctx, facilityId, options, db) {
  if (ctx.role === 'hospital_operator' && ctx.facilityScope !== facilityId) throw notFound('Facility');
  const facility = await facilities.findFacilityById(ctx.tenantId, facilityId, options, db);
  if (!facility) throw notFound('Facility');
  return facility;
}

export const listCapabilities = () => reference.listCapabilities();

/** Display data only, so it may come from the 30 second cache. Safety checks read PostgreSQL. */
export async function listFacilities(ctx) {
  const cached = await facilityCache.getCachedFacilities(ctx.tenantId);
  let { rows } = cached;
  if (!rows) {
    rows = await facilities.listFacilities(ctx.tenantId);
    await facilityCache.setCachedFacilities(ctx.tenantId, cached.version, rows);
  }
  return rows
    .filter((f) => ctx.role !== 'hospital_operator' || f.id === ctx.facilityScope)
    .map(presentFacility);
}

export async function getFacility(ctx, facilityId) {
  return presentFacility(await requireFacility(ctx, facilityId));
}

async function committed(ctx, work) {
  const result = await withTransaction(work);
  await facilityCache.invalidateFacilityCache(ctx.tenantId);
  return presentFacility(result);
}

export function createFacility(ctx, input) {
  return committed(ctx, async (db) => {
    const facility = await facilities.createFacility(ctx.tenantId, input, db);
    await record(ctx, 'facility.created', { targetType: 'facility', targetId: facility.id }, db);
    return facility;
  });
}

export function updateFacility(ctx, facilityId, patch) {
  return committed(ctx, async (db) => {
    await requireFacility(ctx, facilityId, { lock: 'update' }, db);
    const facility = await facilities.updateFacility(ctx.tenantId, facilityId, patch, db);
    await record(
      ctx,
      'facility.updated',
      { targetType: 'facility', targetId: facilityId, details: patch },
      db,
    );
    if (patch.isActive === false) {
      await auditDestinationRisk(ctx, facilityId, () => 'facility_inactive', db);
    }
    return facility;
  });
}

export function reportCapabilities(ctx, facilityId, { capabilities, source }) {
  return committed(ctx, async (db) => {
    const current = await requireFacility(ctx, facilityId, { lock: 'update' }, db);
    const catalog = new Set((await reference.listCapabilities(db)).map((c) => c.code));
    const unknown = capabilities.filter((c) => !catalog.has(c.code)).map((c) => c.code);
    if (unknown.length) throw invalid(`Unknown capability: ${unknown.join(', ')}`);
    const seen = new Map(current.capabilities.map((c) => [c.code, c.updatedAt.getTime()]));
    const changed = capabilities.filter(
      (c) =>
        c.expectedUpdatedAt !== undefined &&
        (c.expectedUpdatedAt === null ? null : Date.parse(c.expectedUpdatedAt)) !== (seen.get(c.code) ?? null),
    );
    if (changed.length) {
      throw conflict(
        `Someone else reported ${changed.map((c) => c.code).join(', ')} since you opened this hospital. Cancel and open it again.`,
      );
    }
    const reports = capabilities.map(({ code, status }) => ({ code, status }));
    await facilities.upsertFacilityCapabilities(
      ctx.tenantId,
      facilityId,
      reports,
      { source, verifiedBy: ctx.userId },
      db,
    );
    await record(
      ctx,
      'facility.capabilities_reported',
      { targetType: 'facility', targetId: facilityId, details: { capabilities: reports, source } },
      db,
    );
    const lost = new Set(capabilities.filter((c) => c.status !== 'available').map((c) => c.code));
    await auditDestinationRisk(
      ctx,
      facilityId,
      async (incident) =>
        (await incidents.listRequirements(ctx.tenantId, incident.id, db)).some((r) => lost.has(r.code))
          ? 'capability_unavailable'
          : null,
      db,
    );
    return facilities.findFacilityById(ctx.tenantId, facilityId, undefined, db);
  });
}

export function reportStatus(ctx, facilityId, { status, source, note, openBays }) {
  return committed(ctx, async (db) => {
    await requireFacility(ctx, facilityId, { lock: 'update' }, db);
    const report = await facilities.createStatusReport(
      { tenantId: ctx.tenantId, facilityId, status, source, note, openBays, reportedBy: ctx.userId },
      db,
    );
    await record(
      ctx,
      'facility.status_reported',
      {
        targetType: 'facility',
        targetId: facilityId,
        details: { status, source, openBays, reportId: report.id },
      },
      db,
    );
    if (status === 'not_accepting') {
      await auditDestinationRisk(ctx, facilityId, () => 'not_accepting', db);
    }
    return facilities.findFacilityById(ctx.tenantId, facilityId, undefined, db);
  });
}

export async function statusHistory(ctx, facilityId) {
  await requireFacility(ctx, facilityId);
  const history = await facilities.listStatusHistory(ctx.tenantId, facilityId);
  return history.map(({ id, status, source, note, openBays, reportedBy, reportedAt }) => ({
    id,
    status,
    source,
    note,
    openBays,
    reportedBy,
    reportedAt,
  }));
}

const presentProfile = (profile) => ({
  attributes: profile?.attributes ?? {},
  equipment: profile?.equipment ?? [],
  notes: profile?.notes ?? '',
  updatedAt: profile?.updatedAt ?? null,
});

async function documentStore(requestId, work) {
  try {
    return await work();
  } catch (error) {
    // PostgreSQL errors carry a `severity`; anything else here is the document store.
    if (error instanceof AppError || error.severity) throw error;
    logger.error('document store unavailable', { requestId, error: error.message });
    throw new AppError('INTERNAL', 'Facility profiles are temporarily unavailable.', { status: 503 });
  }
}

export async function getProfile(ctx, facilityId) {
  await requireFacility(ctx, facilityId); // tenant ownership is established in PostgreSQL first
  return documentStore(ctx.requestId, async () =>
    presentProfile(await facilityProfiles.findFacilityProfile(ctx.tenantId, facilityId)),
  );
}

export async function updateProfile(ctx, facilityId, input) {
  await requireFacility(ctx, facilityId);
  return documentStore(ctx.requestId, () =>
    withTransaction(async (db) => {
      // Audit first: if the document write fails the event rolls back with it.
      await record(ctx, 'facility.profile_updated', { targetType: 'facility', targetId: facilityId }, db);
      const saved = await facilityProfiles.upsertFacilityProfile(ctx.tenantId, facilityId, {
        ...input,
        updatedBy: ctx.userId,
      });
      return presentProfile(saved);
    }),
  );
}
