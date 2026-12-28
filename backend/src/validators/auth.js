import { z } from 'zod';
import { TENANT_TYPES } from '../models/constants.js';
import { email, newPassword, text } from './common.js';

export const register = {
  body: z.strictObject({
    organizationName: text(200),
    organizationType: z.enum(TENANT_TYPES),
    region: text(200),
    fullName: text(200),
    email,
    password: newPassword,
  }),
};

// No password policy at login: any mismatch is just "invalid credentials".
export const login = { body: z.strictObject({ email, password: z.string().min(1).max(1000) }) };

export const acceptInvite = { body: z.strictObject({ token: text(200), password: newPassword }) };
