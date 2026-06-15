import type { Pool, PoolClient } from 'pg';
import type { JobType } from './ztypes.js';
import type { Job } from './types.js';

type Db = Pool | PoolClient;

const STALE_RUNNING_MINUTES = 15;

export interface EnqueueOpts {
  priority?: number;
  dedupeKey?: string | null;
  runAfter?: Date;
}

/**
 * One INSERT; a double-tap with a matching pending (type, dedupe_key) is a
 * no-op that returns null. We use `ON CONFLICT … DO NOTHING` against the partial
 * `idx_jobs_dedupe` rather than catching the 23505 unique-violation: a raised
 * unique-violation would abort the enclosing transaction (so the caller's next
 * statement fails with "current transaction is aborted"), whereas DO NOTHING
 * never errors and works identically whether `db` is a Pool or a transaction
 * PoolClient. On conflict, RETURNING yields no row → null.
 */
export async function enqueueJob(
  db: Db,
  type: JobType,
  payload: object,
  opts: EnqueueOpts = {},
): Promise<{ id: string } | null> {
  const { priority = 0, dedupeKey = null, runAfter } = opts;
  const { rows } = await db.query(
    `INSERT INTO jobs (type, payload, priority, dedupe_key, run_after)
     VALUES ($1, $2::jsonb, $3, $4, COALESCE($5, now()))
     ON CONFLICT (type, dedupe_key)
       WHERE status IN ('queued','running') AND dedupe_key IS NOT NULL
       DO NOTHING
     RETURNING id`,
    [type, JSON.stringify(payload), priority, dedupeKey, runAfter ?? null],
  );
  return rows.length ? { id: rows[0]!.id } : null;
}

/**
 * Atomically claim the next due job. Uses FOR UPDATE SKIP LOCKED so two concurrent
 * claimers never select the same row. Flips queued → running, stamps locked_by/started_at.
 */
export async function claimNextJob(db: Db, lockedBy: string): Promise<Job | null> {
  const { rows } = await db.query(
    `UPDATE jobs
       SET status = 'running', locked_by = $1, started_at = now()
     WHERE id = (
       SELECT id FROM jobs
        WHERE status = 'queued' AND run_after <= now()
        ORDER BY priority DESC, created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
     )
     RETURNING *`,
    [lockedBy],
  );
  return rows.length ? (rows[0] as Job) : null;
}
