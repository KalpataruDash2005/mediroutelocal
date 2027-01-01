import pg from 'pg';
import { env } from '../env.js';

const useRemoteSsl =
  Boolean(env.DATABASE_URL) &&
  !/localhost|127\.0\.0\.1|@postgres:/i.test(env.DATABASE_URL);

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  ...(useRemoteSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  max: 10,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000,
  statement_timeout: 10000,
});

// An idle client losing its connection must not crash the process; the pool replaces it.
pool.on('error', (error) => console.error('postgres idle client error:', error.message));

/**
 * Runs `work(client)` in one transaction. Pass the client to repository functions to compose them.
 * Commits on success, rolls back on any thrown error (which is re-thrown).
 */
export async function withTransaction(work) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError) => {
      broken = rollbackError;
    });
    throw error;
  } finally {
    client.release(broken);
  }
}

export async function pingPostgres() {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export const closePostgres = () => pool.end();
