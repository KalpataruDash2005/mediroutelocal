import { z } from 'zod';
import { ROLES } from '../models/constants.js';
import { atLeastOne, email, id, idParams, text } from './common.js';

export const invite = {
  body: z.strictObject({
    email,
    fullName: text(200),
    role: z.enum(ROLES),
    facilityId: id.optional(),
    ambulanceId: id.optional(),
  }),
};

export const byId = { params: idParams };

export const update = {
  params: idParams,
  body: atLeastOne(
    z.strictObject({
      status: z.enum(['active', 'disabled']).optional(),
      role: z.enum(ROLES).optional(),
      facilityId: id.optional(),
      ambulanceId: id.optional(),
    }),
  ),
};

export const updateTenant = {
  body: atLeastOne(
    z.strictObject({
      name: text(200).optional(),
      region: text(200).optional(),
      controlPhone: z
        .string()
        .trim()
        .regex(/^\+?[0-9 ()-]{3,30}$/, 'Use digits, spaces, brackets or dashes.')
        .nullable()
        .optional(),
    }),
  ),
};

export const auditQuery = {
  query: z.strictObject({ limit: z.coerce.number().int().min(1).max(500).default(100) }),
};
