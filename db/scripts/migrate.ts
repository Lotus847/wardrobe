import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;
type PoolClient = pg.PoolClient;

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '..', 'migrations');

export interface MigrateOptions {
  /**
   * The Postgres schema migrations are applied into (via `search_path`), and
   * where the `schema_migrations` bookkeeping table lives. Defaults to
   * `public`. Tests use a throwaway schema for isolation.
   */
  schema?: string;
}

function checksum(sql: string): string {
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

/** A bare Postgres identifier (no quoting needed): letters, digits, underscore. */
function assertSafeSchema(schema: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
    throw new Error(`Invalid schema name: ${schema}`);
  }
}

function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

/**
 * Apply every pending db/migrations/*.sql in lexical order against an already
 * connected client. Idempotent:
 *  - records each applied file in `schema_migrations(filename, applied_at, checksum)`
 *  - skips files already recorded
 *  - verifies the recorded checksum matches the on-disk file; throws on drift
 *  - applies each file inside its own transaction (BEGIN … COMMIT/ROLLBACK)
 *
 * Returns the list of filenames newly applied this run (empty on a no-op re-run).
 *
 * This is the shared core used by BOTH the CLI entrypoint and the Vitest
 * global setup, so the apply logic lives in exactly one place.
 */
export async function applyPendingMigrations(
  client: PoolClient,
  opts: MigrateOptions = {},
): Promise<string[]> {
  const schema = opts.schema ?? 'public';
  assertSafeSchema(schema);

  await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);

  await client.query(`
    CREATE TABLE IF NOT EXISTS ${schema}.schema_migrations (
      filename   TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ DEFAULT now(),
      checksum   TEXT
    )
  `);

  const files = migrationFiles();

  const { rows } = await client.query<{ filename: string; checksum: string }>(
    `SELECT filename, checksum FROM ${schema}.schema_migrations`,
  );
  const recorded = new Map(rows.map((r) => [r.filename, r.checksum]));

  const applied: string[] = [];
  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    const sum = checksum(sql);

    if (recorded.has(file)) {
      if (recorded.get(file) !== sum) {
        throw new Error(
          `Migration checksum mismatch for ${file}: recorded ${recorded.get(file)} != on-disk ${sum}`,
        );
      }
      continue; // already applied, unchanged -> skip
    }

    try {
      await client.query('BEGIN');
      // Re-assert search_path inside the txn so the migration body and the
      // bookkeeping insert target the intended schema.
      await client.query(`SET LOCAL search_path TO ${schema}`);
      await client.query(sql);
      await client.query(
        `INSERT INTO ${schema}.schema_migrations (filename, checksum) VALUES ($1, $2)`,
        [file, sum],
      );
      await client.query('COMMIT');
      applied.push(file);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
  return applied;
}

/**
 * Convenience wrapper: apply pending migrations against a connection string OR
 * an existing pg.Pool. Checks out one client, delegates to
 * applyPendingMigrations, and (when given a connection string) owns the pool's
 * lifecycle. Returns the newly applied filenames.
 */
export async function runMigrations(
  target: string | pg.Pool,
  opts: MigrateOptions = {},
): Promise<string[]> {
  const ownsPool = typeof target === 'string';
  const pool = ownsPool ? new Pool({ connectionString: target }) : target;
  const client = await pool.connect();
  try {
    return await applyPendingMigrations(client, opts);
  } finally {
    client.release();
    if (ownsPool) await pool.end();
  }
}

// CLI entry: `tsx db/scripts/migrate.ts` -> applies against DATABASE_URL_UNPOOLED.
const isMain =
  !!process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const url = process.env.DATABASE_URL_UNPOOLED;
  if (!url) {
    console.error('DATABASE_URL_UNPOOLED is required to run migrations.');
    process.exit(1);
  }
  runMigrations(url)
    .then((applied) => {
      console.log(
        applied.length ? `Applied: ${applied.join(', ')}` : 'No pending migrations.',
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
