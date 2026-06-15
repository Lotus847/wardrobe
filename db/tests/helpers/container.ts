import pg from 'pg';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { Pool } = pg;
type PoolClient = pg.PoolClient;

/**
 * Where the global setup writes the embedded-postgres connection URL as a
 * file fallback. Used when `process.env.TEST_DATABASE_URL` does NOT propagate
 * from the main globalSetup process into a forked test worker.
 */
export const TEST_DB_URL_FILE = join(tmpdir(), 'wardrobe-test-db-url');

/**
 * Resolve the embedded-postgres test connection URL. Prefers the environment
 * variable (set by the Vitest globalSetup in the main process); falls back to
 * the file the globalSetup also writes, in case env does not propagate to a
 * forked worker.
 */
function resolveTestDatabaseUrl(): string {
  const fromEnv = process.env.TEST_DATABASE_URL;
  if (fromEnv) return fromEnv;
  if (existsSync(TEST_DB_URL_FILE)) {
    const fromFile = readFileSync(TEST_DB_URL_FILE, 'utf8').trim();
    if (fromFile) return fromFile;
  }
  throw new Error(
    'TEST_DATABASE_URL is not set and no fallback file was found. ' +
      'The embedded-postgres globalSetup (db/tests/helpers/pg-global-setup.ts) ' +
      'must run before any DB-touching test.',
  );
}

// --- Shared lazy singleton pool (one per test worker process) ----------------
// Every DB/worker test imports `getContainerPool` / `withRolledBackClient` from
// this module. These EXACT exported symbol names are the contract for Part 4.

let sharedPool: pg.Pool | undefined;

/**
 * Lazy module-level SINGLETON pg.Pool, built on first call from the embedded
 * postgres URL provisioned by the Vitest globalSetup. Every subsequent call
 * reuses the same pool. Async to preserve the original (container-era) contract
 * — callers `await getContainerPool()`, typically once in `beforeAll`.
 */
export async function getContainerPool(): Promise<pg.Pool> {
  if (!sharedPool) {
    sharedPool = new Pool({ connectionString: resolveTestDatabaseUrl() });
  }
  return sharedPool;
}

/**
 * Check out a client from the shared pool, BEGIN, run `fn`, ALWAYS ROLLBACK,
 * release. Nothing the body writes persists between tests, so real CHECK / FK /
 * partial-unique constraints fire without leaving state behind.
 */
export async function withRolledBackClient(
  fn: (client: PoolClient) => Promise<void>,
): Promise<void> {
  const pool = await getContainerPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

// --- Backwards-compatible shims for the original Testcontainers contract ------
// Some tasks reference `startSchemaContainer` / the `ContainerHandle` interface
// (with `.pool`, `.inRolledBackTx`, `.stop`). Under embedded-postgres the
// cluster lifecycle is owned by the globalSetup, so these are thin adapters
// over the shared pool rather than per-call containers.

export interface ContainerHandle {
  pool: pg.Pool;
  /** Run `fn` inside a transaction that is ALWAYS rolled back. */
  inRolledBackTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T>;
  /** No-op under embedded-postgres: the global setup owns cluster teardown. */
  stop(): Promise<void>;
}

async function inRolledBackTx<T>(
  pool: pg.Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    return await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/**
 * Return a handle over the shared embedded-postgres pool. Kept for API
 * compatibility with the original Testcontainers helper; the cluster itself is
 * started/stopped by the Vitest globalSetup, so `stop()` here only ends the
 * shared pool.
 */
export async function startSchemaContainer(): Promise<ContainerHandle> {
  const pool = await getContainerPool();
  return {
    pool,
    inRolledBackTx: (fn) => inRolledBackTx(pool, fn),
    stop: async () => {
      sharedPool = undefined;
      await pool.end();
    },
  };
}
