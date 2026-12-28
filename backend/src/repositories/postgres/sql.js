// Small helpers shared by the PostgreSQL repositories.

const toCamel = (name) => name.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());

/** snake_case row to camelCase object (top level only, so jsonb values are left untouched). */
export const camel = (row) =>
  row ? Object.fromEntries(Object.entries(row).map(([key, value]) => [toCamel(key), value])) : null;

export const one = (result) => camel(result.rows[0]) ?? null;
export const many = (result) => result.rows.map(camel);

const LOCKS = { update: 'FOR UPDATE', share: 'FOR SHARE' };

/** Row lock suffix for `{ lock: 'update' | 'share' }`; `of` limits it to one table alias in joins. */
export function lockClause(lock, of) {
  if (!lock) return '';
  if (!LOCKS[lock]) throw new Error(`Unknown lock mode: ${lock}`);
  return of ? `${LOCKS[lock]} OF ${of}` : LOCKS[lock];
}

/**
 * SET list from a camelCase patch. Only keys present in `columns` (a fixed allow-list) are used, so no
 * caller-supplied text reaches the SQL. Undefined values are skipped; null clears the column.
 */
export function assignments(patch, columns, startAt) {
  const sets = [];
  const values = [];
  for (const [key, column] of Object.entries(columns)) {
    if (patch[key] === undefined) continue;
    values.push(patch[key]);
    sets.push(`${column} = $${startAt + values.length - 1}`);
  }
  return { sets, values };
}
