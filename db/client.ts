import pg from 'pg';
// Default import (not `{ Pool }`): pg is CommonJS; a named value import fails under
// raw tsx/Node ESM (the standalone worker entry). Default works everywhere.
type Pool = pg.Pool;

let pool: Pool | undefined;

/**
 * Unpooled DIRECT Neon endpoint (DATABASE_URL_UNPOOLED) for the worker.
 * One long-lived process singleton; 10s connect timeout to survive a Neon
 * scale-to-zero cold start. Throws if the secret is missing.
 */
export function getWorkerPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL_UNPOOLED;
    if (!connectionString) {
      throw new Error('DATABASE_URL_UNPOOLED is not set (unpooled endpoint required for the worker)');
    }
    pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 10_000 });
  }
  return pool;
}
