import { getMongoDb } from '../../config/database/mongodb.js';
import { RUN_DOCUMENTS, SCHEMA_VERSION } from '../../models/mongo/index.js';

const collection = async () => (await getMongoDb()).collection(RUN_DOCUMENTS);
const shape = (doc) => {
  if (!doc) return null;
  const { _id: runId, ...rest } = doc;
  return { runId, ...rest };
};

/** Idempotent by `_id = runId`: retries never duplicate or overwrite another tenant's document. */
export async function upsertRunDocument({ runId, tenantId, incidentId, request, response, createdAt }) {
  const documents = await collection();
  await documents.updateOne(
    { _id: runId, tenantId },
    {
      $set: { incidentId, schemaVersion: SCHEMA_VERSION, request, response },
      $setOnInsert: { createdAt: createdAt ? new Date(createdAt) : new Date() },
    },
    { upsert: true },
  );
}

export async function findRunDocument(tenantId, runId) {
  return shape(await (await collection()).findOne({ _id: runId, tenantId }));
}

export async function findLatestRunDocument(tenantId, incidentId) {
  return shape(await (await collection()).findOne({ tenantId, incidentId }, { sort: { createdAt: -1 } }));
}
