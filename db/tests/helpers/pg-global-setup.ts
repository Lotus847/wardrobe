import EmbeddedPostgres from 'embedded-postgres';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../../scripts/migrate.js';
import { TEST_DB_URL_FILE } from './container.js';

// Vitest globalSetup runs ONCE in the main process, BEFORE the test worker
// pool is forked. It boots a real (embedded) PostgreSQL cluster, creates a
// throwaway `wardrobe_test` database, applies every migration, and exposes the
// connection URL to the forked workers via:
//   1. process.env.TEST_DATABASE_URL  (inherited by forked workers), AND
//   2. a temp file (TEST_DB_URL_FILE) as a robust fallback if env does not
//      propagate.

const DB_NAME = 'wardrobe_test';

let instance: EmbeddedPostgres | undefined;
let dataDir: string | undefined;

export async function setup(): Promise<void> {
  dataDir = mkdtempSync(join(tmpdir(), 'wardrobe-pgtest-'));
  // High, randomised port to avoid clashing with any local Postgres.
  const port = 50000 + Math.floor(Math.random() * 10000);

  instance = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    // initdb on Windows defaults the cluster encoding to WIN1252, which cannot
    // store the UTF-8 characters (em-dashes, arrows) in the migration comments.
    // Force a UTF8 cluster (with the C locale to avoid Windows locale/UTF8
    // conflicts) so every migration and test row round-trips correctly.
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    // Keep startup quiet; surface failures only.
    onLog: () => {},
    onError: (msg) => console.error('[embedded-pg]', msg),
  });

  await instance.initialise();
  await instance.start();
  await instance.createDatabase(DB_NAME);

  const url = `postgresql://postgres:postgres@localhost:${port}/${DB_NAME}`;

  // Apply ALL migrations once so every test sees the full schema.
  const applied = await runMigrations(url);
  console.log(
    `[embedded-pg] ready on port ${port}; migrations applied: ` +
      (applied.length ? applied.join(', ') : '(none)'),
  );

  // Expose to forked workers two ways (env + file fallback).
  process.env.TEST_DATABASE_URL = url;
  writeFileSync(TEST_DB_URL_FILE, url, 'utf8');
}

export async function teardown(): Promise<void> {
  try {
    if (instance) await instance.stop();
  } finally {
    // On Windows the postgres process can keep file handles open for a brief
    // moment after stop(), so an immediate rmSync hits EBUSY. Retry, and never
    // let throwaway-dir cleanup (a persistent:false cluster in os.tmpdir())
    // fail the test run.
    if (dataDir) {
      try {
        rmSync(dataDir, {
          recursive: true,
          force: true,
          maxRetries: 10,
          retryDelay: 200,
        });
      } catch (err) {
        console.warn('[embedded-pg] could not remove temp data dir (left for OS to reap):', err);
      }
    }
    try {
      rmSync(TEST_DB_URL_FILE, { force: true });
    } catch {
      // best-effort cleanup
    }
  }
}
