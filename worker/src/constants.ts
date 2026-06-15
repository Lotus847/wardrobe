export const MAX_JOBS_PER_TICK = 25;
export const MAX_TICK_WALL_MS = 4 * 60_000;
export const STALE_RUNNING_MINUTES = 15;
/** Fixed bigint key for pg_try_advisory_lock — single-worker mutual exclusion. */
export const ADVISORY_LOCK_KEY = 7263987654321n;
/** Production working dir; overridable in tests via WORKER_DATA_DIR. */
export const WORKER_DATA_DIR = process.env.WORKER_DATA_DIR ?? 'C:\\Users\\chiov\\.wardrobe-worker';
