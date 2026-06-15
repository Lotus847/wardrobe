import { describe, it, expect, vi, afterEach } from 'vitest';
import { getContainerPool } from '@wardrobe/db/tests/helpers/container.js';
import { enqueueJob } from '@wardrobe/db/queue.js';

const savedUrl = process.env.DATABASE_URL_UNPOOLED;
afterEach(async () => {
  vi.restoreAllMocks();
  if (savedUrl === undefined) delete process.env.DATABASE_URL_UNPOOLED;
  else process.env.DATABASE_URL_UNPOOLED = savedUrl;
  // clean any committed rows (main() runs its own, non-transactional statements)
  const p = await getContainerPool();
  await p.query('DELETE FROM jobs');
});

describe('worker main()', () => {
  it('throws (→ caller exits non-zero) when secrets are missing', async () => {
    delete process.env.DATABASE_URL_UNPOOLED;
    const { main } = await import('../src/index.js');
    await expect(main()).rejects.toThrow(/DATABASE_URL_UNPOOLED/);
  });

  // Integration: with secrets present and the unpooled URL pointed at the
  // embedded-postgres test DB, one main() invocation runs exactly one tick:
  // assertSecrets -> connect -> runTick -> release/end. We enqueue real jobs and
  // assert main() drains them (a REAL non-zero done-count). main() never calls
  // process.exit (the exit shim is suppressed under VITEST), so calling it here
  // does NOT kill the test runner.
  it('runs one real tick that drains queued jobs (assertSecrets→connect→runTick)', async () => {
    process.env.DATABASE_URL_UNPOOLED = process.env.TEST_DATABASE_URL;
    const pool = await getContainerPool();
    await enqueueJob(pool, 'stock_verify', { a: 1 }, { dedupeKey: 'idx-1' });
    await enqueueJob(pool, 'discovery_run', { b: 2 }, { dedupeKey: 'idx-2' });

    const { main } = await import('../src/index.js');
    await expect(main()).resolves.toBeUndefined();

    const done = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE status='done'");
    const left = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE status='queued'");
    expect(done.rows[0]?.n).toBe(2); // both jobs processed in the single tick
    expect(left.rows[0]?.n).toBe(0);

    // main() also recorded a heartbeat for this run.
    const hb = await pool.query('SELECT count(*)::int AS n FROM worker_heartbeat WHERE id=TRUE');
    expect(hb.rows[0]?.n).toBe(1);
  });
});
