import { z } from 'zod';
import { idParams, latitude, longitude } from './common.js';

const point = z.strictObject({ latitude, longitude });
const size = (max) => z.number().positive().max(max).optional();
const vehicle = z.strictObject({
  type: z.enum(['car', 'two_wheeler', 'ambulance', 'truck', 'bus']),
  height: size(10),
  width: size(10),
  length: size(50),
  weight: size(100), // tonnes
});

export const route = {
  body: z.strictObject({
    origin: point,
    destination: point,
    vehicle,
    vehicleId: z.string().uuid().optional().nullable(),
  }),
};
export const byId = { params: idParams };

export const endTrip = {
  params: idParams,
  body: z.strictObject({
    vehicleId: z.string().uuid().optional().nullable(),
  }).optional(),
};
export const position = {
  params: idParams,
  body: z.strictObject({
    latitude,
    longitude,
    accuracy: z.number().min(0).max(100_000).optional(),
    speedKph: z.number().min(0).max(300).optional(),
  }),
};
export const accept = { params: idParams, body: z.strictObject({ offerId: z.guid() }) };
export const report = {
  body: z.strictObject({
    latitude,
    longitude,
    type: z.enum(['road_blocked', 'accident', 'flooded']),
    description: z.string().trim().max(200).optional(),
    minutes: z.number().int().min(5).max(24 * 60).default(60),
  }),
};
const degree = (limit) => z.coerce.number().min(-limit).max(limit);
export const hospitals = {
  query: z.strictObject({
    latitude: degree(90),
    longitude: degree(180),
    q: z.string().trim().max(80).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
};
export const reportArea = {
  query: z.strictObject({ south: degree(90), north: degree(90), west: degree(180), east: degree(180) }),
};
