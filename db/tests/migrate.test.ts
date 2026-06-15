import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { getContainerPool } from './helpers/container.js';
import { applyPendingMigrations, runMigrations } from '../scripts/migrate.js';

// We run the migrate runner against a FRESH, throwaway schema inside the
// embedded-postgres instance started by the Vitest globalSetup. Using an
// isolated schema (rather than `public`, which globalSetup already migrated)
// lets us assert the fresh-apply / idempotent / checksum-drift behaviour
// without colliding with the globally-applied schema.
const TEST_SCHEMA = 'migrate_runner_test';

let pool: pg.Pool;

beforeAll(async () => {
  pool = await getContainerPool();
  // Start each run from a clean slate.
  await pool.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${TEST_SCHEMA}`);
});

afterAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
});

describe('migrate runner', () => {
  it('applies 0001+0002+0003 on a fresh schema and records all three in schema_migrations', async () => {
    const applied = await runMigrations(pool, { schema: TEST_SCHEMA });
    expect(applied).toEqual([
      '0001_canonical_schema.sql',
      '0002_jobs_queue.sql',
      '0003_worker_heartbeat.sql',
    ]);

    const { rows } = await pool.query(
      `SELECT filename FROM ${TEST_SCHEMA}.schema_migrations ORDER BY filename`,
    );
    expect(rows.map((r) => r.filename)).toEqual([
      '0001_canonical_schema.sql',
      '0002_jobs_queue.sql',
      '0003_worker_heartbeat.sql',
    ]);

    // The canonical tables really exist in the test schema. (to_regclass renders
    // the name relative to search_path, so assert existence + schema via the
    // catalog rather than the rendered text.)
    const t = await pool.query(
      `SELECT to_regclass('${TEST_SCHEMA}.items') IS NOT NULL AS items,
              to_regclass('${TEST_SCHEMA}.jobs')  IS NOT NULL AS jobs`,
    );
    expect(t.rows[0].items).toBe(true);
    expect(t.rows[0].jobs).toBe(true);

    const inSchema = await pool.query(
      `SELECT tablename FROM pg_tables
        WHERE schemaname = $1 AND tablename IN ('items', 'jobs')
        ORDER BY tablename`,
      [TEST_SCHEMA],
    );
    expect(inSchema.rows.map((r) => r.tablename)).toEqual(['items', 'jobs']);
  });

  it('is a no-op on re-run (skips already-applied files, no error)', async () => {
    const applied = await runMigrations(pool, { schema: TEST_SCHEMA });
    expect(applied).toEqual([]); // nothing new applied

    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM ${TEST_SCHEMA}.schema_migrations`,
    );
    expect(rows[0].n).toBe(3); // still exactly three
  });

  it('refuses when an applied file checksum drifts', async () => {
    // Corrupt the recorded checksum so the on-disk file no longer matches.
    await pool.query(
      `UPDATE ${TEST_SCHEMA}.schema_migrations
         SET checksum = 'deadbeef'
       WHERE filename = '0001_canonical_schema.sql'`,
    );
    await expect(runMigrations(pool, { schema: TEST_SCHEMA })).rejects.toThrow(
      /checksum mismatch/i,
    );
  });

  it('exposes applyPendingMigrations operating on a single client', async () => {
    // Programmatic entrypoint used by the global setup: takes a connected
    // client and a schema, applies pending migrations against it.
    await pool.query('DROP SCHEMA IF EXISTS migrate_client_test CASCADE');
    await pool.query('CREATE SCHEMA migrate_client_test');
    const client = await pool.connect();
    try {
      const applied = await applyPendingMigrations(client, {
        schema: 'migrate_client_test',
      });
      expect(applied).toEqual([
        '0001_canonical_schema.sql',
        '0002_jobs_queue.sql',
        '0003_worker_heartbeat.sql',
      ]);
      const again = await applyPendingMigrations(client, {
        schema: 'migrate_client_test',
      });
      expect(again).toEqual([]);
    } finally {
      client.release();
    }
    await pool.query('DROP SCHEMA IF EXISTS migrate_client_test CASCADE');
  });
});
