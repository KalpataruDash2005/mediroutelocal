import { z } from 'zod';

export const id = z.guid();
export const idParams = z.object({ id });
export const latitude = z.number().min(-90).max(90);
export const longitude = z.number().min(-180).max(180);
export const text = (max = 200) => z.string().trim().min(1).max(max);
export const email = z.string().trim().email().transform((v) => v.toLowerCase());
export const newPassword = z.string().min(8).max(128);
