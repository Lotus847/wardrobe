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

import { reapStaleJobs } from '../queue.js';
import { withColdStartRetry } from '../cold-start.js';

describe('advisory-lock mutual exclusion (required group #2)', () => {
  it('a second session cannot pg_try_advisory_lock the same key while held', async () => {
    const pool = await getContainerPool();
    const KEY = 7263987654321n;
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      const r1 = await a.query('SELECT pg_try_advisory_lock($1) AS l', [KEY]);
      expect(r1.rows[0].l).toBe(true);
      const r2 = await b.query('SELECT pg_try_advisory_lock($1) AS l', [KEY]);
      expect(r2.rows[0].l).toBe(false);          // overlap blocked
      await a.query('SELECT pg_advisory_unlock($1)', [KEY]);
      const r3 = await b.query('SELECT pg_try_advisory_lock($1) AS l', [KEY]);
      expect(r3.rows[0].l).toBe(true);
      await b.query('SELECT pg_advisory_unlock($1)', [KEY]);
    } finally { a.release(); b.release(); }
  });
});

describe('reaper exactly-once (required group #3)', () => {
  it('two concurrent reaps requeue a stale running job exactly once total', async () => {
    const pool = await getContainerPool();
    await pool.query("INSERT INTO jobs (type, status, locked_by, started_at) VALUES ('vision_catalog','running','dead', now() - interval '30 min')");
    const [n1, n2] = await Promise.all([reapStaleJobs(pool, 15), reapStaleJobs(pool, 15)]);
    expect(n1 + n2).toBe(1);                      // requeued once across both reapers
    const q = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE status='queued'");
    expect(q.rows[0].n).toBe(1);
  });
});

describe('dedupe no-op (required group #4)', () => {
  it('duplicate (type, dedupe_key) enqueue is a no-op while one is queued/running', async () => {
    const pool = await getContainerPool();
    const a = await enqueueJob(pool, 'discovery_run', {}, { dedupeKey: 'find-more' });
    const b = await enqueueJob(pool, 'discovery_run', {}, { dedupeKey: 'find-more' });
    expect(a).not.toBeNull();
    expect(b).toBeNull();
    // flip the first to running — still blocked (index covers queued AND running)
    await pool.query("UPDATE jobs SET status='running' WHERE id=$1", [a!.id]);
    const c = await enqueueJob(pool, 'discovery_run', {}, { dedupeKey: 'find-more' });
    expect(c).toBeNull();
    const cnt = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE dedupe_key='find-more'");
    expect(cnt.rows[0].n).toBe(1);
  });
});

describe('Neon cold-start one-retry (required group #5)', () => {
  it('a first-query cold-start failure retries once then succeeds against real PG', async () => {
    const pool = await getContainerPool();
    let calls = 0;
    const res = await withColdStartRetry(async () => {
      calls++;
      if (calls === 1) throw new Error('Connection terminated due to connection timeout');
      return (await pool.query('SELECT 1 AS ok')).rows[0].ok;
    });
    expect(res).toBe(1);
    expect(calls).toBe(2);
  });
});
