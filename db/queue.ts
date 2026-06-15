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

export async function markJobDone(db: Db, id: string): Promise<void> {
  await db.query("UPDATE jobs SET status='done', finished_at=now() WHERE id=$1", [id]);
}

/**
 * Fail a running job. Increments attempts; requeues with 2^attempts-minute backoff
 * while attempts < max_attempts; otherwise terminal failed (no requeue).
 * terminal:true forces attempts=max_attempts (vision refusal — fail without further retries).
 */
export async function markJobFailed(
  db: Db,
  id: string,
  lastError: string,
  opts: { terminal?: boolean } = {},
): Promise<void> {
  await db.query(
    `UPDATE jobs
       SET attempts = CASE WHEN $3 THEN max_attempts ELSE attempts + 1 END,
           last_error = $2,
           -- Cast the CASE result to the job_status enum: a CASE over text
           -- literals resolves to text, and Postgres will not implicitly coerce
           -- text -> enum on assignment (unlike a bare 'done' literal).
           status = (CASE
             WHEN $3 OR attempts + 1 >= max_attempts THEN 'failed'
             ELSE 'queued' END)::job_status,
           run_after = CASE
             WHEN $3 OR attempts + 1 >= max_attempts THEN run_after
             ELSE now() + ((2 ^ (attempts + 1)) || ' minutes')::interval END,
           locked_by = CASE
             WHEN $3 OR attempts + 1 >= max_attempts THEN locked_by
             ELSE NULL END,
           finished_at = CASE
             WHEN $3 OR attempts + 1 >= max_attempts THEN now()
             ELSE NULL END
     WHERE id = $1`,
    [id, lastError, opts.terminal ?? false],
  );
}

/**
 * Requeue jobs stuck in 'running' past staleMinutes (lease expired). Exactly-once:
 * the atomic UPDATE flips each matching row to 'queued', so a concurrent reaper
 * sees nothing left to requeue. Returns the number requeued.
 */
export async function reapStaleJobs(db: Db, staleMinutes = STALE_RUNNING_MINUTES): Promise<number> {
  const { rowCount } = await db.query(
    `UPDATE jobs
       SET status='queued', locked_by=NULL, run_after=now()
     WHERE status='running'
       AND started_at < now() - ($1 || ' minutes')::interval`,
    [staleMinutes],
  );
  return rowCount ?? 0;
}

/** Upserts the singleton worker-last-seen row the UI ops panel reads. */
export async function heartbeat(db: Db, lockedBy: string): Promise<void> {
  await db.query(
    `INSERT INTO worker_heartbeat (id, locked_by, last_seen_at)
     VALUES (TRUE, $1, now())
     ON CONFLICT (id) DO UPDATE SET locked_by = EXCLUDED.locked_by, last_seen_at = EXCLUDED.last_seen_at`,
    [lockedBy],
  );
}
