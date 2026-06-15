import { fileURLToPath } from 'node:url';
import { defineWorkspace } from 'vitest/config';

// Absolute repo root (this file's directory). Using absolute paths for project
// roots / setup / globalSetup makes resolution independent of the cwd vitest is
// launched from, so `pnpm --filter @wardrobe/db test` (cwd = ./db) and a
// root-level `vitest --project db` both resolve the same files.
const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const fromRoot = (p: string) => fileURLToPath(new URL(p, import.meta.url));

const offlineSetup = fromRoot('./test/offline-setup.ts');
const pgGlobalSetup = fromRoot('./db/tests/helpers/pg-global-setup.ts');

export default defineWorkspace([
  {
    // root-level offline + scaffold smoke tests (no DB, no Docker)
    resolve: {
      // mirror tsconfig "@/*": ["./*"] so root-suite tests can import app code
      alias: {
        '@': repoRoot,
      },
    },
    test: {
      name: 'root',
      environment: 'node',
      include: ['test/**/*.test.ts', 'lib/**/*.test.ts'],
      setupFiles: [offlineSetup],
    },
  },
  {
    // pure, DB-free domain functions — NO setup, NO container
    test: {
      name: 'core',
      environment: 'node',
      root: fromRoot('./core'),
      include: ['src/**/*.test.ts'],
    },
  },
  {
    // DB-touching suites (schema/queue). A single embedded-postgres cluster is
    // started ONCE by the globalSetup (db/tests/helpers/pg-global-setup.ts) in
    // the main process — it applies all migrations and exports TEST_DATABASE_URL.
    // Each test reuses the shared getContainerPool() singleton from
    // db/tests/helpers/container.ts. pool:'forks' + singleFork serialises the
    // suites so the committing tests (queue-concurrency) and the rolled-back
    // suites share that one cluster without interleaving on the jobs table.
    test: {
      name: 'db',
      environment: 'node',
      root: fromRoot('./db'),
      include: ['tests/**/*.test.ts'],
      setupFiles: [offlineSetup],
      globalSetup: [pgGlobalSetup],
      pool: 'forks',
      poolOptions: { forks: { singleFork: true } },
    },
  },
  {
    // Worker suites reuse the SAME embedded-postgres cluster via the shared
    // globalSetup (db/tests/helpers/pg-global-setup.ts) and getContainerPool()
    // singleton. pool:'forks' + singleFork for the same reason as `db`: the
    // committing worker-tick suite shares the cluster with the rolled-back suites.
    test: {
      name: 'worker',
      environment: 'node',
      root: fromRoot('./worker'),
      include: ['tests/**/*.test.ts'],
      setupFiles: [offlineSetup],
      globalSetup: [pgGlobalSetup],
      pool: 'forks',
      poolOptions: { forks: { singleFork: true } },
    },
  },
]);
