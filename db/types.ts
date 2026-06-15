import type { JobType, JobStatus } from './ztypes.js';

/** Mirrors the `jobs` table columns (snake_case verbatim). */
export interface Job {
  id: string;
  type: JobType;
  status: JobStatus;
  priority: number;
  payload: Record<string, unknown>;
  dedupe_key: string | null;
  run_after: Date;
  attempts: number;
  max_attempts: number;
  locked_by: string | null;
  last_error: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
}
