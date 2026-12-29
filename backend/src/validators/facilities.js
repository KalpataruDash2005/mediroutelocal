import { z } from 'zod';
import { CAPABILITY_STATUSES, FACILITY_STATUSES } from '../models/constants.js';
import { atLeastOne, idParams, latitude, longitude, optionalText, text } from './common.js';

const fields = {
  name: text(200),
  latitude,
  longitude,
  address: text(500),
  contactName: text(200),
  contactPhone: text(50),
  dataOwner: text(200),
};

export const byId = { params: idParams };
export const create = { body: z.strictObject(fields) };

export const update = {
  params: idParams,
  body: atLeastOne(
    z.strictObject({
      ...Object.fromEntries(Object.entries(fields).map(([key, schema]) => [key, schema.optional()])),
      isActive: z.boolean().optional(),
    }),
  ),
};

export const capabilities = {
  params: idParams,
  body: z.strictObject({
    capabilities: z
      .array(
        z.strictObject({
          code: text(100),
          status: z.enum(CAPABILITY_STATUSES),
          // What the sender last saw (null: nothing recorded). Rejected if it has changed since.
          expectedUpdatedAt: z.iso.datetime({ offset: true }).nullable().optional(),
        }),
      )
      .min(1)
      .max(100)
      .refine((list) => new Set(list.map((c) => c.code)).size === list.length, 'Codes must be unique.'),
    source: text(200),
  }),
};

export const status = {
  params: idParams,
  body: z.strictObject({
    status: z.enum(FACILITY_STATUSES),
    source: text(200),
    note: optionalText(500),
    openBays: z.number().int().min(0).max(999).optional(),
  }),
};

// Document keys that MongoDB treats specially are rejected at any depth.
const safeKeys = (value) =>
  value === null ||
  typeof value !== 'object' ||
  Object.entries(value).every(
    ([key, nested]) => !key.startsWith('$') && !key.includes('.') && key !== '__proto__' && safeKeys(nested),
  );

export const profile = {
  params: idParams,
  body: z.strictObject({
    attributes: z
      .record(z.string().max(100), z.json())
      .refine(safeKeys, "Keys must not start with '$' or contain '.'."),
    equipment: z.array(text(200)).max(200),
    notes: z.string().trim().max(5000),
  }),
};
