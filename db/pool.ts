import pg from 'pg';
// Default import (not `{ Pool }`): pg is CommonJS; a named value import fails under
// raw tsx/Node ESM. Default works in the bundler, Vitest, and tsx alike.
type Pool = pg.Pool;

let pool: Pool | undefined;

/** Pooled Neon endpoint (DATABASE_URL) for app/RSC/Server Actions. Node runtime only. */
export function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set (pooled endpoint required for app DB access)');
    pool = new pg.Pool({ connectionString, max: 5 });
  }
  return pool;
}
