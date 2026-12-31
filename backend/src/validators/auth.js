import { z } from 'zod';
import { ROLES, TENANT_TYPES } from '../models/constants.js';
import { email, newPassword, text } from './common.js';

export const GPS_ROLES = ['DRIVER', 'SUPER_ADMIN'];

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

export const registerUser = {
  body: z.strictObject({
    fullName: text(200),
    email,
    password: newPassword,
    role: z.enum(GPS_ROLES),
    organizationName: text(200).optional(),
    vehicleCallSign: text(80).optional(),
    vehicleType: text(40).optional(),
  }),
};

// No password policy at login: any mismatch is just "invalid credentials".
export const login = {
  body: z.strictObject({
    email,
    password: z.string().min(1).max(1000),
    role: z.enum([...ROLES, 'DRIVER', 'ORGANIZATION_ADMIN', 'SUPER_ADMIN']).optional(),
  }),
};

export const acceptInvite = { body: z.strictObject({ token: text(200), password: newPassword }) };
