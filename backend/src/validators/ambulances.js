import { z } from 'zod';
import { atLeastOne, idParams, latitude, longitude, text } from './common.js';

export const create = { body: z.strictObject({ callSign: text(50), vehicleType: text(100) }) };

export const update = {
  params: idParams,
  body: atLeastOne(
    z.strictObject({
      vehicleType: text(100).optional(),
      status: z.enum(['available', 'out_of_service']).optional(),
    }),
  ),
};

export const location = {
  params: idParams,
  body: z.strictObject({ latitude, longitude, source: z.enum(['manual', 'simulated', 'gps']) }),
};
