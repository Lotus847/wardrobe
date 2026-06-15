import type { PoolClient } from 'pg';
import { claimNextJob, markJobDone, markJobFailed, reapStaleJobs, heartbeat } from '@wardrobe/db/queue.js';
import { acquireSessionLock, releaseSessionLock } from './lock.js';
import { getHandler } from './handlers/index.js';
import { appendRunLog } from './log.js';
import { MAX_JOBS_PER_TICK, MAX_TICK_WALL_MS, STALE_RUNNING_MINUTES } from './constants.js';

/** One bounded one-shot sweep. Returns the number of jobs processed. */
export async function runTick(client: PoolClient, lockedBy: string): Promise<number> {
  if (!(await acquireSessionLock(client))) {
    appendRunLog('tick skipped: advisory lock busy');
    return 0;
  }
  const deadline = Date.now() + MAX_TICK_WALL_MS;
  let processed = 0;
  try {
    await reapStaleJobs(client, STALE_RUNNING_MINUTES);
    while (processed < MAX_JOBS_PER_TICK && Date.now() < deadline) {
      const job = await claimNextJob(client, lockedBy);
      if (!job) break;
      try {
        await getHandler(job.type)(job);
        await markJobDone(client, job.id);
      } catch (err) {
        await markJobFailed(client, job.id, (err as Error).message);
      }
      processed++;
    }
    await heartbeat(client, lockedBy);
    appendRunLog(`tick done drained=${processed}`);
    return processed;
  } finally {
    await releaseSessionLock(client);
  }
}
