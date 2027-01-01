// Extensible facility metadata. Confirm tenant ownership of the facility in PostgreSQL first.
import { getMongoDb } from '../../config/database/mongodb.js';
import { FACILITY_PROFILES, SCHEMA_VERSION } from '../../models/mongo/index.js';

const PROJECTION = { _id: 0, attributes: 1, equipment: 1, notes: 1, updatedAt: 1, updatedBy: 1 };

export async function findFacilityProfile(tenantId, facilityId) {
  const db = await getMongoDb();
  return db.collection(FACILITY_PROFILES).findOne({ tenantId, facilityId }, { projection: PROJECTION });
}

export async function upsertFacilityProfile(
  tenantId,
  facilityId,
  { attributes, equipment, notes, updatedBy },
) {
  const db = await getMongoDb();
  return db.collection(FACILITY_PROFILES).findOneAndUpdate(
    { tenantId, facilityId },
    {
      $set: {
        schemaVersion: SCHEMA_VERSION,
        attributes,
        equipment,
        notes,
        updatedBy: updatedBy ?? null,
        updatedAt: new Date(),
      },
    },
    { upsert: true, returnDocument: 'after', projection: PROJECTION },
  );
}
