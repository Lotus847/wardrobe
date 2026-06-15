import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getContainerPool } from '@wardrobe/db/tests/helpers/container.js';
import { enqueueJob } from '@wardrobe/db/queue.js';
import { acquireSessionLock, releaseSessionLock } from '../src/lock.js';
import { runTick } from '../src/tick.js';
import { MAX_JOBS_PER_TICK } from '../src/constants.js';

let dir: string;
let priorUnpooled: string | undefined;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'wtick-')); process.env.WORKER_DATA_DIR = dir;
  // The real local handlers (vision/discovery/stock_verify) call getWorkerPool(),
  // which needs DATABASE_URL_UNPOOLED. Point it at the SAME embedded-pg cluster so
  // a drained stock_verify job is a clean no-op (no stale recommendations exist),
  // exercising the drain loop without external network. (Handlers are wired now;
  // they are no longer noops.)
  priorUnpooled = process.env.DATABASE_URL_UNPOOLED;
  const p = await getContainerPool();
  // pg.Pool exposes its connection string via options; reuse the resolved URL.
  process.env.DATABASE_URL_UNPOOLED =
    process.env.TEST_DATABASE_URL ?? (p as unknown as { options: { connectionString?: string } }).options.connectionString;
});
afterEach(async () => {
  delete process.env.WORKER_DATA_DIR;
  if (priorUnpooled === undefined) delete process.env.DATABASE_URL_UNPOOLED;
  else process.env.DATABASE_URL_UNPOOLED = priorUnpooled;
  rmSync(dir, { recursive: true, force: true });
  // clean queue between tests (not transaction-wrapped because runTick uses its own statements)
  const p = await getContainerPool();
  await p.query('DELETE FROM jobs');
});

describe('runTick (real Postgres)', () => {
  it('drains at most MAX_JOBS_PER_TICK then stops, marking each done', async () => {
    const pool = await getContainerPool();
    for (let i = 0; i < MAX_JOBS_PER_TICK + 5; i++) {
      await enqueueJob(pool, 'stock_verify', { i }, { dedupeKey: `k${i}` });
    }
    const client = await pool.connect();
    try { await runTick(client, 'worker-A'); } finally { client.release(); }
    const done = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE status='done'");
    const left = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE status='queued'");
    expect(done.rows[0].n).toBe(MAX_JOBS_PER_TICK);
    expect(left.rows[0].n).toBe(5);
  });

  it('is a no-op when the advisory lock is already held by another session', async () => {
    const pool = await getContainerPool();
    await enqueueJob(pool, 'discovery_run', {}, { dedupeKey: 'd1' });
    const holder = await pool.connect();
    const ticker = await pool.connect();
    try {
      expect(await acquireSessionLock(holder)).toBe(true); // hold it elsewhere
      await runTick(ticker, 'worker-B');                    // should bail
      const left = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE status='queued'");
      expect(left.rows[0].n).toBe(1);                       // untouched
      await releaseSessionLock(holder);
    } finally { holder.release(); ticker.release(); }
  });

  it('writes a heartbeat row each tick', async () => {
    const pool = await getContainerPool();
    const client = await pool.connect();
    try { await runTick(client, 'worker-A'); } finally { client.release(); }
    const r = await pool.query('SELECT locked_by FROM worker_heartbeat WHERE id=TRUE');
    expect(r.rows[0].locked_by).toBe('worker-A');
  });
});
