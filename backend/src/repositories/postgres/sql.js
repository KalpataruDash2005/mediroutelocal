// Small helpers shared by the PostgreSQL repositories.

const toCamel = (name) => name.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());

/** snake_case row to camelCase object (top level only, so jsonb values are left untouched). */
export const camel = (row) =>
  row ? Object.fromEntries(Object.entries(row).map(([key, value]) => [toCamel(key), value])) : null;

export const one = (result) => camel(result.rows[0]) ?? null;
export const many = (result) => result.rows.map(camel);

export const lockClause = (lock) =>
  lock === 'update' ? 'FOR UPDATE' : lock === 'share' ? 'FOR SHARE' : '';

export function assignments(patch, columns, startAt = 1) {
  const sets = [];
  const values = [];
  let idx = startAt;
  for (const [key, col] of Object.entries(columns)) {
    if (patch[key] !== undefined) {
      sets.push(`${col} = $${idx++}`);
      values.push(patch[key]);
    }
  }
  return { sets, values };
}
