import type { PoolClient } from 'pg';
import { ADVISORY_LOCK_KEY } from './constants.js';

/** Non-blocking single-worker guard. Returns true if this session got the lock. */
export async function acquireSessionLock(client: PoolClient): Promise<boolean> {
  const { rows } = await client.query<{ locked: boolean }>(
    'SELECT pg_try_advisory_lock($1) AS locked',
    [ADVISORY_LOCK_KEY],
  );
  return rows[0]?.locked === true;
}

export async function releaseSessionLock(client: PoolClient): Promise<void> {
  await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
}
