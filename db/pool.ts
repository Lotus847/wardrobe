import { Pool } from 'pg';

let pool: Pool | undefined;

/** Pooled Neon endpoint (DATABASE_URL) for app/RSC/Server Actions. Node runtime only. */
export function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set (pooled endpoint required for app DB access)');
    pool = new Pool({ connectionString, max: 5 });
  }
  return pool;
}
