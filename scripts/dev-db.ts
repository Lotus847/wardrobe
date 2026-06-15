// Persistent local Postgres cluster for `pnpm dev` (no Docker, no accounts).
//
// Mirrors db/tests/helpers/pg-global-setup.ts, but PERSISTENT + FIXED: a single
// long-lived embedded-postgres cluster on a fixed port/dir so the whole app runs
// fully locally. The cluster data lives under $LOCAL_DATA_DIR/pgdata and is NEVER
// deleted (it survives across `pnpm dev` runs) — unlike the throwaway test helper.
//
// Windows-aware: the cluster is initialised with --encoding=UTF8 --locale=C
// because initdb on Windows defaults to WIN1252, which cannot store the UTF-8
// characters (em-dashes, arrows) in the migration comments.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMigrations } from '../db/scripts/migrate.js';

// Resolve paths from THIS file (import.meta.url), never from process.cwd(): the
// dev scripts must tolerate being launched from the lowercase `projects` cwd or
// any other directory.
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

// Load .env.local for standalone script runs (Next loads it itself for the app).
// Node 22 built-in; optional-chained so older runtimes don't crash.
try {
  process.loadEnvFile?.(resolve(REPO_ROOT, '.env.local'));
} catch {
  // .env.local may be absent (e.g. CI); the defaults below still boot.
}

const PORT = 54329;
const DB_NAME = 'wardrobe';

function dataDir(): string {
  const configured = process.env.LOCAL_DATA_DIR ?? './data';
  const base = isAbsolute(configured) ? configured : resolve(REPO_ROOT, configured);
  return resolve(base, 'pgdata');
}

let instance: EmbeddedPostgres | undefined;

/**
 * Boot (and, on first run, initialise) the persistent local Postgres cluster and
 * ensure the `wardrobe` database exists. Returns the running instance. Safe to
 * call once per process; the cluster stays up until stopDevDb().
 */
export async function bootDevDb(): Promise<EmbeddedPostgres> {
  if (instance) return instance;

  const databaseDir = dataDir();
  const firstRun = !existsSync(databaseDir);

  instance = new EmbeddedPostgres({
    databaseDir,
    user: 'postgres',
    password: 'postgres',
    port: PORT,
    persistent: true, // PERSISTENT: never wiped — cluster survives across dev runs.
    // Force UTF8 (with the C locale) so migrations/test rows round-trip on Windows,
    // whose initdb otherwise defaults the cluster encoding to WIN1252.
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: (msg) => console.error('[dev-db]', msg),
  });

  if (firstRun) {
    await instance.initialise();
  }
  await instance.start();

  // Ensure the app database exists. createDatabase throws if it already exists
  // (e.g. on every run after the first) — that's expected, so swallow it.
  try {
    await instance.createDatabase(DB_NAME);
  } catch {
    // database already exists — fine.
  }

  return instance;
}

/** Stop the cluster cleanly. Does NOT remove the data dir (it is persistent). */
export async function stopDevDb(): Promise<void> {
  if (!instance) return;
  try {
    await instance.stop();
  } finally {
    instance = undefined;
  }
}

// CLI entry: `tsx scripts/dev-db.ts` boots PG, applies migrations, then KEEPS the
// process alive so the cluster stays up (Ctrl-C / SIGTERM stops it cleanly).
const isMain =
  !!process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[dev-db] ${signal} -> stopping cluster...`);
    await stopDevDb();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  bootDevDb()
    .then(async () => {
      const url = process.env.DATABASE_URL_UNPOOLED;
      if (!url) {
        throw new Error(
          'DATABASE_URL_UNPOOLED is required (set it in .env.local).',
        );
      }
      const applied = await runMigrations(url);
      console.log(
        applied.length
          ? `[dev-db] migrations applied: ${applied.join(', ')}`
          : '[dev-db] no pending migrations',
      );
      console.log(`dev-db ready on ${PORT}`);
      // Keep the process alive so the cluster stays up. The signal handlers
      // above stop it cleanly; this no-op interval prevents the event loop
      // from draining and exiting.
      setInterval(() => {}, 1 << 30);
    })
    .catch(async (err) => {
      console.error('[dev-db] failed to boot:', err);
      await stopDevDb();
      process.exit(1);
    });
}
