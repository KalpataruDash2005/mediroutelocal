const integer = { bsonType: ['int', 'long', 'double'] };
const uuid = { bsonType: 'string', minLength: 36, maxLength: 36 };

export const FACILITY_PROFILES = 'facility_capability_profiles';
export const RUN_DOCUMENTS = 'optimization_run_documents';
export const SCHEMA_VERSION = 1;
export const RUN_DOCUMENT_TTL_SECONDS = 365 * 24 * 60 * 60;

export const collections = [
  {
    name: FACILITY_PROFILES,
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'tenantId',
          'facilityId',
          'schemaVersion',
          'attributes',
          'equipment',
          'notes',
          'updatedAt',
        ],
        additionalProperties: false,
        properties: {
          _id: {},
          tenantId: uuid,
          facilityId: uuid,
          schemaVersion: integer,
          attributes: { bsonType: 'object' },
          equipment: { bsonType: 'array', items: { bsonType: 'string' } },
          notes: { bsonType: 'string' },
          updatedBy: { bsonType: ['string', 'null'] },
          updatedAt: { bsonType: 'date' },
        },
      },
    },
    indexes: [{ key: { tenantId: 1, facilityId: 1 }, unique: true, name: 'tenant_facility_unique' }],
  },
  {
    name: RUN_DOCUMENTS,
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['_id', 'tenantId', 'incidentId', 'schemaVersion', 'request', 'response', 'createdAt'],
        additionalProperties: false,
        properties: {
          _id: uuid,
          tenantId: uuid,
          incidentId: uuid,
          schemaVersion: integer,
          request: { bsonType: 'object' },
          response: { bsonType: 'object' },
          createdAt: { bsonType: 'date' },
        },
      },
    },
    indexes: [
      { key: { tenantId: 1, incidentId: 1, createdAt: -1 }, name: 'tenant_incident_created' },
      { key: { createdAt: 1 }, expireAfterSeconds: RUN_DOCUMENT_TTL_SECONDS, name: 'created_ttl' },
    ],
  },
];
