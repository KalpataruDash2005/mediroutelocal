import { withTransaction } from '../config/database/postgres.js';
import { ambulances, facilities, sessions, users } from '../repositories/postgres/index.js';
import { INVITE_TTL_DAYS } from '../constants/index.js';
import { conflict, forbidden, invalid, notFound } from '../utils/errors.js';
import { hashToken, randomToken } from '../utils/tokens.js';
import { record } from './auditService.js';
import { presentUser } from './authService.js';

export async function listUsers(ctx) {
  const all = await users.listUsers(ctx.tenantId);
  return Promise.all(all.map((user) => presentUser(user)));
}

/** Only the link matching the role is kept; a required link must belong to this tenant. */
async function resolveLinks(tenantId, role, { facilityId, ambulanceId }, db) {
  const links = { facilityId: null, ambulanceId: null };
  if (role === 'hospital_operator') {
    if (!facilityId) throw invalid('facilityId is required for a hospital operator.');
    if (!(await facilities.findFacilityById(tenantId, facilityId, undefined, db))) {
      throw notFound('Facility');
    }
    links.facilityId = facilityId;
  } else if (role === 'ambulance_operator') {
    if (!ambulanceId) throw invalid('ambulanceId is required for an ambulance operator.');
    if (!(await ambulances.findAmbulanceById(tenantId, ambulanceId, undefined, db))) {
      throw notFound('Ambulance');
    }
    links.ambulanceId = ambulanceId;
  }
  return links;
}

/** No email integration (D10): the invite token is returned once to the inviting admin. */
export async function inviteUser(ctx, input) {
  const inviteToken = randomToken();
  try {
    const user = await withTransaction(async (db) => {
      const links = await resolveLinks(ctx.tenantId, input.role, input, db);
      const created = await users.createUser(
        {
          tenantId: ctx.tenantId,
          email: input.email,
          fullName: input.fullName,
          role: input.role,
          ...links,
          status: 'invited',
          inviteTokenHash: hashToken(inviteToken),
          inviteExpiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
        },
        db,
      );
      await record(
        ctx,
        'user.invited',
        { targetType: 'user', targetId: created.id, details: { role: input.role, ...links } },
        db,
      );
      return created;
    });
    return { user: await presentUser(user), inviteToken };
  } catch (error) {
    if (error.code === '23505') throw conflict('An account with this email already exists.');
    throw error;
  }
}

/** A new one-time link for someone whose invitation was lost or has expired. */
export async function reinviteUser(ctx, userId) {
  const inviteToken = randomToken();
  const updated = await withTransaction(async (db) => {
    const user = await users.findUserById(ctx.tenantId, userId, { lock: 'update' }, db);
    if (!user) throw notFound('User');
    if (user.status !== 'invited') throw conflict('This user has no pending invitation.');
    const result = await users.replaceInvite(
      ctx.tenantId,
      userId,
      hashToken(inviteToken),
      new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
      db,
    );
    await record(ctx, 'user.reinvited', { targetType: 'user', targetId: userId }, db);
    return result;
  });
  return { user: await presentUser(updated), inviteToken };
}

export async function updateUser(ctx, userId, patch) {
  const updated = await withTransaction(async (db) => {
    const user = await users.findUserById(ctx.tenantId, userId, { lock: 'update' }, db);
    if (!user) throw notFound('User');
    const role = patch.role ?? user.role;
    if (userId === ctx.userId && (patch.status === 'disabled' || role !== user.role)) {
      throw forbidden('You cannot disable or change the role of your own account.');
    }
    // Only accepting the invitation sets a password, so it is the only way to become active.
    const neverActivated = user.status === 'invited' || user.inviteExpiresAt;
    if (patch.status === 'active' && neverActivated) {
      throw conflict('The user has not accepted the invitation yet.');
    }
    const links = await resolveLinks(
      ctx.tenantId,
      role,
      {
        facilityId: patch.facilityId ?? user.facilityId,
        ambulanceId: patch.ambulanceId ?? user.ambulanceId,
      },
      db,
    );
    const result = await users.updateUser(
      ctx.tenantId,
      userId,
      { role: patch.role, status: patch.status, ...links },
      db,
    );
    await sessions.revokeUserSessions(ctx.tenantId, userId, 'user_updated', db);
    await record(
      ctx,
      'user.updated',
      {
        targetType: 'user',
        targetId: userId,
        details: { before: { role: user.role, status: user.status }, after: { ...patch, ...links } },
      },
      db,
    );
    return result;
  });
  return presentUser(updated);
}
