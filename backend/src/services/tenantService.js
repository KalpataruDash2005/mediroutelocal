import { withTransaction } from '../config/database/postgres.js';
import { tenants } from '../repositories/postgres/index.js';
import { record } from './auditService.js';

const present = ({ id, name, type, region, status, controlPhone }) => ({
  id,
  name,
  type,
  region,
  status,
  controlPhone,
});

export async function getTenant(ctx) {
  return present(await tenants.findTenantById(ctx.tenantId));
}

export async function updateTenant(ctx, patch) {
  return withTransaction(async (db) => {
    const tenant = await tenants.updateTenant(ctx.tenantId, patch, db);
    await record(ctx, 'tenant.updated', { targetType: 'tenant', targetId: ctx.tenantId, details: patch }, db);
    return present(tenant);
  });
}
