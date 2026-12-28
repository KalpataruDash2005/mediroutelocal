import { z } from 'zod';
import { isAcceptablePassword } from '../utils/password.js';

export const id = z.guid();
export const idParams = z.object({ id });
export const text = (max) => z.string().trim().min(1).max(max);
/** Optional free text; an empty string counts as absent. */
export const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value || undefined);
export const latitude = z.number().min(-90).max(90);
export const longitude = z.number().min(-180).max(180);
export const version = z.number().int().positive().max(2_000_000_000);
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const newPassword = z.string().refine(isAcceptablePassword, 'Password must be 10 to 72 bytes long.');
export const atLeastOne = (schema) =>
  schema.refine((value) => Object.values(value).some((v) => v !== undefined), 'Provide at least one field.');
