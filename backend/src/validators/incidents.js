import { z } from 'zod';
import { DRIVER_REPORT_TYPES, OBJECTIVES } from '../models/constants.js';
import { id, idParams, latitude, longitude, optionalText, text, version } from './common.js';

export const byId = { params: idParams };

export const create = {
  headers: z.object({ 'idempotency-key': z.string().min(1).max(200).optional() }),
  body: z.strictObject({
    pickupLatitude: latitude,
    pickupLongitude: longitude,
    pickupDescription: text(500),
    occurredAt: z.iso.datetime({ offset: true }).optional(),
    ambulanceId: id.optional(),
  }),
};

export const driverReport = {
  params: idParams,
  body: z.strictObject({ type: z.enum(DRIVER_REPORT_TYPES), note: optionalText(1000) }),
};

export const list = {
  query: z.strictObject({ status: z.enum(['active', 'closed', 'all']).default('active') }),
};

export const ambulance = { params: idParams, body: z.strictObject({ ambulanceId: id }) };

export const requirements = {
  params: idParams,
  body: z.strictObject({ capabilityCodes: z.array(text(100)).min(1).max(50) }),
};

export const recommendations = {
  params: idParams,
  body: z.strictObject({ objective: z.enum(OBJECTIVES).default('eta') }),
};

export const receivingRequests = {
  params: idParams,
  body: z.strictObject({ facilityIds: z.array(id).min(1).max(20), reaskReason: optionalText(1000) }),
};

export const destination = {
  params: idParams,
  body: z.strictObject({
    facilityId: id,
    confirmed: z.literal(true, { error: 'Explicit confirmation (confirmed: true) is required.' }),
    expectedVersion: version,
    reason: optionalText(1000),
  }),
};

export const arrival = { params: idParams, body: z.strictObject({ expectedVersion: version }) };

export const handover = {
  params: idParams,
  body: z.strictObject({ expectedVersion: version, note: optionalText(1000) }),
};

export const cancel = {
  params: idParams,
  body: z.strictObject({ expectedVersion: version, reason: text(1000) }),
};
