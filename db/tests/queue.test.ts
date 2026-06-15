import { describe, it, expect } from 'vitest';
import type { Job } from '../types.js';
import { JobType, JobStatus } from '../ztypes.js';
import { withRolledBackClient } from './helpers/container.js';
import { enqueueJob, claimNextJob, markJobDone, markJobFailed, reapStaleJobs, heartbeat } from '../queue.js';

describe('Job row type', () => {
  it('parses a job row literal matching the jobs columns verbatim', () => {
    const row: Job = {
      id: '00000000-0000-0000-0000-000000000000',
      type: 'vision_catalog',
      status: 'queued',
      priority: 0,
      payload: {},
      dedupe_key: null,
      run_after: new Date(0),
      attempts: 0,
      max_attempts: 5,
      locked_by: null,
      last_error: null,
      created_at: new Date(0),
      started_at: null,
      finished_at: null,
    };
    expect(JobType.parse(row.type)).toBe('vision_catalog');
    expect(JobStatus.parse(row.status)).toBe('queued');
    expect(row.max_attempts).toBe(5);
  });
});

describe('enqueueJob (real Postgres)', () => {
  it('inserts a job and returns its id', async () => {
    await withRolledBackClient(async (c) => {
      const res = await enqueueJob(c, 'vision_catalog', { item_id: 'x' }, { priority: 3, dedupeKey: 'item:x' });
      expect(res).not.toBeNull();
      const { rows } = await c.query('SELECT type, status, priority, payload, dedupe_key, attempts, max_attempts FROM jobs WHERE id = $1', [res!.id]);
      expect(rows[0]).toMatchObject({ type: 'vision_catalog', status: 'queued', priority: 3, dedupe_key: 'item:x', attempts: 0, max_attempts: 5 });
      expect(rows[0].payload).toEqual({ item_id: 'x' });
    });
  });

  it('is a no-op (returns null) on a duplicate (type, dedupe_key) while one is queued', async () => {
    await withRolledBackClient(async (c) => {
      const first = await enqueueJob(c, 'stock_verify', {}, { dedupeKey: 'cart:sweep' });
      expect(first).not.toBeNull();
      const dup = await enqueueJob(c, 'stock_verify', {}, { dedupeKey: 'cart:sweep' });
      expect(dup).toBeNull();
      const { rows } = await c.query("SELECT count(*)::int AS n FROM jobs WHERE type='stock_verify' AND dedupe_key='cart:sweep'");
      expect(rows[0].n).toBe(1);
    });
  });

  it('allows two NULL-dedupe_key jobs of the same type (partial index excludes NULLs)', async () => {
    await withRolledBackClient(async (c) => {
      const a = await enqueueJob(c, 'discovery_run', {});
      const b = await enqueueJob(c, 'discovery_run', {});
      expect(a).not.toBeNull();
      expect(b).not.toBeNull();
    });
  });
});

describe('claimNextJob (real Postgres)', () => {
  it('claims highest priority first, then oldest created_at', async () => {
    await withRolledBackClient(async (c) => {
      await c.query("INSERT INTO jobs (type, priority, created_at) VALUES ('stock_verify', 0, now() - interval '2 min')");
      await c.query("INSERT INTO jobs (type, priority, created_at) VALUES ('discovery_run', 5, now() - interval '1 min')");
      await c.query("INSERT INTO jobs (type, priority, created_at) VALUES ('vision_catalog', 5, now() - interval '5 min')");
      const job = await claimNextJob(c, 'worker-A');
      // priority 5 ties broken by oldest created_at → the vision_catalog row
      expect(job?.type).toBe('vision_catalog');
      expect(job?.status).toBe('running');
      expect(job?.locked_by).toBe('worker-A');
      expect(job?.started_at).toBeInstanceOf(Date);
    });
  });

  it('ignores jobs whose run_after is still in the future', async () => {
    await withRolledBackClient(async (c) => {
      await c.query("INSERT INTO jobs (type, run_after) VALUES ('discovery_run', now() + interval '10 min')");
      const job = await claimNextJob(c, 'worker-A');
      expect(job).toBeNull();
    });
  });

  it('returns null when the queue is empty', async () => {
    await withRolledBackClient(async (c) => {
      const job = await claimNextJob(c, 'worker-A');
      expect(job).toBeNull();
    });
  });
});

describe('markJobDone / markJobFailed (real Postgres)', () => {
  it('markJobDone flips running → done and stamps finished_at', async () => {
    await withRolledBackClient(async (c) => {
      const { rows } = await c.query("INSERT INTO jobs (type, status, locked_by) VALUES ('stock_verify','running','w') RETURNING id");
      await markJobDone(c, rows[0].id);
      const r = await c.query('SELECT status, finished_at FROM jobs WHERE id=$1', [rows[0].id]);
      expect(r.rows[0].status).toBe('done');
      expect(r.rows[0].finished_at).toBeInstanceOf(Date);
    });
  });

  it('markJobFailed below max re-queues with exponential backoff and clears locked_by', async () => {
    await withRolledBackClient(async (c) => {
      const { rows } = await c.query("INSERT INTO jobs (type, status, attempts, max_attempts, locked_by) VALUES ('stock_verify','running',2,5,'w') RETURNING id");
      await markJobFailed(c, rows[0].id, 'boom');
      const r = await c.query("SELECT status, attempts, last_error, locked_by, finished_at, EXTRACT(EPOCH FROM (run_after - now()))::int AS delay_s FROM jobs WHERE id=$1", [rows[0].id]);
      expect(r.rows[0].status).toBe('queued');
      expect(r.rows[0].attempts).toBe(3);
      expect(r.rows[0].last_error).toBe('boom');
      expect(r.rows[0].locked_by).toBeNull();
      expect(r.rows[0].finished_at).toBeNull();
      // 2^3 = 8 minutes ≈ 480s (allow scheduling slack)
      expect(r.rows[0].delay_s).toBeGreaterThan(470);
      expect(r.rows[0].delay_s).toBeLessThan(490);
    });
  });

  it('markJobFailed at the last attempt is terminal (failed, no requeue)', async () => {
    await withRolledBackClient(async (c) => {
      const { rows } = await c.query("INSERT INTO jobs (type, status, attempts, max_attempts, locked_by) VALUES ('stock_verify','running',4,5,'w') RETURNING id");
      await markJobFailed(c, rows[0].id, 'final');
      const r = await c.query('SELECT status, attempts, finished_at FROM jobs WHERE id=$1', [rows[0].id]);
      expect(r.rows[0].status).toBe('failed');
      expect(r.rows[0].attempts).toBe(5);
      expect(r.rows[0].finished_at).toBeInstanceOf(Date);
    });
  });

  it('markJobFailed with terminal:true fails immediately and consumes no further retries (refusal path)', async () => {
    await withRolledBackClient(async (c) => {
      const { rows } = await c.query("INSERT INTO jobs (type, status, attempts, max_attempts, locked_by) VALUES ('vision_catalog','running',0,5,'w') RETURNING id");
      await markJobFailed(c, rows[0].id, 'refused', { terminal: true });
      const r = await c.query('SELECT status, attempts FROM jobs WHERE id=$1', [rows[0].id]);
      expect(r.rows[0].status).toBe('failed');
      expect(r.rows[0].attempts).toBe(5); // forced to max_attempts, never requeued
    });
  });
});

describe('reapStaleJobs (real Postgres)', () => {
  it('requeues a running job whose started_at is older than the threshold', async () => {
    await withRolledBackClient(async (c) => {
      const { rows } = await c.query("INSERT INTO jobs (type, status, locked_by, started_at) VALUES ('vision_catalog','running','dead-worker', now() - interval '20 min') RETURNING id");
      const n = await reapStaleJobs(c, 15);
      expect(n).toBe(1);
      const r = await c.query('SELECT status, locked_by FROM jobs WHERE id=$1', [rows[0].id]);
      expect(r.rows[0].status).toBe('queued');
      expect(r.rows[0].locked_by).toBeNull();
    });
  });

  it('leaves a fresh running job alone', async () => {
    await withRolledBackClient(async (c) => {
      await c.query("INSERT INTO jobs (type, status, locked_by, started_at) VALUES ('vision_catalog','running','live', now() - interval '2 min')");
      const n = await reapStaleJobs(c, 15);
      expect(n).toBe(0);
    });
  });

  it('a second reap finds nothing to requeue (exactly once)', async () => {
    await withRolledBackClient(async (c) => {
      await c.query("INSERT INTO jobs (type, status, locked_by, started_at) VALUES ('vision_catalog','running','dead', now() - interval '30 min')");
      expect(await reapStaleJobs(c, 15)).toBe(1);
      expect(await reapStaleJobs(c, 15)).toBe(0);
    });
  });
});

describe('heartbeat (real Postgres)', () => {
  it('records a worker-last-seen row and updates it on the next beat', async () => {
    await withRolledBackClient(async (c) => {
      await heartbeat(c, 'worker-A');
      const first = await c.query('SELECT locked_by, last_seen_at FROM worker_heartbeat WHERE id=TRUE');
      expect(first.rows[0].locked_by).toBe('worker-A');
      expect(first.rows[0].last_seen_at).toBeInstanceOf(Date);
      await heartbeat(c, 'worker-B');
      const second = await c.query('SELECT count(*)::int AS n, max(locked_by) AS who FROM worker_heartbeat');
      expect(second.rows[0].n).toBe(1);        // still a singleton
      expect(second.rows[0].who).toBe('worker-B');
    });
  });
});

import * as queue from '../queue.js';
describe('queue barrel surface', () => {
  it('exports every canonical primitive', () => {
    for (const name of ['enqueueJob','claimNextJob','reapStaleJobs','heartbeat','markJobDone','markJobFailed']) {
      expect(typeof (queue as Record<string, unknown>)[name]).toBe('function');
    }
  });
});
