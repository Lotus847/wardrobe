// `pnpm dev` orchestrator: boot persistent local Postgres -> migrate -> seed (if
// the DB is empty) -> `next dev`, all on localhost with no accounts.
//
// Order (plan Part 1 / L3):
//   1. bootDevDb()                      — persistent embedded-postgres on :54329
//   2. runMigrations(DATABASE_URL_UNPOOLED)
//   3. if `SELECT count(*) FROM items` is 0, run the seed (db/scripts/seed.ts)
//   4. spawn `next dev` (inherits stdio)
//   5. on exit/signals, stopDevDb()
//
// Paths resolve from import.meta.url (never process.cwd()) so the lowercase
// `projects` cwd is tolerated. .env.local is loaded via Node 22's loadEnvFile.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import pg from 'pg';
import { bootDevDb, stopDevDb } from './dev-db.js';
import { runMigrations } from '../db/scripts/migrate.js';
import { ensureModel } from './fetch-model.js';

const { Pool } = pg;

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

try {
  process.loadEnvFile?.(resolve(REPO_ROOT, '.env.local'));
} catch {
  // .env.local may be absent; defaults still boot.
}

let nextProc: ChildProcess | undefined;
let shuttingDown = false;

async function shutdown(code = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (nextProc && !nextProc.killed) {
    nextProc.kill();
  }
  await stopDevDb();
  process.exit(code);
}

/** Seed the demo wardrobe iff the DB is empty. No-op (with a notice) until the
 * seed module exists (Part 3 / Task S1) — keeps `pnpm dev` working before then. */
async function seedIfEmpty(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString });
  try {
    const { rows } = await pool.query<{ count: string }>('SELECT count(*) FROM items');
    const count = Number(rows[0]?.count ?? '0');
    if (count > 0) {
      console.log(`[dev] items table has ${count} rows — skipping seed`);
      return;
    }
    // Resolve the seed module dynamically so this file builds/runs before
    // db/scripts/seed.ts exists; once Task S1 lands it is picked up automatically.
    const seedPath = resolve(REPO_ROOT, 'db', 'scripts', 'seed.ts');
    if (!existsSync(seedPath)) {
      console.log(
        '[dev] items table is empty and db/scripts/seed.ts not present yet — skipping seed (Task S1 pending)',
      );
      return;
    }
    console.log('[dev] items table is empty — seeding demo wardrobe...');
    const mod = (await import(pathToFileURL(seedPath).href)) as { seed?: () => Promise<void> };
    if (typeof mod.seed !== 'function') {
      console.warn('[dev] db/scripts/seed.ts has no exported seed() — skipping');
      return;
    }
    await mod.seed();
    console.log('[dev] seed complete');
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  const unpooled = process.env.DATABASE_URL_UNPOOLED;
  if (!unpooled) {
    throw new Error('DATABASE_URL_UNPOOLED is required (set it in .env.local).');
  }

  // (1) persistent local Postgres
  await bootDevDb();

  // (2) migrate
  const applied = await runMigrations(unpooled);
  console.log(
    applied.length
      ? `[dev] migrations applied: ${applied.join(', ')}`
      : '[dev] no pending migrations',
  );

  // (3) seed when empty
  await seedIfEmpty(unpooled);

  // (3b) pre-download the local CLIP vision model out-of-band (Next's patched
  // fetch can't buffer the ~350MB weights). Fail-soft: cataloging falls back to
  // color-only if this is skipped. Fast no-op once the weights are cached.
  try {
    await ensureModel();
  } catch (e) {
    console.warn('[dev] vision model prefetch skipped (cataloging will color-only):', (e as Error)?.message);
  }

  // (4) next dev (inherits stdio so its output streams to this terminal)
  console.log('[dev] starting next dev on http://localhost:3000 ...');
  nextProc = spawn('pnpm', ['exec', 'next', 'dev'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    shell: true,
    windowsHide: true, // do NOT pop a separate console window on Windows
  });

  // (5) tie lifecycles together
  nextProc.on('exit', (code) => {
    void shutdown(code ?? 0);
  });
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

main().catch(async (err) => {
  console.error('[dev] fatal:', err);
  await shutdown(1);
});
