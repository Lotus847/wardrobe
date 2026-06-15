import { describe, it, expect, afterEach } from 'vitest';
import { getContainerPool } from './helpers/container.js';
import { enqueueJob, claimNextJob } from '../queue.js';

afterEach(async () => { await (await getContainerPool()).query('DELETE FROM jobs'); });

describe('SKIP LOCKED claim race (required group #1)', () => {
  it('two concurrent claimers never receive the same job id', async () => {
    const pool = await getContainerPool();
    // 10 due jobs, two claimers each grabbing in a loop concurrently.
    for (let i = 0; i < 10; i++) await enqueueJob(pool, 'stock_verify', { i }, { dedupeKey: `j${i}` });

    const claimAll = async (who: string) => {
      const c = await pool.connect();
      const ids: string[] = [];
      try {
        // each claim in its own transaction so the row lock releases on commit
        for (;;) {
          await c.query('BEGIN');
          const job = await claimNextJob(c, who);
          await c.query('COMMIT');
          if (!job) break;
          ids.push(job.id);
        }
      } finally { c.release(); }
      return ids;
    };

    const [a, b] = await Promise.all([claimAll('A'), claimAll('B')]);
    const all = [...a, ...b];
    expect(all).toHaveLength(10);                 // every job claimed once
    expect(new Set(all).size).toBe(10);           // NO id claimed by both
  });
});
