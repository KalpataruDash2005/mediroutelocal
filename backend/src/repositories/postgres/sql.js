// Small helpers shared by the PostgreSQL repositories.

const toCamel = (name) => name.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());

/** snake_case row to camelCase object (top level only, so jsonb values are left untouched). */
export const camel = (row) =>
  row ? Object.fromEntries(Object.entries(row).map(([key, value]) => [toCamel(key), value])) : null;

export const one = (result) => camel(result.rows[0]) ?? null;
export const many = (result) => result.rows.map(camel);
