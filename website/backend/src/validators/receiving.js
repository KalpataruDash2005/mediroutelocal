import { z } from 'zod';
import { RECEIVING_DECISIONS, RECORDING_CHANNELS } from '../models/constants.js';
import { id, optionalText } from './common.js';

export const list = { query: z.strictObject({ status: z.enum(['pending', 'all']).default('all') }) };

export const respond = {
  body: z
    .strictObject({
      receivingRequestId: id,
      decision: z.enum(RECEIVING_DECISIONS),
      reason: optionalText(1000),
      // Only when recording a hospital's answer; the service decides which actor may send them.
      responderName: optionalText(200),
      channel: z.enum(RECORDING_CHANNELS).optional(),
    })
    .refine((value) => value.decision === 'accept' || value.reason, {
      path: ['reason'],
      message: 'A reason is required to decline or withdraw.',
    }),
};
