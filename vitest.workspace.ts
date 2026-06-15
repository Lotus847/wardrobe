import { fileURLToPath } from 'node:url';
import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  {
    // root-level offline + scaffold smoke tests (no DB, no Docker)
    resolve: {
      // mirror tsconfig "@/*": ["./*"] so root-suite tests can import app code
      alias: {
        '@': fileURLToPath(new URL('.', import.meta.url)),
      },
    },
    test: {
      name: 'root',
      environment: 'node',
      include: ['test/**/*.test.ts'],
      setupFiles: ['./test/offline-setup.ts'],
    },
  },
  {
    // pure, DB-free domain functions — NO setup, NO container
    test: {
      name: 'core',
      environment: 'node',
      root: './core',
      include: ['src/**/*.test.ts'],
    },
  },
  {
    // DB-touching suites (schema/queue). Each test uses the shared getContainerPool()
    // singleton from db/tests/helpers/container.ts — ONE postgres:16-alpine container per
    // vitest worker, migrations applied once; there is NO separate global-setup file.
    // fileParallelism:false because the committing suites (queue-concurrency) and the
    // rolled-back suites share that one container and must not interleave on the jobs table.
    test: {
      name: 'db',
      environment: 'node',
      root: './db',
      include: ['tests/**/*.test.ts'],
      setupFiles: ['../test/offline-setup.ts'],
      fileParallelism: false,
    },
  },
  {
    // Worker suites reuse the SAME shared getContainerPool() singleton (one container per
    // vitest worker). fileParallelism:false for the same reason as `db`: the committing
    // worker-tick suite shares the container with the rolled-back suites.
    test: {
      name: 'worker',
      environment: 'node',
      root: './worker',
      include: ['tests/**/*.test.ts'],
      setupFiles: ['../test/offline-setup.ts'],
      fileParallelism: false,
    },
  },
]);
