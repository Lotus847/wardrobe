import { describe, it, expect } from 'vitest';
import type { Job } from '../types.js';
import { JobType, JobStatus } from '../ztypes.js';
import { withRolledBackClient } from './helpers/container.js';
import { enqueueJob, claimNextJob } from '../queue.js';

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
