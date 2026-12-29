import { z } from 'zod';

export const id = z.guid();
export const idParams = z.object({ id });
export const latitude = z.number().min(-90).max(90);
export const longitude = z.number().min(-180).max(180);
