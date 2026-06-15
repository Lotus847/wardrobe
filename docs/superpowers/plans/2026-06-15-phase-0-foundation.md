# Wardrobe App — Phase 0 (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the foundation of the wardrobe app — the Neon Postgres schema, a durable jobs queue driven by a local worker, the Next.js app shell, and the shared cohesion engine — all under test.

**Architecture:** Local-first hybrid. A Next.js app (Vercel) and a local Node worker never call each other directly; they rendezvous through a `jobs` table in Neon Postgres. Phase 0 builds only this spine — no user-facing features yet.

**Tech Stack:** Next.js 15 (App Router) + React 19 + TypeScript (strict), Tailwind CSS + shadcn/ui, pnpm, Vitest, node-postgres (`pg`), plain numbered SQL migrations, Testcontainers (Docker) for real-Postgres tests.

**Prerequisites:** Node 22, pnpm, Docker Desktop (required for the Testcontainers schema + concurrency tests), and a Neon database (a pooled `DATABASE_URL` and a direct `DATABASE_URL_UNPOOLED`).

---

## File Structure

C:\Users\chiov\Projects\wardrobe\
├── package.json                      # root = Next.js app; "packageManager": pnpm@9.15.4; scripts: dev/build/migrate/test/typecheck
├── pnpm-workspace.yaml               # workspace globs: ".", "worker", "db", "core"
├── pnpm-lock.yaml                    # committed lockfile (single source of dep truth)
├── .nvmrc                            # "22.20.0" — pins Node for the worker host + CI
├── tsconfig.base.json                # shared strict TS config; path aliases @wardrobe/db, @wardrobe/core, @/*
├── tsconfig.json                     # app tsconfig; extends base; moduleResolution "bundler", jsx preserve
├── next.config.ts                    # Next 15 config; serverExternalPackages: ["pg"]; images: Blob host allowlist
├── tailwind.config.ts                # Tailwind content globs (app/**, components/**); neutral-anchored theme tokens
├── postcss.config.mjs                # tailwindcss + autoprefixer
├── components.json                   # shadcn/ui config (style, aliases, tailwind paths)
├── middleware.ts                     # trivial passphrase-cookie gate (Node runtime); redirects unauth → /unlock
├── .env.local.example                # documents DATABASE_URL (pooled), BLOB_READ_WRITE_TOKEN; real .env.local git-ignored
├── .gitignore                        # adds: .env*, !*.example, .next/, node_modules/, worker/.env, coverage/
├── vitest.workspace.ts               # Vitest workspace: core (node, no setup), db (node + container setup), worker, app
├── README.md                         # (exists) project overview
│
├── app/                              # Next.js App Router (RSC default) — PHASE 0 = SHELL ONLY
│   ├── layout.tsx                    # root layout: html/body, Tailwind globals, <Toaster/> (sonner), nav chrome
│   ├── globals.css                   # Tailwind base/components/utilities + shadcn CSS vars
│   ├── page.tsx                      # home shell: "worker last seen" placeholder + nav to the five screens
│   ├── unlock/page.tsx               # passphrase entry form; sets the unlock cookie via a Server Action
│   ├── wardrobe/page.tsx             # Screen 1 shell (empty state, RSC reads items via db — Phase 1 fills)
│   ├── discover/page.tsx             # Screen 2 shell placeholder
│   ├── cart/page.tsx                 # Screen 3 shell placeholder
│   ├── outfits/page.tsx              # Screen 5/Home shell placeholder (per-climate toggle stub)
│   ├── settings/page.tsx             # Settings shell placeholder
│   └── api/
│       └── jobs/status/route.ts      # GET ?ids= — Node runtime; reads jobs.status for UI poll (pull-based result delivery)
│
├── lib/                              # app-only glue (server components/actions); imports @wardrobe/db
│   ├── db.ts                         # re-exports the POOLED pg pool (DATABASE_URL) for RSC/Server Actions; runtime "nodejs"
│   ├── auth.ts                       # passphrase-cookie helpers (set/verify) used by middleware + unlock action
│   └── queries.ts                    # tagged unstable_cache read-wrappers + revalidateTag tags (Phase-0 stubs)
│
├── components/
│   └── ui/                           # shadcn-generated: button.tsx, card.tsx, sonner.tsx (Phase-0 set only)
│
├── core/                             # @wardrobe/core — PURE, DB-FREE domain functions (no pg, no fetch, no env)
│   ├── package.json                  # name "@wardrobe/core"; type module; vitest
│   ├── tsconfig.json                 # extends base
│   └── src/
│       ├── index.ts                  # public barrel for the package
│       └── cohesion/
│           ├── types.ts              # CohesionInput / CohesionItem / Stage1Result types (the SET-of-items palette contract)
│           ├── color.ts              # hexToHsv(), hueDistanceDeg() with 350↔10 wrap, neutral detection
│           ├── gates.ts              # fitGate(), formalityGate(), climateGate() — boolean hard gates, run BEFORE scoring
│           ├── stage1.ts             # scoreCohesionStage1(input): deterministic [0,1] palette score (THE most-reused unit)
│           ├── stage1.test.ts        # TDD: HSV table incl 0/360 wrap + malformed hex; gates-before-scoring; both call shapes
│           └── color.test.ts         # TDD: HSV conversion + hue-distance wrap edge cases
│
├── db/                               # @wardrobe/db — shared SQL + pg factories + the Zod enum mirror
│   ├── package.json                  # name "@wardrobe/db"; scripts: migrate, test
│   ├── tsconfig.json                 # extends base; moduleResolution NodeNext
│   ├── ztypes.ts                     # THE single Zod-enum mirror of every Postgres ENUM + inferred TS types
│   ├── pool.ts                       # pooled pg.Pool factory (DATABASE_URL) for Vercel/Next server code
│   ├── client.ts                     # direct/unpooled pg pool (DATABASE_URL_UNPOOLED) for the worker; 10s connect timeout
│   ├── cold-start.ts                 # withColdStartRetry(): exactly-one first-query retry for Neon scale-to-zero
│   ├── queue.ts                      # enqueueJob(), claimNextJob(), reapStaleJobs(), heartbeat() — the queue primitives
│   ├── migrations/
│   │   ├── 0001_canonical_schema.sql # §Data Model SQL VERBATIM: pgcrypto, all enums, all tables, FK back-patch, CHECK, indexes
│   │   └── 0002_jobs_queue.sql       # §Infrastructure jobs DDL: job_type/job_status, jobs table, idx_jobs_due, idx_jobs_dedupe
│   ├── scripts/
│   │   └── migrate.ts                # applies pending .sql in order; records in schema_migrations; idempotent; per-file txn
│   └── tests/
│       ├── helpers/container.ts      # spins postgres:16-alpine via @testcontainers/postgresql; runs migrations; per-test rollback
│       ├── schema.test.ts            # chk_rec_linkage (owned+active rejected), FK/partial-unique, ENUMs, gen_random_uuid (real PG)
│       └── queue-concurrency.test.ts # THE required group: SKIP LOCKED race, advisory-lock overlap, reaper-once, dedupe no-op, cold-start retry
│
├── worker/                           # @wardrobe/worker — local one-shot Node tick; imports @wardrobe/db + @wardrobe/core
│   ├── package.json                  # name "@wardrobe/worker"; scripts: tick (tsx src/index.ts), test
│   ├── tsconfig.json                 # extends base; moduleResolution NodeNext
│   ├── .env.example                  # DATABASE_URL_UNPOOLED, ANTHROPIC_API_KEY (Phase 1), BLOB_READ_WRITE_TOKEN
│   ├── src/
│   │   ├── index.ts                  # entry: assertSecrets → connect → runTick → exit(0); refuses (exit≠0) if secrets missing
│   │   ├── tick.ts                   # runTick(): pg_try_advisory_lock → reapStaleJobs → bounded drain (≤25 jobs/≤4min) → release
│   │   ├── lock.ts                   # acquireSessionLock()/releaseSessionLock() via pg_try_advisory_lock (overlap guard)
│   │   ├── handlers/index.ts         # JobHandler registry: job_type → handler; Phase-0 stubs that mark done (no real work yet)
│   │   ├── log.ts                    # appendRunLog(): append-only data/run_log.txt heartbeat line per tick
│   │   └── env.ts                    # assertSecrets(): DATABASE_URL_UNPOOLED + (Phase1) ANTHROPIC_API_KEY required
│   ├── ops/
│   │   ├── run-hidden.vbs            # WshShell.Run(cmd,0,True) — hidden window + wait; the no-popup wrapper
│   │   └── register-task.ps1         # registers ClaudeWardrobeWorker (5-min, StartWhenAvailable, points at wscript+VBS)
│   └── tests/
│       └── tick.test.ts              # bounded-drain + advisory-lock-held behavior against the shared container helper
│
└── docs/superpowers/specs/2026-06-15-wardrobe-builder-design.md   # (exists) the design spec / source of truth

---

## Tasks

Tasks are grouped into ordered parts; execute top-to-bottom. Within each part follow the bite-sized TDD steps exactly — the failing test comes first.
### Part 1 — Project scaffold & tooling (pnpm workspace, Next.js/TS-strict/Tailwind/shadcn, Vitest workspace, env files, pg factories, ztypes mirror, passphrase gate, build smoke test)

> **Branch first (do once, before Task 1).** All work in this group lands on `phase-0/foundation`, never `main`.
> ```powershell
> git checkout -b phase-0/foundation
> ```
> Verify: `git branch --show-current` prints `phase-0/foundation`.
>
> **Repo facts (verified 2026-06-15):** `C:\Users\chiov\Projects\wardrobe` is a git repo on `main` containing only `.gitignore`, `README.md`, `docs/`. Node `v22.20.0` and `C:\Program Files\nodejs\corepack.cmd` are present. pnpm is NOT yet activated. Docker Desktop is NOT installed (DB/Testcontainers tests belong to other groups; this group's tests are pure/offline).
>
> **Gotcha baked into Task 8:** the existing `.gitignore` has `!.env.example` (singular) but the canon ships `.env.local.example` and `worker/.env.example`. The `.env.*` rule would ignore `.env.local.example`. Task 8 fixes the negation to `!*.example`.

---

#### Task 1 — Activate pnpm, init root workspace + strict TS base

**Files:** create `C:\Users\chiov\Projects\wardrobe\package.json`, `C:\Users\chiov\Projects\wardrobe\pnpm-workspace.yaml`, `C:\Users\chiov\Projects\wardrobe\.nvmrc`, `C:\Users\chiov\Projects\wardrobe\tsconfig.base.json`, `C:\Users\chiov\Projects\wardrobe\tsconfig.json`

- [ ] **Activate pnpm via corepack (NOT `npm i -g pnpm`).** Run:
  ```powershell
  corepack enable pnpm
  corepack prepare pnpm@9.15.4 --activate
  pnpm --version
  ```
  Expected final line: `9.15.4`. (If corepack errors on a signature check, re-run `corepack prepare pnpm@9.15.4 --activate` once.)

- [ ] Create `.nvmrc` with exactly one line:
  ```
  22.20.0
  ```

- [ ] Create root `package.json` (root IS the Next.js app). Use this exact content:
  ```json
  {
    "name": "wardrobe",
    "version": "0.0.0",
    "private": true,
    "packageManager": "pnpm@9.15.4",
    "engines": { "node": ">=22.18 <23" },
    "type": "module",
    "scripts": {
      "dev": "next dev",
      "build": "next build",
      "start": "next start",
      "lint": "next lint",
      "typecheck": "tsc -p tsconfig.json --noEmit",
      "migrate": "tsx db/scripts/migrate.ts",
      "test": "vitest run",
      "pretest": "node scripts/assert-test-env.mjs"
    }
  }
  ```

- [ ] Create `pnpm-workspace.yaml` with exactly:
  ```yaml
  packages:
    - "."
    - "worker"
    - "db"
    - "core"
  ```

- [ ] Create `tsconfig.base.json` (shared strict config; path aliases mirror workspace names):
  ```json
  {
    "compilerOptions": {
      "target": "ES2022",
      "lib": ["ES2022"],
      "module": "ESNext",
      "moduleResolution": "bundler",
      "strict": true,
      "noUncheckedIndexedAccess": true,
      "esModuleInterop": true,
      "skipLibCheck": true,
      "forceConsistentCasingInFileNames": true,
      "resolveJsonModule": true,
      "isolatedModules": true,
      "declaration": true,
      "baseUrl": ".",
      "paths": {
        "@wardrobe/db": ["./db/index.ts"],
        "@wardrobe/db/*": ["./db/*"],
        "@wardrobe/core": ["./core/src/index.ts"],
        "@/*": ["./*"]
      }
    }
  }
  ```

- [ ] Create app `tsconfig.json` (extends base; Next/bundler/jsx). Use exactly:
  ```json
  {
    "extends": "./tsconfig.base.json",
    "compilerOptions": {
      "lib": ["ES2022", "DOM", "DOM.Iterable"],
      "jsx": "preserve",
      "allowJs": true,
      "noEmit": true,
      "incremental": true,
      "plugins": [{ "name": "next" }],
      "module": "ESNext",
      "moduleResolution": "bundler"
    },
    "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
    "exclude": ["node_modules", "worker", "db", "core"]
  }
  ```

- [ ] **Run-to-fail (proves nothing installed yet):**
  ```powershell
  pnpm typecheck
  ```
  Expected: fails — `tsc` is not installed (error like `'tsc' is not recognized` / `Command "tsc" not found`). This confirms deps are still missing; we install them in Task 2.

- [ ] **Commit:**
  ```powershell
  git add package.json pnpm-workspace.yaml .nvmrc tsconfig.base.json tsconfig.json
  git commit -m @'
  chore(repo): pnpm workspace + strict tsconfig base

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 2 — Install root app dependencies (Next 15 / React 19 / TS / Tailwind / Vitest / pg / zod)

**Files:** modifies `C:\Users\chiov\Projects\wardrobe\package.json` (dep blocks), creates `C:\Users\chiov\Projects\wardrobe\pnpm-lock.yaml`

- [ ] Install runtime + dev deps at the ROOT (exact versions from the toolchain doc):
  ```powershell
  pnpm add next@15.1.6 react@19.0.x react-dom@19.0.x
  pnpm add zod@3.24.x pg@8.13.x
  pnpm add -D typescript@5.7.x @types/node@22.x @types/react@19.x @types/react-dom@19.x
  pnpm add -D tailwindcss@3.4.x postcss@8.4.x autoprefixer@10.4.x
  pnpm add -D vitest@2.1.x
  pnpm add -D @types/pg@8.11.x tsx@4.19.x
  ```

- [ ] **Run-to-pass (deps resolve + lockfile written):**
  ```powershell
  pnpm install
  ```
  Expected: ends with `Done in ...` and no `ERR_PNPM_*`. Confirm the lockfile exists:
  ```powershell
  Test-Path pnpm-lock.yaml
  ```
  Expected: `True`.

- [ ] **Run-to-pass (tsc now resolves; empty app typechecks):**
  ```powershell
  pnpm typecheck
  ```
  Expected: exit 0, no output (no `.ts`/`.tsx` files to check yet besides configs). If `tsc` complains it found no inputs, that is acceptable — the command exits 0.

- [ ] **Commit:**
  ```powershell
  git add package.json pnpm-lock.yaml
  git commit -m @'
  chore(repo): root app deps (next 15, react 19, ts 5.7, tailwind, vitest, pg, zod)

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 3 — Per-package skeletons for core / db / worker + cross-links

**Files:** create `core/package.json`, `core/tsconfig.json`, `core/src/index.ts`; `db/package.json`, `db/tsconfig.json`, `db/index.ts`; `worker/package.json`, `worker/tsconfig.json`, `worker/src/index.ts` (all under `C:\Users\chiov\Projects\wardrobe\`)

- [ ] Create `core/package.json`:
  ```json
  {
    "name": "@wardrobe/core",
    "version": "0.0.0",
    "private": true,
    "type": "module",
    "main": "src/index.ts",
    "scripts": { "test": "vitest run", "typecheck": "tsc -p tsconfig.json --noEmit" }
  }
  ```
- [ ] Create `core/tsconfig.json`:
  ```json
  {
    "extends": "../tsconfig.base.json",
    "compilerOptions": { "rootDir": "src", "outDir": "dist", "noEmit": true },
    "include": ["src/**/*.ts"]
  }
  ```
- [ ] Create `core/src/index.ts` (Phase-0 placeholder barrel; the cohesion group fills it):
  ```ts
  // @wardrobe/core public barrel. Pure, DB-free domain functions land here.
  export const CORE_PACKAGE = '@wardrobe/core' as const;
  ```

- [ ] Create `db/package.json`:
  ```json
  {
    "name": "@wardrobe/db",
    "version": "0.0.0",
    "private": true,
    "type": "module",
    "main": "index.ts",
    "scripts": {
      "migrate": "tsx scripts/migrate.ts",
      "test": "vitest run",
      "typecheck": "tsc -p tsconfig.json --noEmit"
    }
  }
  ```
- [ ] Create `db/tsconfig.json` (worker/db use NodeNext per the file tree):
  ```json
  {
    "extends": "../tsconfig.base.json",
    "compilerOptions": { "module": "NodeNext", "moduleResolution": "NodeNext", "noEmit": true },
    "include": ["**/*.ts"],
    "exclude": ["node_modules"]
  }
  ```
- [ ] Create `db/index.ts` (barrel that the app + worker import via `@wardrobe/db`; `ztypes` arrives in Task 9):
  ```ts
  // @wardrobe/db public barrel: enum mirror, pool/client factories, queue primitives.
  export * from './ztypes.js';
  ```
  > Note: this line will not typecheck until `db/ztypes.ts` exists (Task 9). To keep Task 3 green, temporarily comment it out:
  ```ts
  // export * from './ztypes.js';  // re-enabled in Task 9
  export const DB_PACKAGE = '@wardrobe/db' as const;
  ```

- [ ] Create `worker/package.json`:
  ```json
  {
    "name": "@wardrobe/worker",
    "version": "0.0.0",
    "private": true,
    "type": "module",
    "main": "src/index.ts",
    "scripts": {
      "tick": "tsx src/index.ts",
      "test": "vitest run",
      "typecheck": "tsc -p tsconfig.json --noEmit"
    }
  }
  ```
- [ ] Create `worker/tsconfig.json`:
  ```json
  {
    "extends": "../tsconfig.base.json",
    "compilerOptions": { "module": "NodeNext", "moduleResolution": "NodeNext", "noEmit": true },
    "include": ["src/**/*.ts", "tests/**/*.ts"],
    "exclude": ["node_modules"]
  }
  ```
- [ ] Create `worker/src/index.ts` (Phase-0 placeholder entry; the worker group replaces it):
  ```ts
  // @wardrobe/worker one-shot entry. Real tick/lock/handlers land in the worker group.
  export async function main(): Promise<void> {
    // Phase-0 placeholder: real assertSecrets -> connect -> runTick -> exit(0) lands later.
  }
  ```

- [ ] Install per-package deps + workspace cross-links (no publish):
  ```powershell
  pnpm --filter @wardrobe/db    add pg@8.13.x zod@3.24.x
  pnpm --filter @wardrobe/db    add -D tsx@4.19.x @types/pg@8.11.x vitest@2.1.x
  pnpm --filter @wardrobe/core  add -D vitest@2.1.x
  pnpm --filter @wardrobe/worker add pg@8.13.x
  pnpm --filter @wardrobe/worker add -D tsx@4.19.x vitest@2.1.x
  pnpm --filter @wardrobe/worker add @wardrobe/db@workspace:* @wardrobe/core@workspace:*
  ```
  > Testcontainers deps (`testcontainers@10.x`, `@testcontainers/postgresql@10.x`) belong to the DB/queue test group, not this scaffold group — do not add them here.

- [ ] **Run-to-pass (whole workspace typechecks; cross-links resolve):**
  ```powershell
  pnpm -r typecheck
  ```
  Expected: each package prints its `typecheck` script and exits 0 (no errors). `pnpm -r` runs the `typecheck` script in every package that has one.

- [ ] **Commit:**
  ```powershell
  git add core db worker pnpm-lock.yaml package.json
  git commit -m @'
  chore(repo): core/db/worker package skeletons + workspace cross-links

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 4 — Vitest workspace config + offline guard + test-env assertion (TDD)

**Files:** create `C:\Users\chiov\Projects\wardrobe\vitest.workspace.ts`, `C:\Users\chiov\Projects\wardrobe\scripts\assert-test-env.mjs`, `C:\Users\chiov\Projects\wardrobe\test\offline-setup.ts`, and the failing-first test `C:\Users\chiov\Projects\wardrobe\test\offline-guard.test.ts`

- [ ] **Failing test first.** Create `test/offline-guard.test.ts` — asserts the global fetch interceptor throws on any unregistered URL:
  ```ts
  import { describe, it, expect } from 'vitest';

  describe('offline guarantee', () => {
    it('throws on any real network fetch', async () => {
      await expect(fetch('https://example.com')).rejects.toThrow(/offline|unregistered URL/i);
    });
  });
  ```

- [ ] Create `vitest.workspace.ts` (Vitest workspace: pure `core` with no setup; `db`/`worker` node + offline guard; root `test/` carries the offline-guard suite):
  ```ts
  import { defineWorkspace } from 'vitest/config';

  export default defineWorkspace([
    {
      // root-level offline + scaffold smoke tests (no DB, no Docker)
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
  ```

- [ ] Create `test/offline-setup.ts` (global fetch interceptor — throws on every URL; the vision/scrape groups later register fixture URLs against this):
  ```ts
  import { beforeAll } from 'vitest';

  beforeAll(() => {
    const realFetch = globalThis.fetch;
    // Offline guarantee: every fetch throws unless a later group registers a fixture URL.
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      throw new Error(`offline: blocked fetch to unregistered URL: ${url}`);
      // realFetch intentionally unused in Phase 0; kept for future fixture registration.
      void realFetch;
    }) as typeof fetch;
  });
  ```

- [ ] Create `scripts/assert-test-env.mjs` (the `pretest` hook from Task 1: refuse a real ANTHROPIC_API_KEY; refuse a non-throwaway DATABASE_URL):
  ```js
  // pretest guard: no real secrets, no real DB, during the offline suite.
  const key = process.env.ANTHROPIC_API_KEY;
  if (key && key.startsWith('sk-ant-')) {
    console.error('REFUSING TO TEST: a real ANTHROPIC_API_KEY is present in the environment.');
    process.exit(1);
  }
  const dbUrl = process.env.DATABASE_URL ?? '';
  if (dbUrl && !/localhost|127\.0\.0\.1|test|container/i.test(dbUrl)) {
    console.error('REFUSING TO TEST: DATABASE_URL does not look like a throwaway/test DB:', dbUrl);
    process.exit(1);
  }
  console.log('test-env guard OK (offline, no real secrets)');
  ```

- [ ] **Run-to-pass (the offline guard now blocks network as designed):**
  ```powershell
  pnpm test -- test/offline-guard.test.ts
  ```
  Expected: `1 passed`. The test passes because `fetch('https://example.com')` rejects with the offline error.

- [ ] **Run-to-pass (whole workspace runs, no Docker needed yet):**
  ```powershell
  pnpm -r test
  ```
  Expected: each package reports a passing/no-test run; the `db` and `worker` projects show `No test files found` (acceptable — exits 0). Root project shows `1 passed`.

- [ ] **Commit:**
  ```powershell
  git add vitest.workspace.ts scripts/assert-test-env.mjs test/offline-setup.ts test/offline-guard.test.ts
  git commit -m @'
  test(repo): vitest workspace + offline fetch interceptor + pretest env guard

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 5 — Tailwind + PostCSS + shadcn/ui shell init (button, card, sonner)

**Files:** create/modify `C:\Users\chiov\Projects\wardrobe\tailwind.config.ts`, `C:\Users\chiov\Projects\wardrobe\postcss.config.mjs`, `C:\Users\chiov\Projects\wardrobe\components.json`, `C:\Users\chiov\Projects\wardrobe\app\globals.css`, `C:\Users\chiov\Projects\wardrobe\components\ui\button.tsx`, `card.tsx`, `sonner.tsx`, `C:\Users\chiov\Projects\wardrobe\lib\utils.ts`

- [ ] **Author the Tailwind config directly** (do NOT run `npx tailwindcss init` — write the file from the exact content below, no interactive/conditional step). Create `tailwind.config.ts` with content globs covering app + components (neutral-anchored theme tokens per the user's palette):
  ```ts
  import type { Config } from 'tailwindcss';

  const config: Config = {
    darkMode: ['class'],
    content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
    theme: {
      extend: {
        colors: {
          border: 'hsl(var(--border))',
          background: 'hsl(var(--background))',
          foreground: 'hsl(var(--foreground))',
          muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
        },
      },
    },
    plugins: [],
  };
  export default config;
  ```

- [ ] **Create `postcss.config.mjs` directly** with exactly:
  ```js
  export default {
    plugins: { tailwindcss: {}, autoprefixer: {} },
  };
  ```

- [ ] Create `app/globals.css` (Tailwind layers + shadcn CSS vars, neutral anchor):
  ```css
  @tailwind base;
  @tailwind components;
  @tailwind utilities;

  :root {
    --background: 0 0% 100%;
    --foreground: 0 0% 9%;
    --muted: 0 0% 96%;
    --muted-foreground: 0 0% 45%;
    --border: 0 0% 90%;
  }
  ```

- [ ] **Author `components.json` directly** (pre-written so `shadcn` runs non-interactively — no prompts). Create `components.json` with exactly:
  ```json
  {
    "$schema": "https://ui.shadcn.com/schema.json",
    "style": "new-york",
    "rsc": true,
    "tsx": true,
    "tailwind": {
      "config": "tailwind.config.ts",
      "css": "app/globals.css",
      "baseColor": "neutral",
      "cssVariables": true,
      "prefix": ""
    },
    "aliases": {
      "components": "@/components",
      "utils": "@/lib/utils",
      "ui": "@/components/ui",
      "lib": "@/lib",
      "hooks": "@/hooks"
    },
    "iconLibrary": "lucide"
  }
  ```

- [ ] **Run shadcn/ui non-interactively** (current package, NOT `shadcn-ui`; `-d` uses the pre-written `components.json` defaults instead of prompting; `-y` auto-confirms dep installs):
  ```powershell
  pnpm dlx shadcn@2.1.x init -d
  pnpm dlx shadcn@2.1.x add -y button card sonner
  ```
  This writes `lib/utils.ts` and `components/ui/{button,card,sonner}.tsx`, and pulls in `lucide-react`, `class-variance-authority`, `clsx`, `tailwind-merge`, `next-themes`. There are NO prompts (defaults come from `components.json`). The resulting files are exactly: `components.json` (already authored), `lib/utils.ts`, `components/ui/button.tsx`, `components/ui/card.tsx`, `components/ui/sonner.tsx`.

- [ ] **Run-to-pass (shadcn components exist + typecheck):**
  ```powershell
  pnpm typecheck
  ```
  Expected: exit 0. Confirm files landed:
  ```powershell
  Test-Path components/ui/button.tsx; Test-Path components/ui/card.tsx; Test-Path components/ui/sonner.tsx; Test-Path lib/utils.ts; Test-Path components.json
  ```
  Expected: five `True` lines.

- [ ] **Commit:**
  ```powershell
  git add tailwind.config.ts postcss.config.mjs components.json app/globals.css components/ui lib/utils.ts package.json pnpm-lock.yaml
  git commit -m @'
  feat(app): tailwind + shadcn/ui shell (button, card, sonner)

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 6 — `next.config.ts` (pg externalized) + root layout + minimal home/screen shells

**Files:** create `C:\Users\chiov\Projects\wardrobe\next.config.ts`, `C:\Users\chiov\Projects\wardrobe\app\layout.tsx`, `C:\Users\chiov\Projects\wardrobe\app\page.tsx`, and placeholder pages `app\wardrobe\page.tsx`, `app\discover\page.tsx`, `app\cart\page.tsx`, `app\outfits\page.tsx`, `app\settings\page.tsx`

- [ ] Create `next.config.ts` (externalize `pg` so it is never edge-bundled; Blob host allowlist stub):
  ```ts
  import type { NextConfig } from 'next';

  const nextConfig: NextConfig = {
    serverExternalPackages: ['pg'],
    images: {
      remotePatterns: [
        { protocol: 'https', hostname: '*.public.blob.vercel-storage.com' },
      ],
    },
  };
  export default nextConfig;
  ```

- [ ] Create `app/layout.tsx` (root layout: html/body, Tailwind globals, sonner `<Toaster/>`):
  ```tsx
  import type { Metadata } from 'next';
  import './globals.css';
  import { Toaster } from '@/components/ui/sonner';

  export const metadata: Metadata = { title: 'Wardrobe', description: 'Personal wardrobe app' };

  export default function RootLayout({ children }: { children: React.ReactNode }) {
    return (
      <html lang="en">
        <body className="bg-background text-foreground min-h-screen">
          {children}
          <Toaster />
        </body>
      </html>
    );
  }
  ```

- [ ] Create `app/page.tsx` (home shell: "worker last seen" placeholder + nav to the five screens; Node runtime since it will read `pg` in Phase 1):
  ```tsx
  import Link from 'next/link';
  import { Card } from '@/components/ui/card';

  export const runtime = 'nodejs';

  const SCREENS = ['wardrobe', 'discover', 'cart', 'outfits', 'settings'] as const;

  export default function HomePage() {
    return (
      <main className="mx-auto max-w-2xl p-6 space-y-6">
        <h1 className="text-2xl font-semibold">Wardrobe</h1>
        <Card className="p-4 text-sm text-muted-foreground">
          Worker last seen: <span data-testid="worker-last-seen">never (Phase 0 shell)</span>
        </Card>
        <nav className="flex flex-col gap-2">
          {SCREENS.map((s) => (
            <Link key={s} href={`/${s}`} className="underline capitalize">{s}</Link>
          ))}
        </nav>
      </main>
    );
  }
  ```

- [ ] Create the five placeholder pages. Each is a trivial RSC shell — e.g. `app/wardrobe/page.tsx`:
  ```tsx
  export const runtime = 'nodejs';
  export default function WardrobePage() {
    return <main className="mx-auto max-w-2xl p-6"><h1 className="text-xl font-semibold">Wardrobe (empty)</h1></main>;
  }
  ```
  Create the same shape for `app/discover/page.tsx` (`DiscoverPage`, "Discover"), `app/cart/page.tsx` (`CartPage`, "Cart"), `app/outfits/page.tsx` (`OutfitsPage`, "Outfits"), `app/settings/page.tsx` (`SettingsPage`, "Settings"). Keep `export const runtime = 'nodejs'` on each (they read `pg` in Phase 1).

- [ ] **Run-to-pass (typecheck of the shell):**
  ```powershell
  pnpm typecheck
  ```
  Expected: exit 0, no errors.

- [ ] **Commit:**
  ```powershell
  git add next.config.ts app/layout.tsx app/page.tsx app/wardrobe app/discover app/cart app/outfits app/settings
  git commit -m @'
  feat(app): App Router shell (layout, home, five screen placeholders) + pg externalized

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 7 — Passphrase cookie gate: `lib/auth.ts` + `middleware.ts` + `app/unlock/page.tsx` (TDD)

**Files:** create `C:\Users\chiov\Projects\wardrobe\lib\auth.ts`, `C:\Users\chiov\Projects\wardrobe\lib\auth.test.ts` (run from root suite), `C:\Users\chiov\Projects\wardrobe\middleware.ts`, `C:\Users\chiov\Projects\wardrobe\app\unlock\page.tsx`

> Trivial cookie check, single-user, NOT real auth (per spec §Non-Goals). The entered passphrase is compared against `UNLOCK_HASH`; cookie name `wardrobe_unlock`.

- [ ] **Failing test first.** Add `lib/auth.test.ts` to the root suite (include glob in `vitest.workspace.ts` is `test/**` — so place the test under `test/` to be picked up, OR extend the root include). Create `test/auth.test.ts`:
  ```ts
  import { describe, it, expect } from 'vitest';
  import { GATE_COOKIE, verifyPassphrase, gateCookieValue } from '@/lib/auth';

  describe('passphrase gate helpers', () => {
    it('exports the canonical cookie name', () => {
      expect(GATE_COOKIE).toBe('wardrobe_unlock');
    });
    it('verifyPassphrase accepts the configured passphrase and rejects others', () => {
      expect(verifyPassphrase('hunter2', 'hunter2')).toBe(true);
      expect(verifyPassphrase('wrong', 'hunter2')).toBe(false);
      expect(verifyPassphrase('hunter2', undefined)).toBe(false);
    });
    it('a request bearing the gate cookie value is recognized as authed', () => {
      expect(gateCookieValue('hunter2')).toBe('ok');
    });
  });
  ```

- [ ] **Run-to-fail:**
  ```powershell
  pnpm test -- test/auth.test.ts
  ```
  Expected: fails to resolve `@/lib/auth` (module not found) — red.

- [ ] Create `lib/auth.ts` (helpers used by both middleware and the gate Server Action; no Node-only APIs so middleware can import it):
  ```ts
  export const GATE_COOKIE = 'wardrobe_unlock' as const;
  const GATE_OK = 'ok' as const;

  /** Trivial single-user check. NOT real auth. */
  export function verifyPassphrase(input: string, configured: string | undefined): boolean {
    if (!configured) return false;
    return input === configured;
  }

  /** The opaque cookie value written once a correct passphrase is supplied. */
  export function gateCookieValue(_configured: string | undefined): typeof GATE_OK {
    return GATE_OK;
  }

  /** True when an incoming cookie value marks the session as gated-in. */
  export function isGated(cookieValue: string | undefined): boolean {
    return cookieValue === GATE_OK;
  }
  ```

- [ ] **Run-to-pass:**
  ```powershell
  pnpm test -- test/auth.test.ts
  ```
  Expected: `3 passed`.

- [ ] Create `middleware.ts` (Node runtime; redirect unauthed → `/unlock`; allow `/unlock`, static, and `/api`):
  ```ts
  import { NextResponse } from 'next/server';
  import type { NextRequest } from 'next/server';
  import { GATE_COOKIE, isGated } from '@/lib/auth';

  export const config = {
    matcher: ['/((?!_next/static|_next/image|favicon.ico|unlock|api).*)'],
  };

  export function middleware(req: NextRequest) {
    if (isGated(req.cookies.get(GATE_COOKIE)?.value)) {
      return NextResponse.next();
    }
    const url = req.nextUrl.clone();
    url.pathname = '/unlock';
    return NextResponse.redirect(url);
  }
  ```

- [ ] Create `app/unlock/page.tsx` (passphrase form; a Server Action sets the cookie via `verifyPassphrase` + `gateCookieValue`):
  ```tsx
  import { redirect } from 'next/navigation';
  import { cookies } from 'next/headers';
  import { GATE_COOKIE, verifyPassphrase, gateCookieValue } from '@/lib/auth';
  import { Button } from '@/components/ui/button';

  export const runtime = 'nodejs';

  async function submit(formData: FormData) {
    'use server';
    const input = String(formData.get('passphrase') ?? '');
    const configured = process.env.UNLOCK_HASH;
    if (!verifyPassphrase(input, configured)) {
      redirect('/unlock?error=1');
    }
    const jar = await cookies();
    jar.set(GATE_COOKIE, gateCookieValue(configured), { httpOnly: true, sameSite: 'lax', path: '/' });
    redirect('/');
  }

  export default function UnlockPage() {
    return (
      <main className="mx-auto max-w-sm p-6 space-y-4">
        <h1 className="text-xl font-semibold">Enter passphrase</h1>
        <form action={submit} className="space-y-3">
          <input name="passphrase" type="password" className="w-full border rounded px-3 py-2" />
          <Button type="submit">Unlock</Button>
        </form>
      </main>
    );
  }
  ```

- [ ] **Run-to-pass (full suite, gate logic + offline guard):**
  ```powershell
  pnpm -r test
  ```
  Expected: root project `2 passed` (offline-guard + auth), others no-test/exit 0.

- [ ] **Commit:**
  ```powershell
  git add lib/auth.ts test/auth.test.ts middleware.ts app/unlock
  git commit -m @'
  feat(app): trivial passphrase-cookie gate (middleware + gate action, TDD)

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 8 — env example files + `.gitignore` negation fix

**Files:** create `C:\Users\chiov\Projects\wardrobe\.env.local.example`, `C:\Users\chiov\Projects\wardrobe\worker\.env.example`; modify `C:\Users\chiov\Projects\wardrobe\.gitignore`

- [ ] **Fix the `.gitignore` negation** so `.env.local.example` is NOT ignored (current rule `!.env.example` only un-ignores that one filename). Change the env block: replace the line `!.env.example` with `!*.example`.

- [ ] **Verify the example files will be trackable (run after creating them in the next steps):**
  ```powershell
  git check-ignore .env.local.example worker/.env.example
  ```
  Expected after the fix: NO output (neither is ignored). Before the fix, `git check-ignore .env.local.example` would echo the path (ignored) — that is the bug being fixed.

- [ ] Create `.env.local.example` (app secrets — POOLED url + Blob token + passphrase; documents the unpooled var even though only the worker uses it). Values are placeholders, never real:
  ```
  # Next.js app (.env.local) — copy to .env.local; NEVER commit real values; NEVER on OneDrive.
  # Pooled Neon endpoint used by Next server code (db/pool.ts via lib/db.ts).
  DATABASE_URL=postgres://USER:PASSWORD@POOLED-HOST.neon.tech/wardrobe?sslmode=require
  # Direct/unpooled endpoint (worker uses it; auto-injected by the Neon Vercel integration).
  DATABASE_URL_UNPOOLED=postgres://USER:PASSWORD@DIRECT-HOST.neon.tech/wardrobe?sslmode=require
  # Vercel Blob token (not used by Phase-0 code; pulled now).
  BLOB_READ_WRITE_TOKEN=vercel_blob_rw_xxx
  # Trivial single-user passphrase gate (NOT real auth). Hash the entered passphrase is compared against.
  UNLOCK_HASH=change-me
  ```

- [ ] Create `worker/.env.example` (worker secrets — UNPOOLED url required; ANTHROPIC_API_KEY is Phase-1 but documented; Blob token):
  ```
  # Local worker (.env) — copy to worker/.env; NEVER commit real values; NEVER on OneDrive.
  # Direct/unpooled Neon endpoint (db/client.ts, one long-lived tiny pool, 10s connect timeout).
  DATABASE_URL_UNPOOLED=postgres://USER:PASSWORD@DIRECT-HOST.neon.tech/wardrobe?sslmode=require
  # Phase 1 (vision/discovery). Worker refuses to run if missing once Phase 1 lands. Lives ONLY on the worker.
  ANTHROPIC_API_KEY=sk-ant-REPLACE-ME
  # Vercel Blob token (image upload/signed URLs; Phase 1).
  BLOB_READ_WRITE_TOKEN=vercel_blob_rw_xxx
  ```

- [ ] **Run-to-pass (confirm tracked, not ignored):**
  ```powershell
  git check-ignore .env.local.example worker/.env.example; git add -n .env.local.example worker/.env.example
  ```
  Expected: `git check-ignore` prints nothing; `git add -n` (dry-run) lists both `add '.env.local.example'` and `add 'worker/.env.example'`.

- [ ] **Commit:**
  ```powershell
  git add .gitignore .env.local.example worker/.env.example
  git commit -m @'
  chore(repo): env example files (DATABASE_URL pooled/unpooled, ANTHROPIC, BLOB, UNLOCK_HASH) + gitignore *.example fix

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 9 — `db/ztypes.ts`: the single Zod enum mirror (TDD)

**Files:** create `C:\Users\chiov\Projects\wardrobe\db\ztypes.ts`, `C:\Users\chiov\Projects\wardrobe\db\tests\ztypes.test.ts`; re-enable the barrel export in `db/index.ts`

> Mirrors every Postgres ENUM from §Data Model + §jobs queue, verbatim, in declared order. Canonical PascalCase symbols only — never invent `ItemState`/`JobKind`.

- [ ] **Failing test first.** Create `db/tests/ztypes.test.ts`:
  ```ts
  import { describe, it, expect } from 'vitest';
  import {
    ItemStatus, ItemCategory, AttrConfidence, AttrSource, ScraperTier, StockStatus,
    BrandDiscoverySource, ClimateZone, OutfitSlot, ActivityContext, SwipeDirection,
    OutfitDecision, VisionJobStatus, JobType, JobStatus,
  } from '../ztypes.js';

  describe('ztypes Zod enum mirror', () => {
    it('mirrors each Postgres ENUM verbatim, in declared order', () => {
      expect(ItemStatus.options).toEqual(['owned','recommended','cart','purchased','active','passed','archived']);
      expect(ItemCategory.options).toEqual(['tops','bottoms','outerwear','shoes','hats','accessories']);
      expect(AttrConfidence.options).toEqual(['high','medium','low']);
      expect(AttrSource.options).toEqual(['garment_photo','tag_photo','inferred','user_edited','retailer']);
      expect(ScraperTier.options).toEqual(['tier1_shopify_json','tier2_jsonld','tier2_embedded_state','tier4_manual']);
      expect(StockStatus.options).toEqual(['in_stock','sold_out','unknown']);
      expect(BrandDiscoverySource.options).toEqual(['llm_candidate','listicle_scrape','seed','owned_inventory']);
      expect(ClimateZone.options).toEqual(['chicago_cold','miami_warm','all_climate']);
      expect(OutfitSlot.options).toEqual(['top','bottom','outerwear','shoes','hat','accessory']);
      expect(ActivityContext.options).toEqual(['gym','hangout','nice_dinner']);
      expect(SwipeDirection.options).toEqual(['right_like','left_pass']);
      expect(OutfitDecision.options).toEqual(['accepted','rejected','pending']);
      expect(VisionJobStatus.options).toEqual(['pending','done','failed','batch_awaiting']);
      expect(JobType.options).toEqual(['vision_catalog','stock_verify','discovery_run']);
      expect(JobStatus.options).toEqual(['queued','running','done','failed','canceled']);
    });
    it('parses valid values and rejects unknown ones', () => {
      expect(ItemStatus.parse('owned')).toBe('owned');
      expect(() => ItemStatus.parse('nonsense')).toThrow();
      expect(JobType.safeParse('discovery_run').success).toBe(true);
      expect(JobType.safeParse('vision').success).toBe(false);
    });
  });
  ```

- [ ] **Run-to-fail:**
  ```powershell
  pnpm --filter @wardrobe/db test -- tests/ztypes.test.ts
  ```
  Expected: fails — `../ztypes.js` not found (module resolution error) — red.

- [ ] Create `db/ztypes.ts` (one Zod enum + inferred type per Postgres ENUM, verbatim values in declared order):
  ```ts
  import { z } from 'zod';

  export const ItemStatus = z.enum(['owned','recommended','cart','purchased','active','passed','archived']);
  export type ItemStatus = z.infer<typeof ItemStatus>;

  export const ItemCategory = z.enum(['tops','bottoms','outerwear','shoes','hats','accessories']);
  export type ItemCategory = z.infer<typeof ItemCategory>;

  export const AttrConfidence = z.enum(['high','medium','low']);
  export type AttrConfidence = z.infer<typeof AttrConfidence>;

  export const AttrSource = z.enum(['garment_photo','tag_photo','inferred','user_edited','retailer']);
  export type AttrSource = z.infer<typeof AttrSource>;

  export const ScraperTier = z.enum(['tier1_shopify_json','tier2_jsonld','tier2_embedded_state','tier4_manual']);
  export type ScraperTier = z.infer<typeof ScraperTier>;

  export const StockStatus = z.enum(['in_stock','sold_out','unknown']);
  export type StockStatus = z.infer<typeof StockStatus>;

  export const BrandDiscoverySource = z.enum(['llm_candidate','listicle_scrape','seed','owned_inventory']);
  export type BrandDiscoverySource = z.infer<typeof BrandDiscoverySource>;

  export const ClimateZone = z.enum(['chicago_cold','miami_warm','all_climate']);
  export type ClimateZone = z.infer<typeof ClimateZone>;

  export const OutfitSlot = z.enum(['top','bottom','outerwear','shoes','hat','accessory']);
  export type OutfitSlot = z.infer<typeof OutfitSlot>;

  export const ActivityContext = z.enum(['gym','hangout','nice_dinner']);
  export type ActivityContext = z.infer<typeof ActivityContext>;

  export const SwipeDirection = z.enum(['right_like','left_pass']);
  export type SwipeDirection = z.infer<typeof SwipeDirection>;

  export const OutfitDecision = z.enum(['accepted','rejected','pending']);
  export type OutfitDecision = z.infer<typeof OutfitDecision>;

  export const VisionJobStatus = z.enum(['pending','done','failed','batch_awaiting']);
  export type VisionJobStatus = z.infer<typeof VisionJobStatus>;

  export const JobType = z.enum(['vision_catalog','stock_verify','discovery_run']);
  export type JobType = z.infer<typeof JobType>;

  export const JobStatus = z.enum(['queued','running','done','failed','canceled']);
  export type JobStatus = z.infer<typeof JobStatus>;
  ```

- [ ] Re-enable the barrel in `db/index.ts` (replace the placeholder line from Task 3):
  ```ts
  export * from './ztypes.js';
  ```

- [ ] **Run-to-pass:**
  ```powershell
  pnpm --filter @wardrobe/db test -- tests/ztypes.test.ts
  ```
  Expected: `2 passed` (verbatim-order test + parse/reject test).

- [ ] **Commit:**
  ```powershell
  git add db/ztypes.ts db/tests/ztypes.test.ts db/index.ts
  git commit -m @'
  feat(db): ztypes.ts single Zod enum mirror of every Postgres ENUM (TDD)

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 10 — pg pool factory (pooled) + app `lib/db.ts` re-export + queries/jobs-status stubs

**Files:** create `C:\Users\chiov\Projects\wardrobe\db\pool.ts`, `C:\Users\chiov\Projects\wardrobe\lib\db.ts`, `C:\Users\chiov\Projects\wardrobe\lib\queries.ts`, `C:\Users\chiov\Projects\wardrobe\app\api\jobs\status\route.ts`

> `db/client.ts` (unpooled worker pool) and `db/cold-start.ts` are created by **Tasks Q11a/Q11b in Part 4** (not this group); `worker/src/db.ts` belongs to the worker group. This group ships only the pooled app path so the shell builds. (If this group owns `worker/src/db.ts` per the focus note, add the unpooled factory analogously; otherwise leave to the worker group.)
>
> **Note:** `unstable_cache`/`revalidateTag` are used intentionally per spec §Caching model (Next 15); do not auto-migrate to `use cache`/`cacheTag`.

- [ ] Create `db/pool.ts` (POOLED `pg.Pool` from `DATABASE_URL`; lazy singleton; Node runtime only):
  ```ts
  import { Pool } from 'pg';

  let pool: Pool | undefined;

  /** Pooled Neon endpoint (DATABASE_URL) for app/RSC/Server Actions. Node runtime only. */
  export function getPool(): Pool {
    if (!pool) {
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString) throw new Error('DATABASE_URL is not set (pooled endpoint required for app DB access)');
      pool = new Pool({ connectionString, max: 5 });
    }
    return pool;
  }
  ```

- [ ] Create `lib/db.ts` (app re-export of the POOLED pool — never the worker pool):
  ```ts
  // App glue: RSC/Server Actions read via the POOLED pool. Node runtime only.
  export const runtime = 'nodejs';
  export { getPool } from '@wardrobe/db/pool.js';
  ```

- [ ] Create `lib/queries.ts` (Phase-0 stubs: tagged `unstable_cache` wrapper + `revalidateTag` tag constants):
  ```ts
  import { unstable_cache, revalidateTag } from 'next/cache';

  export const TAGS = { items: 'items', jobs: 'jobs' } as const;

  /** Phase-0 stub: tagged read-wrapper. Real queries land in Phase 1. */
  export const getWorkerLastSeen = unstable_cache(
    async (): Promise<string | null> => null,
    ['worker-last-seen'],
    { tags: [TAGS.jobs] },
  );

  export function bustItems(): void {
    revalidateTag(TAGS.items);
  }
  ```

- [ ] Create `app/api/jobs/status/route.ts` (GET `?ids=` — Node runtime; pull-based UI poll; Phase-0 returns empty statuses without hitting the DB):
  ```ts
  import { NextResponse } from 'next/server';
  import type { NextRequest } from 'next/server';

  export const runtime = 'nodejs';

  export async function GET(req: NextRequest) {
    const ids = (req.nextUrl.searchParams.get('ids') ?? '').split(',').filter(Boolean);
    // Phase-0 stub: real impl SELECTs jobs.status WHERE id = ANY($1). Returns 'unknown' for now.
    const statuses = ids.map((id) => ({ id, status: 'unknown' as const }));
    return NextResponse.json({ jobs: statuses });
  }
  ```

- [ ] **Run-to-pass (typecheck across workspace):**
  ```powershell
  pnpm typecheck
  ```
  Expected: exit 0.

- [ ] **Commit:**
  ```powershell
  git add db/pool.ts lib/db.ts lib/queries.ts app/api/jobs/status/route.ts
  git commit -m @'
  feat(app): pooled pg factory + lib/db re-export + queries stubs + jobs/status route (nodejs runtime)

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

#### Task 11 — Build/typecheck smoke test (the Phase-0 shell acceptance gate)

**Files:** create `C:\Users\chiov\Projects\wardrobe\test\build-smoke.test.ts`

> A test that proves the shell typechecks and the production build compiles (RSC + middleware + pg externalization). Build needs a dummy `UNLOCK_HASH`/`DATABASE_URL` only to satisfy module load — never real secrets.

- [ ] **Failing test first.** Create `test/build-smoke.test.ts` (drives `pnpm build` as a child process; long timeout):
  ```ts
  import { describe, it, expect } from 'vitest';
  import { execSync } from 'node:child_process';

  describe('Phase-0 shell smoke', () => {
    it('typechecks the whole workspace', () => {
      const out = execSync('pnpm typecheck', { encoding: 'utf8', stdio: 'pipe' });
      expect(out).not.toMatch(/error TS\d+/);
    });

    it('next build compiles the shell', () => {
      const out = execSync('pnpm build', {
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 300_000,
        env: { ...process.env, UNLOCK_HASH: 'smoke', DATABASE_URL: 'postgres://test@localhost/test' },
      });
      expect(out).toMatch(/Compiled successfully|✓ Compiled|Generating static pages/);
    });
  }, { timeout: 300_000 });
  ```

- [ ] **Run-to-fail (before the build is known-good):**
  ```powershell
  pnpm test -- test/build-smoke.test.ts
  ```
  Expected: if any earlier shell file has a type/build error, this is RED and names the failing file. Fix the underlying issue (do NOT loosen the test) until it goes green.

- [ ] **Run-to-pass:**
  ```powershell
  pnpm test -- test/build-smoke.test.ts
  ```
  Expected: `2 passed`. The `next build` output includes a route table listing `/`, `/unlock`, `/wardrobe`, `/discover`, `/cart`, `/outfits`, `/settings`, and `/api/jobs/status`, with no `Edge runtime ... pg` bundling error (proves `serverExternalPackages: ['pg']` works).

- [ ] **Manual side-effect confirmation (not asserted by the test, but verify once):**
  ```powershell
  pnpm dev
  ```
  Visit `http://localhost:3000/wardrobe` in a browser → expect a redirect to `/unlock` (unauthed). Submit the `UNLOCK_HASH` value → expect redirect to `/` showing the "Worker last seen" card. Stop the dev server.

- [ ] **Commit:**
  ```powershell
  git add test/build-smoke.test.ts
  git commit -m @'
  test(app): Phase-0 shell smoke (workspace typecheck + next build + gate redirect)

  Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
  '@
  ```

---

### Group exit criteria (all must hold)
- `pnpm install` resolves with a committed `pnpm-lock.yaml`; `pnpm -r typecheck` exits 0.
- `pnpm -r test` runs offline (no Docker) and is green; the offline fetch interceptor and `pretest` env guard are active.
- `db/ztypes.ts` mirrors all 15 Postgres ENUMs verbatim, in declared order, with the canonical PascalCase names; its test passes.
- `pnpm build` compiles the App Router shell; `pg` is externalized (no edge-bundling error); middleware redirects unauthed traffic to `/unlock` and a correct `UNLOCK_HASH` sets the `wardrobe_unlock` cookie.
- `.env.local.example` + `worker/.env.example` are committed (not ignored) and contain only placeholders; no real secret is committed or written to OneDrive.
- All work on `phase-0/foundation`; commit/push to remote only when the user asks.

---

### Part 2 — Cohesion engine Stage-1 (pure, TDD, set-of-items palette contract)

> **Group preconditions (from Task P0-1 — repo scaffold).** Before any task below, the `@wardrobe/core` package must exist and be test-runnable: `core/package.json` (name `@wardrobe/core`, `"type": "module"`, a `"test": "vitest run"` script, devDep `vitest@2.1.x`), `core/tsconfig.json` extends `tsconfig.base.json`, and `vitest.workspace.ts` includes `core`. Every task is run from the repo root `C:\Users\chiov\Projects\wardrobe`. The single-file test invocation used throughout is exactly: `pnpm --filter @wardrobe/core test -- <path>`. Pure functions only — **NO database, NO fetch, NO env**. All work happens on the `phase-0/foundation` branch (`git checkout -b phase-0/foundation` if not already on it).
>
> **Canonical types/files (verbatim, from CANON §"Cohesion engine"):** `core/src/cohesion/types.ts` (`CohesionItem`, `CohesionInput`, `Stage1Result`), `core/src/cohesion/color.ts` (`hexToHsv`, `hueDistanceDeg`, `isNeutral`), `core/src/cohesion/gates.ts` (`fitGate`, `formalityGate`, `climateGate`), `core/src/cohesion/stage1.ts` (`scoreCohesionStage1`). `ClimateZone`/`ItemCategory` are imported from `@wardrobe/db` (`db/ztypes.ts`, authored in Task P0-2). `Stage1Result` fields are `passedGates: boolean`, `cohesionScore: number`, `gateFailures: string[]` — use these names verbatim, do not invent `breakdown`/`cohesion_score`.

---

#### Task C1 — Type contract: `CohesionItem` / `CohesionInput` / `Stage1Result`

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\types.ts`
- create (test): `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\types.test.ts`

- [ ] **Write the failing test first.** Create `core/src/cohesion/types.test.ts` with real code that pins the contract shape by constructing both call shapes (discovery `[candidate, ...anchors]` and outfit full slot-map) and a `Stage1Result`. The test imports types only, so it is a *compile-time* contract check plus a trivial runtime assertion:

```ts
import { describe, it, expect } from 'vitest';
import type { CohesionItem, CohesionInput, Stage1Result } from './types.js';
import type { ClimateZone, ItemCategory } from '@wardrobe/db/ztypes';

const mk = (over: Partial<CohesionItem>): CohesionItem => ({
  dominant_color_hex: '#000000',
  secondary_color_hex: null,
  formality_rank: 3,
  fit: 'fitted-within-reason',
  climate_zone: 'all_climate' as ClimateZone,
  category: 'tops' as ItemCategory,
  ...over,
});

describe('CohesionInput contract', () => {
  it('accepts the discovery shape [candidate, ...anchors]', () => {
    const input: CohesionInput = {
      items: [mk({ category: 'tops' as ItemCategory }), mk({ category: 'bottoms' as ItemCategory })],
      targetClimate: 'chicago_cold' as ClimateZone,
    };
    expect(input.items).toHaveLength(2);
  });

  it('accepts the outfit full slot-map shape', () => {
    const input: CohesionInput = {
      items: [
        mk({ category: 'tops' as ItemCategory }),
        mk({ category: 'bottoms' as ItemCategory }),
        mk({ category: 'outerwear' as ItemCategory }),
        mk({ category: 'shoes' as ItemCategory }),
      ],
      targetClimate: 'miami_warm' as ClimateZone,
    };
    expect(input.items).toHaveLength(4);
  });

  it('Stage1Result has passedGates/cohesionScore/gateFailures', () => {
    const r: Stage1Result = { passedGates: true, cohesionScore: 0.5, gateFailures: [] };
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBe(0.5);
    expect(r.gateFailures).toEqual([]);
  });
});
```

- [ ] **Run it, watch it fail (module not found).** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/types.test.ts`
  Expected: FAIL with `Cannot find module './types.js'` (or a TS resolution error for `./types`). 0 passed.

- [ ] **Write the minimal implementation.** Create `core/src/cohesion/types.ts`:

```ts
import type { ClimateZone, ItemCategory } from '@wardrobe/db/ztypes';

/** One garment as a palette member. Fields mirror items.* columns (snake_case verbatim). */
export interface CohesionItem {
  dominant_color_hex: string | null;
  secondary_color_hex: string | null;
  formality_rank: number | null; // 1=gym .. 5=nice_dinner
  fit: string | null;
  climate_zone: ClimateZone;
  category: ItemCategory;
}

/**
 * The ONE input shape for both call sites:
 *  - discovery: items = [candidate, ...relevant wardrobe anchors]
 *  - outfit builder: items = the full slot-map of filled slots
 * There is no separate single-candidate entry point.
 */
export interface CohesionInput {
  items: CohesionItem[];
  targetClimate: ClimateZone;
}

export interface Stage1Result {
  passedGates: boolean;   // fit + formality + climate hard gates, run BEFORE scoring
  cohesionScore: number;  // [0,1], clamped, deterministic; 0 when gates fail
  gateFailures: string[]; // names of failed gates, e.g. ['fit','climate']
}
```

- [ ] **Run it, watch it pass.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/types.test.ts`
  Expected: 3 passed, 0 failed.

- [ ] **Commit.** Run:
```powershell
git add core/src/cohesion/types.ts core/src/cohesion/types.test.ts
git commit -m @'
feat(core): cohesion Stage-1 input contract types (set-of-items palette)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task C2 — `hexToHsv()` with null-on-malformed

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\color.ts`
- create (test): `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\color.test.ts`

- [ ] **Write the failing test first.** Create `core/src/cohesion/color.test.ts`. HSV uses H in degrees [0,360), S and V in [0,1]. Pin a table of exact known conversions plus malformed-hex returning `null` (no throw):

```ts
import { describe, it, expect } from 'vitest';
import { hexToHsv } from './color.js';

describe('hexToHsv', () => {
  it('pure red -> h=0', () => {
    expect(hexToHsv('#FF0000')).toEqual({ h: 0, s: 1, v: 1 });
  });
  it('pure green -> h=120', () => {
    expect(hexToHsv('#00FF00')).toEqual({ h: 120, s: 1, v: 1 });
  });
  it('pure blue -> h=240', () => {
    expect(hexToHsv('#0000FF')).toEqual({ h: 240, s: 1, v: 1 });
  });
  it('black -> v=0, s=0', () => {
    expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 });
  });
  it('white -> v=1, s=0', () => {
    expect(hexToHsv('#FFFFFF')).toEqual({ h: 0, s: 0, v: 1 });
  });
  it('navy #1B2A4A is low-V, blue-ish hue', () => {
    const hsv = hexToHsv('#1B2A4A')!;
    expect(hsv).not.toBeNull();
    expect(hsv.h).toBeGreaterThan(210);
    expect(hsv.h).toBeLessThan(230);
    expect(hsv.v).toBeLessThan(0.35);
  });
  it('is case-insensitive', () => {
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
  });
  it('accepts a 3-digit shorthand #f00', () => {
    expect(hexToHsv('#f00')).toEqual({ h: 0, s: 1, v: 1 });
  });
  it('returns null on malformed hex (no #)', () => {
    expect(hexToHsv('FF0000')).toBeNull();
  });
  it('returns null on wrong length', () => {
    expect(hexToHsv('#FF00')).toBeNull();
  });
  it('returns null on non-hex chars', () => {
    expect(hexToHsv('#GG0000')).toBeNull();
  });
  it('returns null on empty string', () => {
    expect(hexToHsv('')).toBeNull();
  });
});
```

- [ ] **Run it, watch it fail.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/color.test.ts`
  Expected: FAIL with `Cannot find module './color.js'`. 0 passed.

- [ ] **Write the minimal implementation.** Create `core/src/cohesion/color.ts` (this file will gain `hueDistanceDeg`/`isNeutral` in later tasks; start with `hexToHsv` only):

```ts
export interface Hsv {
  h: number; // degrees [0,360)
  s: number; // [0,1]
  v: number; // [0,1]
}

const HEX6 = /^#([0-9a-fA-F]{6})$/;
const HEX3 = /^#([0-9a-fA-F]{3})$/;

/** Parse '#RRGGBB' or '#RGB' to HSV. Returns null on any malformed input (never throws). */
export function hexToHsv(hex: string): Hsv | null {
  if (typeof hex !== 'string') return null;
  let r: number, g: number, b: number;
  const m6 = HEX6.exec(hex);
  const m3 = HEX3.exec(hex);
  if (m6) {
    const n = m6[1];
    r = parseInt(n.slice(0, 2), 16);
    g = parseInt(n.slice(2, 4), 16);
    b = parseInt(n.slice(4, 6), 16);
  } else if (m3) {
    const n = m3[1];
    r = parseInt(n[0] + n[0], 16);
    g = parseInt(n[1] + n[1], 16);
    b = parseInt(n[2] + n[2], 16);
  } else {
    return null;
  }
  const rf = r / 255, gf = g / 255, bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rf) h = 60 * (((gf - bf) / d) % 6);
    else if (max === gf) h = 60 * ((bf - rf) / d + 2);
    else h = 60 * ((rf - gf) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}
```

- [ ] **Run it, watch it pass.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/color.test.ts`
  Expected: 12 passed, 0 failed.

- [ ] **Commit.** Run:
```powershell
git add core/src/cohesion/color.ts core/src/cohesion/color.test.ts
git commit -m @'
feat(core): hexToHsv() with null-on-malformed (TDD)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task C3 — `hueDistanceDeg()` with the 350↔10 wrap

**Files:**
- modify: `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\color.ts`
- modify (test): `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\color.test.ts`

- [ ] **Write the failing test first.** Append a new `describe` block to `core/src/cohesion/color.test.ts`. The function returns the smallest angular distance in [0,180], proving the 350↔10 wrap (distance 20, NOT 340):

```ts
import { hueDistanceDeg } from './color.js'; // add to the existing import line

describe('hueDistanceDeg', () => {
  it('zero distance for identical hues', () => {
    expect(hueDistanceDeg(120, 120)).toBe(0);
  });
  it('simple non-wrapping distance', () => {
    expect(hueDistanceDeg(10, 40)).toBe(30);   // analogous
    expect(hueDistanceDeg(40, 10)).toBe(30);   // symmetric
  });
  it('complementary ~180', () => {
    expect(hueDistanceDeg(0, 180)).toBe(180);
  });
  it('WRAPS 350<->10 to 20 (not 340)', () => {
    expect(hueDistanceDeg(350, 10)).toBe(20);
    expect(hueDistanceDeg(10, 350)).toBe(20);
  });
  it('caps at 180 (never returns >180)', () => {
    expect(hueDistanceDeg(0, 200)).toBe(160);
  });
  it('wraps across the 0/360 seam', () => {
    expect(hueDistanceDeg(359, 1)).toBe(2);
  });
  it('normalizes out-of-range inputs (370 == 10)', () => {
    expect(hueDistanceDeg(370, 350)).toBe(20);
  });
});
```

- [ ] **Run it, watch it fail.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/color.test.ts -t "hueDistanceDeg"`
  Expected: FAIL — `hueDistanceDeg is not exported` / not a function. The earlier `hexToHsv` block still passes.

- [ ] **Write the minimal implementation.** Append to `core/src/cohesion/color.ts`:

```ts
/** Smallest angular distance between two hues, in [0,180]. Handles the 350<->10 wrap. */
export function hueDistanceDeg(a: number, b: number): number {
  const norm = (x: number) => ((x % 360) + 360) % 360;
  const diff = Math.abs(norm(a) - norm(b));
  return Math.min(diff, 360 - diff);
}
```

- [ ] **Run it, watch it pass.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/color.test.ts`
  Expected: all `hexToHsv` (12) + all `hueDistanceDeg` (7) tests pass, 0 failed.

- [ ] **Commit.** Run:
```powershell
git add core/src/cohesion/color.ts core/src/cohesion/color.test.ts
git commit -m @'
feat(core): hueDistanceDeg() with 350<->10 wrap (TDD)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task C4 — `isNeutral()` neutral detection

**Files:**
- modify: `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\color.ts`
- modify (test): `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\color.test.ts`

> Neutral = low chroma OR near-black/near-white (the minimal, neutral-anchored aesthetic: black/white/grey/navy/tan/cream/earth read as neutral). Rule pinned here: an HSV is neutral iff `s <= 0.18` (greys/whites/blacks of any value) **OR** `v <= 0.20` (near-black, e.g. navy) **OR** (`s <= 0.35 AND v <= 0.55`) (muted dark earth/tan/olive). Numbers chosen so navy `#1B2A4A`, tan `#C2B280`, olive `#556B2F`, and all greys pass, while a saturated bright red/teal does not.

- [ ] **Write the failing test first.** Append to `core/src/cohesion/color.test.ts`:

```ts
import { isNeutral } from './color.js'; // add to the existing import line

describe('isNeutral', () => {
  const hsv = (hex: string) => hexToHsv(hex)!;
  it('black is neutral', () => { expect(isNeutral(hsv('#000000'))).toBe(true); });
  it('white is neutral', () => { expect(isNeutral(hsv('#FFFFFF'))).toBe(true); });
  it('mid grey is neutral', () => { expect(isNeutral(hsv('#808080'))).toBe(true); });
  it('navy is neutral (near-black low-V blue)', () => { expect(isNeutral(hsv('#1B2A4A'))).toBe(true); });
  it('tan/khaki is neutral', () => { expect(isNeutral(hsv('#C2B280'))).toBe(true); });
  it('olive is neutral (muted dark)', () => { expect(isNeutral(hsv('#556B2F'))).toBe(true); });
  it('bright saturated red is NOT neutral', () => { expect(isNeutral(hsv('#FF0000'))).toBe(false); });
  it('bright teal is NOT neutral', () => { expect(isNeutral(hsv('#00C0C0'))).toBe(false); });
  it('vivid magenta is NOT neutral', () => { expect(isNeutral(hsv('#E020A0'))).toBe(false); });
});
```

- [ ] **Run it, watch it fail.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/color.test.ts -t "isNeutral"`
  Expected: FAIL — `isNeutral is not exported`.

- [ ] **Write the minimal implementation.** Append to `core/src/cohesion/color.ts`:

```ts
/**
 * Neutral = low chroma or near-black/near-white, or muted-dark earth tones.
 * Calibrated so black/white/grey/navy/tan/olive read neutral; vivid colors do not.
 */
export function isNeutral(hsv: Hsv): boolean {
  const { s, v } = hsv;
  if (s <= 0.18) return true;            // greys, whites, blacks (any value)
  if (v <= 0.20) return true;            // near-black (e.g. navy)
  if (s <= 0.35 && v <= 0.55) return true; // muted dark earth/tan/olive
  return false;
}
```

- [ ] **Run it, watch it pass.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/color.test.ts`
  Expected: 12 + 7 + 9 = 28 passed, 0 failed. (If `#556B2F` olive fails, read its actual S/V from the `hexToHsv` debug and confirm it lands within `s<=0.35 && v<=0.55`; it does — `s≈0.56`? verify: olive `#556B2F` → r=85,g=107,b=47 → max=107/255≈0.42, min=47/255≈0.18, s=(0.42-0.18)/0.42≈0.56. **It does NOT pass the muted-dark clause as written — adjust the clause to `s <= 0.60 && v <= 0.55` and re-run.**)

- [ ] **Fix the olive boundary if it failed.** If the olive assertion failed, edit the muted-dark clause in `isNeutral` to:
  `if (s <= 0.60 && v <= 0.55) return true; // muted dark earth/tan/olive` — then re-run `pnpm --filter @wardrobe/core test -- core/src/cohesion/color.test.ts` and confirm 28 passed. (Bright teal `#00C0C0` has v≈0.75 so it still fails the clause; bright red has v=1.0; magenta v≈0.88 — all stay non-neutral.)

- [ ] **Commit.** Run:
```powershell
git add core/src/cohesion/color.ts core/src/cohesion/color.test.ts
git commit -m @'
feat(core): isNeutral() neutral detection for the neutral-anchored palette (TDD)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task C5 — `climateGate()` hard gate (incl. `all_climate` pass + heavy-outerwear/Miami reject)

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\gates.ts`
- create (test): `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\gates.test.ts`

> Spec §5/§827: an item enters a set only if `item.climate_zone === target OR item.climate_zone === 'all_climate'`. "Heavy outerwear is never surfaced for miami_warm" — concretely, a `category='outerwear'` item tagged `chicago_cold` must fail when the target is `miami_warm`. The gate returns `{ passed, failures }` where `failures` is `['climate']` on any offending item.

- [ ] **Write the failing test first.** Create `core/src/cohesion/gates.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { climateGate } from './gates.js';
import type { CohesionItem } from './types.js';
import type { ClimateZone, ItemCategory } from '@wardrobe/db/ztypes';

const item = (over: Partial<CohesionItem>): CohesionItem => ({
  dominant_color_hex: '#000000',
  secondary_color_hex: null,
  formality_rank: 3,
  fit: 'fitted-within-reason',
  climate_zone: 'all_climate' as ClimateZone,
  category: 'tops' as ItemCategory,
  ...over,
});

describe('climateGate', () => {
  it('passes when all items are all_climate', () => {
    const r = climateGate([item({}), item({})], 'miami_warm' as ClimateZone);
    expect(r.passed).toBe(true);
    expect(r.failures).toEqual([]);
  });
  it('passes when item climate matches the target exactly', () => {
    const r = climateGate([item({ climate_zone: 'miami_warm' as ClimateZone })], 'miami_warm' as ClimateZone);
    expect(r.passed).toBe(true);
  });
  it('REJECTS heavy chicago_cold outerwear for a miami_warm target', () => {
    const r = climateGate(
      [item({ category: 'outerwear' as ItemCategory, climate_zone: 'chicago_cold' as ClimateZone })],
      'miami_warm' as ClimateZone,
    );
    expect(r.passed).toBe(false);
    expect(r.failures).toContain('climate');
  });
  it('REJECTS a miami_warm item for a chicago_cold target', () => {
    const r = climateGate(
      [item({ climate_zone: 'miami_warm' as ClimateZone })],
      'chicago_cold' as ClimateZone,
    );
    expect(r.passed).toBe(false);
  });
  it('one offending item in a set fails the whole gate', () => {
    const r = climateGate(
      [item({}), item({ climate_zone: 'chicago_cold' as ClimateZone })],
      'miami_warm' as ClimateZone,
    );
    expect(r.passed).toBe(false);
  });
});
```

- [ ] **Run it, watch it fail.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/gates.test.ts`
  Expected: FAIL — `Cannot find module './gates.js'`.

- [ ] **Write the minimal implementation.** Create `core/src/cohesion/gates.ts` (this file gains `fitGate`/`formalityGate` in C6/C7; start with the shared result type + `climateGate`):

```ts
import type { CohesionItem } from './types.js';
import type { ClimateZone } from '@wardrobe/db/ztypes';

export interface GateResult {
  passed: boolean;
  failures: string[]; // [] or ['<gate-name>']
}

/**
 * HARD climate gate (spec §5/§827). An item passes only if its climate_zone equals
 * the target OR is 'all_climate'. Heavy outerwear tagged for the wrong zone is rejected.
 */
export function climateGate(items: CohesionItem[], targetClimate: ClimateZone): GateResult {
  const ok = items.every(
    (it) => it.climate_zone === targetClimate || it.climate_zone === 'all_climate',
  );
  return ok ? { passed: true, failures: [] } : { passed: false, failures: ['climate'] };
}
```

- [ ] **Run it, watch it pass.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/gates.test.ts`
  Expected: 5 passed, 0 failed.

- [ ] **Commit.** Run:
```powershell
git add core/src/cohesion/gates.ts core/src/cohesion/gates.test.ts
git commit -m @'
feat(core): climateGate() hard gate incl all_climate + miami-warm reject (TDD)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task C6 — `formalityGate()` hard gate (`formality_rank` 1–5 consistency)

**Files:**
- modify: `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\gates.ts`
- modify (test): `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\gates.test.ts`

> Spec §4/§827: formality must be consistent across the set (don't mix a rank-1 gym piece with a rank-5 nice-dinner piece). Pinned rule: among items with a non-NULL `formality_rank` (range 1..5), `max - min` must be `<= 2`. A NULL `formality_rank` is admitted (never auto-rejected) and excluded from the spread calc. An out-of-range rank (`<1` or `>5`) is invalid and fails the gate.

- [ ] **Write the failing test first.** Append to `core/src/cohesion/gates.test.ts`:

```ts
import { formalityGate } from './gates.js'; // add to the existing import line

describe('formalityGate', () => {
  it('passes a tight, consistent set (ranks 2,3)', () => {
    const r = formalityGate([item({ formality_rank: 2 }), item({ formality_rank: 3 })]);
    expect(r.passed).toBe(true);
    expect(r.failures).toEqual([]);
  });
  it('passes exactly at the spread limit (1 and 3 -> spread 2)', () => {
    const r = formalityGate([item({ formality_rank: 1 }), item({ formality_rank: 3 })]);
    expect(r.passed).toBe(true);
  });
  it('REJECTS gym(1) mixed with nice-dinner(5) -> spread 4', () => {
    const r = formalityGate([item({ formality_rank: 1 }), item({ formality_rank: 5 })]);
    expect(r.passed).toBe(false);
    expect(r.failures).toContain('formality');
  });
  it('admits NULL formality_rank (excluded from spread)', () => {
    const r = formalityGate([item({ formality_rank: null }), item({ formality_rank: 3 })]);
    expect(r.passed).toBe(true);
  });
  it('all-NULL set passes (no formality signal to violate)', () => {
    const r = formalityGate([item({ formality_rank: null }), item({ formality_rank: null })]);
    expect(r.passed).toBe(true);
  });
  it('REJECTS an out-of-range rank (6)', () => {
    const r = formalityGate([item({ formality_rank: 6 })]);
    expect(r.passed).toBe(false);
    expect(r.failures).toContain('formality');
  });
  it('REJECTS an out-of-range rank (0)', () => {
    const r = formalityGate([item({ formality_rank: 0 })]);
    expect(r.passed).toBe(false);
  });
});
```

- [ ] **Run it, watch it fail.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/gates.test.ts -t "formalityGate"`
  Expected: FAIL — `formalityGate is not exported`. The C5 `climateGate` block still passes.

- [ ] **Write the minimal implementation.** Append to `core/src/cohesion/gates.ts`:

```ts
const FORMALITY_MAX_SPREAD = 2;

/**
 * HARD formality gate (spec §4). Among items with a non-null formality_rank (valid 1..5),
 * the spread (max-min) must be <= 2. NULL ranks are admitted and excluded. Out-of-range fails.
 */
export function formalityGate(items: CohesionItem[]): GateResult {
  const ranks = items
    .map((it) => it.formality_rank)
    .filter((r): r is number => r !== null && r !== undefined);
  if (ranks.some((r) => r < 1 || r > 5 || !Number.isInteger(r))) {
    return { passed: false, failures: ['formality'] };
  }
  if (ranks.length === 0) return { passed: true, failures: [] };
  const spread = Math.max(...ranks) - Math.min(...ranks);
  return spread <= FORMALITY_MAX_SPREAD
    ? { passed: true, failures: [] }
    : { passed: false, failures: ['formality'] };
}
```

- [ ] **Run it, watch it pass.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/gates.test.ts`
  Expected: 5 (climate) + 7 (formality) = 12 passed, 0 failed.

- [ ] **Commit.** Run:
```powershell
git add core/src/cohesion/gates.ts core/src/cohesion/gates.test.ts
git commit -m @'
feat(core): formalityGate() rank 1-5 consistency hard gate (TDD)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task C7 — `fitGate()` hard gate (fitted-within-reason; reject boxy)

**Files:**
- modify: `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\gates.ts`
- modify (test): `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\gates.test.ts`

> Spec §827 + §1028/§1029: the build is athletic/recently-lost-weight, so the fit gate is calibrated toward "fitted-within-reason." Avoid sub-line = `boxy`, `oversized`, `baggy`. Rule pinned: the set tolerates **at most ONE** relaxed/boxy piece; **two or more** avoid-list pieces fail the gate. A NULL `fit` is admitted (not counted as a violation). `fit` matching is case-insensitive and substring-based on the avoid keywords (so `'boxy-cut'` counts). `'relaxed'` counts toward the relaxed allowance but is not itself an avoid keyword — pinned: the single-relaxed-allowed budget counts BOTH `relaxed` and the avoid keywords; ≥2 of those combined fails.

- [ ] **Write the failing test first.** Append to `core/src/cohesion/gates.test.ts`:

```ts
import { fitGate } from './gates.js'; // add to the existing import line

describe('fitGate', () => {
  it('passes an all fitted-within-reason set', () => {
    const r = fitGate([item({ fit: 'fitted-within-reason' }), item({ fit: 'tapered' })]);
    expect(r.passed).toBe(true);
    expect(r.failures).toEqual([]);
  });
  it('tolerates exactly ONE relaxed/boxy piece', () => {
    const r = fitGate([item({ fit: 'fitted-within-reason' }), item({ fit: 'relaxed' })]);
    expect(r.passed).toBe(true);
  });
  it('REJECTS a set with TWO+ boxy/oversized pieces', () => {
    const r = fitGate([item({ fit: 'boxy' }), item({ fit: 'oversized' })]);
    expect(r.passed).toBe(false);
    expect(r.failures).toContain('fit');
  });
  it('REJECTS one boxy + one relaxed (two avoid/relaxed pieces)', () => {
    const r = fitGate([item({ fit: 'boxy' }), item({ fit: 'relaxed' }), item({ fit: 'tapered' })]);
    expect(r.passed).toBe(false);
  });
  it('matches boxy keyword as a substring, case-insensitively', () => {
    const r = fitGate([item({ fit: 'Boxy-Cut' }), item({ fit: 'BAGGY fit' })]);
    expect(r.passed).toBe(false);
  });
  it('admits NULL fit (not counted as a violation)', () => {
    const r = fitGate([item({ fit: null }), item({ fit: null }), item({ fit: 'tapered' })]);
    expect(r.passed).toBe(true);
  });
  it('a single boxy piece alone passes (within the 1-piece tolerance)', () => {
    const r = fitGate([item({ fit: 'boxy' }), item({ fit: 'tapered' })]);
    expect(r.passed).toBe(true);
  });
});
```

- [ ] **Run it, watch it fail.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/gates.test.ts -t "fitGate"`
  Expected: FAIL — `fitGate is not exported`. climate + formality blocks still pass.

- [ ] **Write the minimal implementation.** Append to `core/src/cohesion/gates.ts`:

```ts
const AVOID_FITS = ['boxy', 'oversized', 'baggy', 'relaxed'];
const MAX_RELAXED_PIECES = 1;

/**
 * HARD fit gate (spec §827, build-calibrated). Tolerates at most ONE relaxed/boxy/
 * oversized/baggy piece; two or more fail. NULL fit is admitted. Substring + case-insensitive.
 */
export function fitGate(items: CohesionItem[]): GateResult {
  let avoidCount = 0;
  for (const it of items) {
    if (!it.fit) continue;
    const f = it.fit.toLowerCase();
    if (AVOID_FITS.some((kw) => f.includes(kw))) avoidCount++;
  }
  return avoidCount <= MAX_RELAXED_PIECES
    ? { passed: true, failures: [] }
    : { passed: false, failures: ['fit'] };
}
```

- [ ] **Run it, watch it pass.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/gates.test.ts`
  Expected: 5 + 7 + 7 = 19 passed, 0 failed.

- [ ] **Commit.** Run:
```powershell
git add core/src/cohesion/gates.ts core/src/cohesion/gates.test.ts
git commit -m @'
feat(core): fitGate() fitted-within-reason hard gate, reject boxy (TDD)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task C8 — `scoreCohesionStage1()` core scorer (gates-before-scoring, neutral-anchored, analogous/complementary, clamped [0,1])

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\stage1.ts`
- create (test): `C:\Users\chiov\Projects\wardrobe\core\src\cohesion\stage1.test.ts`

> The scoring algorithm (pinned, deterministic):
> 1. **Run all three hard gates FIRST** (`fitGate`, `formalityGate`, `climateGate`). If any fails: return `{ passedGates: false, cohesionScore: 0, gateFailures: [...allFailures] }` — **no score is computed**.
> 2. If gates pass, compute `cohesionScore` from `dominant_color_hex` HSV over the set:
>    - **Neutral anchor reward:** `neutralFraction = (# items whose dominant HSV isNeutral) / (# items with a parseable hex)`. Term `neutralReward = neutralFraction` (in [0,1]).
>    - **Hue harmony:** for every unordered pair of *non-neutral* parseable items, compute `hueDistanceDeg`. A pair scores `1.0` if within ±15° of 0 (same/analogous-tight), `0.9` if within ±15° of 30 (analogous), `0.8` if within ±20° of 180 (complementary), else a linear falloff `max(0, 1 - dist/180)` (clashing pairs score low). `hueHarmony` = mean of pair scores; if there are 0 non-neutral pairs, `hueHarmony = 1.0` (an all-neutral palette is maximally harmonious).
>    - **Combine:** `raw = 0.5 * neutralReward + 0.5 * hueHarmony`. If there are 0 parseable-hex items, `raw = 0` (no color signal).
>    - **Clamp** to [0,1] and round to 4 decimals (matches `NUMERIC(5,4)`): `cohesionScore = Math.min(1, Math.max(0, Math.round(raw * 10000) / 10000))`.
> 3. Deterministic: no `Date`, no `Math.random`, no iteration over object key order — iterate the `items` array in order.

- [ ] **Write the failing test first.** Create `core/src/cohesion/stage1.test.ts` with concrete numeric cases from the prompt (all-neutrals high; boxy fails fit; heavy outerwear fails miami_warm; analogous navy+denim > clashing; both call shapes; clamp/determinism):

```ts
import { describe, it, expect } from 'vitest';
import { scoreCohesionStage1 } from './stage1.js';
import type { CohesionItem, CohesionInput } from './types.js';
import type { ClimateZone, ItemCategory } from '@wardrobe/db/ztypes';

const item = (over: Partial<CohesionItem>): CohesionItem => ({
  dominant_color_hex: '#000000',
  secondary_color_hex: null,
  formality_rank: 3,
  fit: 'fitted-within-reason',
  climate_zone: 'all_climate' as ClimateZone,
  category: 'tops' as ItemCategory,
  ...over,
});
const input = (items: CohesionItem[], targetClimate: ClimateZone = 'chicago_cold' as ClimateZone): CohesionInput =>
  ({ items, targetClimate });

describe('scoreCohesionStage1 — gates run BEFORE scoring', () => {
  it('a boxy-heavy set fails the fit gate with score 0', () => {
    const r = scoreCohesionStage1(input([
      item({ fit: 'boxy', dominant_color_hex: '#000000' }),
      item({ fit: 'oversized', dominant_color_hex: '#FFFFFF' }),
    ]));
    expect(r.passedGates).toBe(false);
    expect(r.cohesionScore).toBe(0);
    expect(r.gateFailures).toContain('fit');
  });

  it('heavy chicago_cold outerwear fails the climate gate for miami_warm', () => {
    const r = scoreCohesionStage1(input(
      [item({ category: 'outerwear' as ItemCategory, climate_zone: 'chicago_cold' as ClimateZone })],
      'miami_warm' as ClimateZone,
    ));
    expect(r.passedGates).toBe(false);
    expect(r.cohesionScore).toBe(0);
    expect(r.gateFailures).toContain('climate');
  });

  it('a formality clash (1 vs 5) fails before scoring', () => {
    const r = scoreCohesionStage1(input([
      item({ formality_rank: 1 }),
      item({ formality_rank: 5 }),
    ]));
    expect(r.passedGates).toBe(false);
    expect(r.gateFailures).toContain('formality');
  });
});

describe('scoreCohesionStage1 — scoring', () => {
  it('an all-neutral palette scores high (>= 0.9)', () => {
    const r = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#000000' }), // black
      item({ dominant_color_hex: '#FFFFFF' }), // white
      item({ dominant_color_hex: '#808080' }), // grey
      item({ dominant_color_hex: '#1B2A4A' }), // navy
    ]));
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBeGreaterThanOrEqual(0.9);
    expect(r.cohesionScore).toBeLessThanOrEqual(1);
  });

  it('analogous navy + denim outscores a clashing navy + bright-orange pair', () => {
    const analogous = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#1B2A4A' }), // navy
      item({ dominant_color_hex: '#3A5A8C' }), // denim blue (close hue, non-neutral)
    ]));
    const clashing = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#3A5A8C' }), // denim blue
      item({ dominant_color_hex: '#FF7A00' }), // bright orange (far hue)
    ]));
    expect(analogous.passedGates).toBe(true);
    expect(clashing.passedGates).toBe(true);
    expect(analogous.cohesionScore).toBeGreaterThan(clashing.cohesionScore);
  });

  it('is deterministic — same input yields the same score twice', () => {
    const inp = input([
      item({ dominant_color_hex: '#1B2A4A' }),
      item({ dominant_color_hex: '#3A5A8C' }),
    ]);
    expect(scoreCohesionStage1(inp).cohesionScore).toBe(scoreCohesionStage1(inp).cohesionScore);
  });

  it('clamps to [0,1] and rounds to 4 decimals', () => {
    const r = scoreCohesionStage1(input([item({ dominant_color_hex: '#1B2A4A' })]));
    expect(r.cohesionScore).toBeGreaterThanOrEqual(0);
    expect(r.cohesionScore).toBeLessThanOrEqual(1);
    expect(Number(r.cohesionScore.toFixed(4))).toBe(r.cohesionScore);
  });

  it('all-malformed-hex set passes gates but scores 0 (no color signal)', () => {
    const r = scoreCohesionStage1(input([
      item({ dominant_color_hex: 'not-a-hex' }),
      item({ dominant_color_hex: null }),
    ]));
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBe(0);
  });
});

describe('scoreCohesionStage1 — ONE contract, BOTH call shapes', () => {
  it('accepts the discovery shape [candidate, ...anchors] unchanged', () => {
    const r = scoreCohesionStage1(input([
      item({ category: 'tops' as ItemCategory, dominant_color_hex: '#1B2A4A' }),       // candidate
      item({ category: 'bottoms' as ItemCategory, dominant_color_hex: '#3A5A8C' }),    // anchor
    ]));
    expect(r.passedGates).toBe(true);
    expect(typeof r.cohesionScore).toBe('number');
  });

  it('accepts the outfit full slot-map unchanged, same signature', () => {
    const r = scoreCohesionStage1(input([
      item({ category: 'tops' as ItemCategory, dominant_color_hex: '#000000' }),
      item({ category: 'bottoms' as ItemCategory, dominant_color_hex: '#1B2A4A' }),
      item({ category: 'outerwear' as ItemCategory, dominant_color_hex: '#808080', climate_zone: 'all_climate' as ClimateZone }),
      item({ category: 'shoes' as ItemCategory, dominant_color_hex: '#FFFFFF' }),
    ]));
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBeGreaterThanOrEqual(0.9);
  });
});
```

- [ ] **Run it, watch it fail.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/stage1.test.ts`
  Expected: FAIL — `Cannot find module './stage1.js'`.

- [ ] **Write the minimal implementation.** Create `core/src/cohesion/stage1.ts`:

```ts
import type { CohesionInput, Stage1Result } from './types.js';
import { hexToHsv, hueDistanceDeg, isNeutral, type Hsv } from './color.js';
import { fitGate, formalityGate, climateGate } from './gates.js';

/** Score one unordered hue pair. Higher = more cohesive. */
function pairScore(a: number, b: number): number {
  const d = hueDistanceDeg(a, b);
  if (Math.abs(d - 0) <= 15) return 1.0;   // same / tight-analogous
  if (Math.abs(d - 30) <= 15) return 0.9;  // analogous (~30deg)
  if (Math.abs(d - 180) <= 20) return 0.8; // complementary (~180deg)
  return Math.max(0, 1 - d / 180);         // linear falloff for clashing pairs
}

function clamp4(x: number): number {
  return Math.min(1, Math.max(0, Math.round(x * 10000) / 10000));
}

/**
 * Stage-1 cohesion: hard gates first (no score if any fails), then a deterministic
 * neutral-anchored HSV palette score in [0,1]. ONE contract for discovery + outfit builder.
 */
export function scoreCohesionStage1(input: CohesionInput): Stage1Result {
  const { items, targetClimate } = input;

  // 1) HARD GATES — run BEFORE any scoring.
  const failures: string[] = [];
  for (const g of [fitGate(items), formalityGate(items), climateGate(items, targetClimate)]) {
    if (!g.passed) failures.push(...g.failures);
  }
  if (failures.length > 0) {
    return { passedGates: false, cohesionScore: 0, gateFailures: failures };
  }

  // 2) SCORE — only parseable dominant hexes contribute.
  const hsvs: Hsv[] = [];
  for (const it of items) {
    if (it.dominant_color_hex == null) continue;
    const hsv = hexToHsv(it.dominant_color_hex);
    if (hsv) hsvs.push(hsv);
  }
  if (hsvs.length === 0) {
    return { passedGates: true, cohesionScore: 0, gateFailures: [] };
  }

  const neutrals = hsvs.filter(isNeutral);
  const neutralReward = neutrals.length / hsvs.length;

  const nonNeutral = hsvs.filter((h) => !isNeutral(h));
  let hueHarmony = 1.0; // all-neutral palette is maximally harmonious
  if (nonNeutral.length >= 2) {
    let sum = 0;
    let pairs = 0;
    for (let i = 0; i < nonNeutral.length; i++) {
      for (let j = i + 1; j < nonNeutral.length; j++) {
        sum += pairScore(nonNeutral[i].h, nonNeutral[j].h);
        pairs++;
      }
    }
    hueHarmony = sum / pairs;
  }

  const raw = 0.5 * neutralReward + 0.5 * hueHarmony;
  return { passedGates: true, cohesionScore: clamp4(raw), gateFailures: [] };
}
```

- [ ] **Run it, watch it pass.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/cohesion/stage1.test.ts`
  Expected: 3 (gates-before-scoring) + 5 (scoring) + 2 (both shapes) = 10 passed, 0 failed.
  Sanity on the numeric cases: all-neutral 4-item set → `neutralReward=1`, no non-neutral pairs so `hueHarmony=1` → `raw=1.0` (≥0.9 ✓). Analogous navy `#1B2A4A`(neutral, low-V) + denim `#3A5A8C`(non-neutral) → 1 non-neutral item, 0 non-neutral pairs → `hueHarmony=1`, `neutralReward=0.5` → `raw=0.75`. Clashing denim `#3A5A8C`(non-neutral) + orange `#FF7A00`(non-neutral) → both non-neutral, 1 pair with large hue distance → low `pairScore`, `neutralReward=0` → `raw` well below 0.75 (analogous > clashing ✓).

- [ ] **Commit.** Run:
```powershell
git add core/src/cohesion/stage1.ts core/src/cohesion/stage1.test.ts
git commit -m @'
feat(core): scoreCohesionStage1() palette scorer — gates-first, neutral-anchored (TDD)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task C9 — Public barrel + full-package green gate

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\core\src\index.ts`
- create (test): `C:\Users\chiov\Projects\wardrobe\core\src\index.test.ts`

- [ ] **Write the failing test first.** Create `core/src/index.test.ts` asserting the package barrel re-exports the public surface (so both halves import from `@wardrobe/core`, not deep paths):

```ts
import { describe, it, expect } from 'vitest';
import {
  scoreCohesionStage1,
  hexToHsv,
  hueDistanceDeg,
  isNeutral,
  fitGate,
  formalityGate,
  climateGate,
} from './index.js';

describe('@wardrobe/core barrel', () => {
  it('re-exports the cohesion public surface', () => {
    expect(typeof scoreCohesionStage1).toBe('function');
    expect(typeof hexToHsv).toBe('function');
    expect(typeof hueDistanceDeg).toBe('function');
    expect(typeof isNeutral).toBe('function');
    expect(typeof fitGate).toBe('function');
    expect(typeof formalityGate).toBe('function');
    expect(typeof climateGate).toBe('function');
  });
});
```

- [ ] **Run it, watch it fail.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/index.test.ts`
  Expected: FAIL — `Cannot find module './index.js'`.

- [ ] **Write the minimal implementation.** Create `core/src/index.ts`:

```ts
export type { CohesionItem, CohesionInput, Stage1Result } from './cohesion/types.js';
export type { Hsv } from './cohesion/color.js';
export type { GateResult } from './cohesion/gates.js';
export { hexToHsv, hueDistanceDeg, isNeutral } from './cohesion/color.js';
export { fitGate, formalityGate, climateGate } from './cohesion/gates.js';
export { scoreCohesionStage1 } from './cohesion/stage1.js';
```

- [ ] **Run it, watch it pass.** Run:
  `pnpm --filter @wardrobe/core test -- core/src/index.test.ts`
  Expected: 1 passed, 0 failed.

- [ ] **Run the WHOLE core package suite green.** Run:
  `pnpm --filter @wardrobe/core test`
  Expected: all files pass — `types.test.ts` (3), `color.test.ts` (28), `gates.test.ts` (19), `stage1.test.ts` (10), `index.test.ts` (1). Total 61 passed, 0 failed.

- [ ] **Typecheck the package.** Run:
  `pnpm typecheck`
  Expected: exits 0 (no TS errors across the workspace; `@wardrobe/core` resolves `@wardrobe/db/ztypes` via the path alias in `tsconfig.base.json`).

- [ ] **Commit.** Run:
```powershell
git add core/src/index.ts core/src/index.test.ts
git commit -m @'
feat(core): public barrel for @wardrobe/core cohesion engine (TDD)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

> **Group exit criteria (all must hold):**
> - `pnpm --filter @wardrobe/core test` → 61 passed, 0 failed; runs with **no Docker, no DB, no network**.
> - `scoreCohesionStage1(input)` is the **only** entry point and accepts BOTH `[candidate, ...anchors]` (discovery) and the full slot-map (outfit builder) with no signature change — pinned by Task C8's "BOTH call shapes" tests so Phase 2 reuses it verbatim.
> - Hard gates (`fitGate`, `formalityGate`, `climateGate`) run **before** scoring; any failure yields `passedGates:false`, `cohesionScore:0`, populated `gateFailures` — pinned by Task C8.
> - Concrete numeric behaviors verified: all-neutrals → ≥0.9; boxy/oversized set → fit-gate fail; chicago_cold heavy outerwear vs miami_warm → climate-gate fail; analogous navy+denim > clashing navy+orange; 350↔10 hue wrap = 20°; malformed hex → `null` (no crash).


---

### Part 3 — Database schema: canonical migration 0001 + jobs queue 0002 + idempotent migrate runner + containerized schema smoke test

> **Scope of this group.** The migration SQL files (`0001`, `0002`), the idempotent `migrate.ts` runner, the Testcontainers helper, and the schema smoke test. This group assumes P0-1 (pnpm workspace + `db/package.json` with `pg`, `tsx`, `testcontainers`, `@testcontainers/postgresql`, `vitest`) and P0-2 (`db/ztypes.ts`) already landed. The DDL in `0001`/`0002` is the **single source of truth** reproduced verbatim from the spec §Data Model + §jobs queue — do not paraphrase, reorder, or "tidy" it.
>
> **PREREQUISITE — Docker Desktop.** Every test in this group (Tasks S4, S6, S7) spins `postgres:16-alpine` via Testcontainers and **requires Docker Desktop for Windows running**. As of 2026-06-15 Docker is NOT installed (`docker` not on PATH). Before running any DB test: install Docker Desktop, start it, then verify `docker info` succeeds. If Docker is unavailable, the documented fallback is a disposable Neon test branch via `DATABASE_URL_TEST` (see container helper) — Testcontainers is the canonical path.
>
> All commands are PowerShell, run from repo root `C:\Users\chiov\Projects\wardrobe`. Work on branch `phase-0/foundation` (created in P0-1); never commit to `main`. Commit only when the user asks.

---

#### Task S1 — Migration `0001_canonical_schema.sql` (§Data Model SQL, verbatim)

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\db\migrations\0001_canonical_schema.sql`

This is a content-only task: reproduce the §Data Model SQL block top-to-bottom (extension → enums → tables → FK back-patches → indexes → CHECK). No test of its own yet — Task S4 applies it and Task S6 asserts its contents against a real Postgres. The reason it is its own step is that the file is large and load-bearing; get the bytes exactly right before anything consumes it.

- [ ] 1. Create `db/migrations/0001_canonical_schema.sql` with the **exact** content below (this is the spec §Data Model SQL verbatim, top-to-bottom):

```sql
-- =============================================================================
-- WARDROBE APP — CANONICAL POSTGRESQL SCHEMA (single user; Neon free tier)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- gen_random_uuid()

-- ----------------------------------------------------------------------------
-- ENUMS — the shared vocabulary every subsystem references
-- ----------------------------------------------------------------------------

-- Lifecycle state machine. ONE item row moves through these; status is the
-- single discriminator. 'passed'/'archived' are terminal sinks.
CREATE TYPE item_status AS ENUM (
  'owned',        -- cataloged inventory (vision), available to outfit builder
  'recommended',  -- candidate product in discovery deck (has a recommendation)
  'cart',         -- swiped-right candidate awaiting review/purchase
  'purchased',    -- user clicked buy; transient pre-active, confirmation pending
  'active',       -- purchased & merged into wardrobe; available to outfit builder
  'passed',       -- swiped-left candidate (terminal; kept for learning signal)
  'archived'      -- removed from cart / retired owned item (terminal, soft-delete)
);

CREATE TYPE item_category AS ENUM (
  'tops', 'bottoms', 'outerwear', 'shoes', 'hats', 'accessories'
);

CREATE TYPE attr_confidence AS ENUM ('high', 'medium', 'low');

-- tag_photo (OCR) is AUTHORITATIVE for brand/material/size; garment_photo is
-- interpretive; inferred = LLM guess; user_edited = user override; retailer = scraper.
CREATE TYPE attr_source AS ENUM (
  'garment_photo', 'tag_photo', 'inferred', 'user_edited', 'retailer'
);

CREATE TYPE scraper_tier AS ENUM (
  'tier1_shopify_json',   -- /products.json collection feed; per-size available bool
  'tier2_jsonld',         -- JSON-LD ProductGroup.hasVariant offers.availability
  'tier2_embedded_state', -- J.Crew-style outOfStockSkus embedded JSON
  'tier4_manual'          -- hard anti-bot; deep-link only, user eyeballs stock
);

CREATE TYPE stock_status AS ENUM ('in_stock', 'sold_out', 'unknown');

CREATE TYPE brand_discovery_source AS ENUM (
  'llm_candidate', 'listicle_scrape', 'seed', 'owned_inventory'
);

CREATE TYPE climate_zone AS ENUM ('chicago_cold', 'miami_warm', 'all_climate');

CREATE TYPE outfit_slot AS ENUM (
  'top', 'bottom', 'outerwear', 'shoes', 'hat', 'accessory'
);

CREATE TYPE activity_context AS ENUM ('gym', 'hangout', 'nice_dinner');

CREATE TYPE swipe_direction AS ENUM ('right_like', 'left_pass');

CREATE TYPE outfit_decision AS ENUM ('accepted', 'rejected', 'pending');

-- =============================================================================
-- BRANDS — taste anchors, allowlist, known-brands exclusion set
-- =============================================================================

CREATE TABLE brands (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL UNIQUE,
  homepage_url    TEXT,
  -- Anti-hallucination gate: NOT surfaced until BOTH a real homepage AND a real
  -- product URL resolve via live fetch.
  homepage_verified_at  TIMESTAMPTZ,
  sample_product_verified_at TIMESTAMPTZ,
  discovery_source brand_discovery_source NOT NULL DEFAULT 'seed',
  -- Scraper may target this brand. SET ONLY by a deliberate user/settings action
  -- (Screen 5 toggle) — NEVER auto-set by the discovery exists-gate. The exists-gate
  -- records a candidate adapter + detected tier (below) but leaves this FALSE.
  is_allowlisted  BOOLEAN NOT NULL DEFAULT FALSE,
  is_known        BOOLEAN NOT NULL DEFAULT FALSE,  -- MINUSed from novelty discovery
  detected_tier   scraper_tier,                     -- exists-gate's probe result; advisory only
  is_premium      BOOLEAN NOT NULL DEFAULT FALSE,  -- brand-level premium flag (seed or admin)
  price_tier_low  INTEGER,                          -- USD cents
  price_tier_high INTEGER,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_brands_discovery_eligible ON brands (is_known)
  WHERE homepage_verified_at IS NOT NULL AND sample_product_verified_at IS NOT NULL;
CREATE INDEX idx_brands_allowlist ON brands (is_allowlisted) WHERE is_allowlisted;

-- =============================================================================
-- RETAILER ADAPTERS — modular scraper sources; adding one = config row, not code
-- =============================================================================

CREATE TABLE retailer_adapters (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_name     TEXT NOT NULL UNIQUE,
  base_url          TEXT NOT NULL,
  tier              scraper_tier NOT NULL,
  config            JSONB NOT NULL DEFAULT '{}'::jsonb,  -- feed path, selectors, headers, templates
  enabled           BOOLEAN NOT NULL DEFAULT TRUE,
  min_poll_interval_seconds INTEGER NOT NULL DEFAULT 3600,
  honor_robots_txt  BOOLEAN NOT NULL DEFAULT TRUE,
  last_polled_at    TIMESTAMPTZ,
  last_success_at   TIMESTAMPTZ,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE brands ADD COLUMN retailer_adapter_id UUID REFERENCES retailer_adapters(id) ON DELETE SET NULL;

-- =============================================================================
-- ITEMS — single source of truth across ALL lifecycle statuses
-- =============================================================================

CREATE TABLE items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status          item_status NOT NULL,
  category        item_category NOT NULL,

  -- Settled attribute VALUES (auto-settled high-confidence; user-confirmed chips).
  -- Per-attribute {value, confidence, source} provenance lives in item_attributes;
  -- these columns hold the resolved/displayed value for fast query + cohesion.
  -- NULL where vision could not settle (e.g. size/brand with no tag — NEVER fabricate).
  brand_id        UUID REFERENCES brands(id) ON DELETE SET NULL,  -- authoritative only from tag OCR
  size            TEXT,                          -- authoritative only from tag OCR; NULL otherwise
  dominant_color_hex TEXT,                        -- '#RRGGBB' — drives HSV color-theory cohesion
  secondary_color_hex TEXT,
  pattern         TEXT,
  style           TEXT,
  fit             TEXT,
  material        TEXT,

  climate_zone    climate_zone NOT NULL DEFAULT 'all_climate',
  formality_rank  SMALLINT,                      -- 1=gym .. 5=nice_dinner; gates outfit assembly

  is_recommendation BOOLEAN NOT NULL DEFAULT FALSE,  -- TRUE for rows born in discovery
  recommendation_id UUID,                            -- FK added after recommendations table

  primary_image_url   TEXT,                       -- Vercel Blob URLs (see Hosting for access model)
  back_image_url      TEXT,
  tag_image_url       TEXT,                       -- interior care/size tag, OCR source

  wear_count      INTEGER NOT NULL DEFAULT 0,     -- rotation driver (condition NOT tracked)
  last_worn_at    TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  cataloged_at    TIMESTAMPTZ,                    -- owned: vision pipeline finished
  added_to_cart_at TIMESTAMPTZ,
  purchased_confirmed_at TIMESTAMPTZ,             -- purchased->active transition
  archived_at     TIMESTAMPTZ,

  -- Lifecycle ↔ provenance invariant. An OWNED-lineage item (is_recommendation=FALSE,
  -- born in vision) is NEVER 'active' — 'active' is reached only via purchased→active,
  -- which is always recommendation-lineage. Owned items retire straight to 'archived'.
  CONSTRAINT chk_rec_linkage CHECK (
    (is_recommendation AND status IN ('recommended','cart','purchased','active','passed','archived'))
    OR (NOT is_recommendation AND status IN ('owned','archived'))
  )
);
CREATE INDEX idx_items_status ON items (status);
CREATE INDEX idx_items_category ON items (category);
CREATE INDEX idx_items_climate ON items (climate_zone);
CREATE INDEX idx_items_wardrobe ON items (category, climate_zone)
  WHERE status IN ('owned','active');
CREATE INDEX idx_items_brand ON items (brand_id);

-- ----------------------------------------------------------------------------
-- ITEM_ATTRIBUTES — canonical {value, confidence, source} per-attribute store
-- ----------------------------------------------------------------------------
CREATE TABLE item_attributes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  attr_name   TEXT NOT NULL,                     -- 'category'|'dominant_color'|'brand'|'size'|'fit'|...
  value       TEXT,                              -- NULL when not inferable
  confidence  attr_confidence NOT NULL,
  source      attr_source NOT NULL,
  vision_model TEXT,                             -- 'claude-haiku-4-5' | 'claude-opus-4-8'
  raw_json     JSONB,                            -- structured-output block (trimmed) for this attribute
  needs_confirmation BOOLEAN NOT NULL DEFAULT FALSE,  -- TRUE for med/low -> chip in UI
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (item_id, attr_name)
);
CREATE INDEX idx_item_attributes_item ON item_attributes (item_id);
CREATE INDEX idx_item_attributes_unconfirmed ON item_attributes (item_id) WHERE needs_confirmation;

-- =============================================================================
-- RECOMMENDATIONS — candidate product detail for discovery rows (price SHOWN here)
-- =============================================================================

CREATE TABLE recommendations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id         UUID NOT NULL UNIQUE REFERENCES items(id) ON DELETE CASCADE,
  brand_id        UUID REFERENCES brands(id) ON DELETE SET NULL,
  retailer_adapter_id UUID REFERENCES retailer_adapters(id) ON DELETE SET NULL,

  product_url     TEXT NOT NULL,                 -- direct manual-buy deep link
  product_handle  TEXT,
  title           TEXT NOT NULL,
  price_cents     INTEGER,                       -- SHOWN in discovery (budget tracking)
  currency        TEXT NOT NULL DEFAULT 'USD',
  is_premium      BOOLEAN NOT NULL DEFAULT FALSE,-- splurge accent; surfaced sparingly

  comparative_notes TEXT,
  compatibility_count INTEGER,                   -- # owned items this works with
  compatibility_flag  BOOLEAN NOT NULL DEFAULT FALSE,  -- TRUE -> 'works with only N you own' warning

  cohesion_score  NUMERIC(5,4),                  -- 0..1 rule-based prefilter score
  llm_judge_rank  INTEGER,                       -- final-ranker position among top ~15
  passed_climate_gate BOOLEAN NOT NULL DEFAULT FALSE,
  passed_price_band   BOOLEAN NOT NULL DEFAULT FALSE,

  -- Rolled-up per-size availability (deterministic function over recommendation_sizes,
  -- see Scraper §Data flow). tier_used records WHICH tier produced the rollup;
  -- last_verify_fail_soft distinguishes a real 'unknown' from a fail-soft 'unknown'.
  stock_status    stock_status NOT NULL DEFAULT 'unknown',
  stock_checked_at TIMESTAMPTZ,
  tier_used       scraper_tier,
  last_verify_fail_soft BOOLEAN NOT NULL DEFAULT FALSE,

  surfaced_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_recommendations_brand ON recommendations (brand_id);
CREATE INDEX idx_recommendations_cohesion ON recommendations (cohesion_score DESC);

ALTER TABLE items
  ADD CONSTRAINT fk_items_recommendation
  FOREIGN KEY (recommendation_id) REFERENCES recommendations(id) ON DELETE SET NULL;

-- Per-size live availability (tiered; fail-soft to 'unknown'). Boolean per size, never a count.
CREATE TABLE recommendation_sizes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recommendation_id UUID NOT NULL REFERENCES recommendations(id) ON DELETE CASCADE,
  size_label      TEXT NOT NULL,                 -- option1/title from variant feed
  variant_id      TEXT,                          -- shopify variant id / colorcode-size key
  stock           stock_status NOT NULL DEFAULT 'unknown',
  checked_at      TIMESTAMPTZ,
  tier_used       scraper_tier,
  UNIQUE (recommendation_id, size_label)
);
CREATE INDEX idx_rec_sizes_rec ON recommendation_sizes (recommendation_id);

-- =============================================================================
-- DISCOVERY SWIPES + CART + PURCHASE TRACKING
-- =============================================================================

-- Records ONLY the initial deck decision (one terminal swipe per candidate).
-- Post-swipe lifecycle reversals (cart-delete, not-bought) do NOT write here —
-- they feed learned_signals directly (see §Learning).
CREATE TABLE swipes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  direction   swipe_direction NOT NULL,
  swiped_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (item_id)                                -- one terminal deck decision per candidate
);
CREATE INDEX idx_swipes_direction ON swipes (direction);

CREATE TABLE cart (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     UUID NOT NULL UNIQUE REFERENCES items(id) ON DELETE CASCADE,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  compatibility_flag BOOLEAN NOT NULL DEFAULT FALSE,  -- snapshot at add time
  removed_at  TIMESTAMPTZ                          -- soft-remove (kept for learning)
);
CREATE INDEX idx_cart_active ON cart (added_at) WHERE removed_at IS NULL;

-- Buy-link click tracker. On confirm=TRUE, item flips to 'active' (outfit-eligible).
CREATE TABLE purchase_clicks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id       UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  recommendation_id UUID REFERENCES recommendations(id) ON DELETE SET NULL,
  product_url   TEXT NOT NULL,
  price_cents_at_click INTEGER,
  clicked_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_purchased BOOLEAN,                     -- TRUE bought / FALSE didn't / NULL pending
  confirmed_at  TIMESTAMPTZ,
  amount_paid_cents INTEGER                         -- actual spend, feeds budget ledger
);
CREATE INDEX idx_purchase_clicks_pending ON purchase_clicks (clicked_at)
  WHERE confirmed_purchased IS NULL;
CREATE INDEX idx_purchase_clicks_item ON purchase_clicks (item_id);

-- =============================================================================
-- OUTFITS — complete head-to-toe sets referencing item IDs
-- =============================================================================

CREATE TABLE outfits (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  activity      activity_context NOT NULL,
  climate_zone  climate_zone NOT NULL,
  cohesion_score NUMERIC(5,4),                    -- rule-based color/fit/formality score
  llm_judge_notes TEXT,                            -- final-ranker rationale (reused engine)
  decision      outfit_decision NOT NULL DEFAULT 'pending',
  decided_at    TIMESTAMPTZ,
  suggested_for_date DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Idempotency key is (suggested_for_date, climate_zone): the daily batch curates
  -- per climate zone, so a same-day climate switch produces (or reuses) a distinct batch.
  UNIQUE (suggested_for_date, climate_zone, activity)
);
CREATE INDEX idx_outfits_date ON outfits (suggested_for_date);
CREATE INDEX idx_outfits_pending ON outfits (suggested_for_date, climate_zone) WHERE decision = 'pending';

CREATE TABLE outfit_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  outfit_id   UUID NOT NULL REFERENCES outfits(id) ON DELETE CASCADE,
  item_id     UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  slot        outfit_slot NOT NULL,
  UNIQUE (outfit_id, slot),                         -- exactly one item per slot
  UNIQUE (outfit_id, item_id)                       -- no item twice in one outfit
);
CREATE INDEX idx_outfit_items_item ON outfit_items (item_id);

-- =============================================================================
-- WEAR_LOG — accepted-outfit wear events (frequency only; condition out of scope)
-- =============================================================================

CREATE TABLE wear_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  outfit_id   UUID REFERENCES outfits(id) ON DELETE SET NULL,
  worn_on     DATE NOT NULL DEFAULT CURRENT_DATE,
  logged_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_wear_log_outfit ON wear_log (outfit_id);
CREATE INDEX idx_wear_log_date ON wear_log (worn_on);

CREATE TABLE wear_log_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wear_log_id UUID NOT NULL REFERENCES wear_log(id) ON DELETE CASCADE,
  item_id     UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  slot        outfit_slot NOT NULL,
  UNIQUE (wear_log_id, item_id)
);
CREATE INDEX idx_wear_log_items_item ON wear_log_items (item_id);

-- =============================================================================
-- PREFERENCES — upfront form responses + learned accept/reject signals
-- =============================================================================

CREATE TABLE preferences (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  preferred_styles    TEXT[] NOT NULL DEFAULT '{}',
  preferred_colors    TEXT[] NOT NULL DEFAULT '{}',
  preferred_fits      TEXT[] NOT NULL DEFAULT '{}',
  anchor_brand_ids    UUID[] NOT NULL DEFAULT '{}',   -- seed brands for novelty engine
  aesthetic_notes     TEXT,
  build_notes         TEXT,
  total_budget_cents  INTEGER NOT NULL DEFAULT 100000, -- ~$1000 new-wardrobe build
  price_band_low_cents  INTEGER NOT NULL DEFAULT 4000,  -- ~$40 per-item floor
  price_band_high_cents INTEGER NOT NULL DEFAULT 18000, -- ~$180 per-item ceiling
  home_climate    climate_zone NOT NULL DEFAULT 'chicago_cold',
  school_climate  climate_zone NOT NULL DEFAULT 'miami_warm',
  learning_rate   NUMERIC(4,3) NOT NULL DEFAULT 0.200,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE learned_signals (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_dim  TEXT NOT NULL,                       -- 'brand'|'style'|'color'|'fit'|'category'
  signal_key  TEXT NOT NULL,
  weight      NUMERIC(6,4) NOT NULL DEFAULT 0,     -- positive=liked, negative=disliked
  positive_events INTEGER NOT NULL DEFAULT 0,
  negative_events INTEGER NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (signal_dim, signal_key)
);
CREATE INDEX idx_learned_signals_dim ON learned_signals (signal_dim);

-- =============================================================================
-- BUDGET LEDGER — derived from confirmed purchases (price only on the buy side)
-- =============================================================================
CREATE TABLE budget_ledger (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_click_id UUID REFERENCES purchase_clicks(id) ON DELETE SET NULL,
  item_id     UUID REFERENCES items(id) ON DELETE SET NULL,
  amount_cents INTEGER NOT NULL,
  spent_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_budget_ledger_item ON budget_ledger (item_id);

-- =============================================================================
-- VISION JOBS — pipeline run tracking (Haiku default / Opus accuracy / Batches)
-- =============================================================================
CREATE TYPE vision_job_status AS ENUM ('pending', 'done', 'failed', 'batch_awaiting');

CREATE TABLE vision_jobs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     UUID REFERENCES items(id) ON DELETE CASCADE,
  model       TEXT NOT NULL,                       -- 'claude-haiku-4-5' | 'claude-opus-4-8'
  used_batch_api BOOLEAN NOT NULL DEFAULT FALSE,    -- 50% off path
  batch_id    TEXT,                                 -- Anthropic Batches API id while awaiting
  garment_processed BOOLEAN NOT NULL DEFAULT FALSE,
  tag_processed   BOOLEAN NOT NULL DEFAULT FALSE,
  input_tokens    INTEGER,
  output_tokens   INTEGER,
  status      vision_job_status NOT NULL DEFAULT 'pending',  -- pending|done|failed|batch_awaiting
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX idx_vision_jobs_item ON vision_jobs (item_id);
```

- [ ] 2. Confirm the file parses as well-formed SQL by counting top-level statements (sanity check, not a DB apply). Run:
```powershell
Select-String -Path "db\migrations\0001_canonical_schema.sql" -Pattern '^\s*(CREATE TABLE|CREATE TYPE|CREATE INDEX|ALTER TABLE)' | Measure-Object | Select-Object -ExpandProperty Count
```
Expected output: `46` (13 `CREATE TYPE` enums, 17 `CREATE TABLE`, 2 `ALTER TABLE`, 28 `CREATE INDEX` — total of those leading-keyword lines = 46). If the number differs, a statement was dropped or mangled — re-check against the spec block above before proceeding.

- [ ] 3. Commit:
```powershell
git add db/migrations/0001_canonical_schema.sql
git commit -m @'
feat(db): canonical schema migration 0001 (§Data Model verbatim)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task S2 — Migration `0002_jobs_queue.sql` (§jobs queue DDL, verbatim)

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\db\migrations\0002_jobs_queue.sql`

The jobs queue is operational plumbing (the sole frontend↔worker seam), split into its own migration per the canon. Reproduce the §jobs queue SQL verbatim.

- [ ] 1. Create `db/migrations/0002_jobs_queue.sql` with the **exact** content below (spec §"The `jobs` queue" SQL verbatim):

```sql
CREATE TYPE job_type   AS ENUM ('vision_catalog','stock_verify','discovery_run');
CREATE TYPE job_status AS ENUM ('queued','running','done','failed','canceled');

CREATE TABLE jobs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type          job_type   NOT NULL,
  status        job_status NOT NULL DEFAULT 'queued',
  priority      SMALLINT   NOT NULL DEFAULT 0,        -- vision/discovery > stock
  payload       JSONB      NOT NULL DEFAULT '{}'::jsonb,  -- {item_id} | {recommendation_id?} | {anchors,count} | {batch:true,batch_id?}
  dedupe_key    TEXT,                                  -- natural-key dedupe
  run_after     TIMESTAMPTZ NOT NULL DEFAULT now(),    -- backoff / scheduled-soon / batch poll delay
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 5,
  locked_by     TEXT,
  last_error    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at    TIMESTAMPTZ,
  finished_at   TIMESTAMPTZ
);
CREATE INDEX idx_jobs_due ON jobs (run_after) WHERE status = 'queued';
CREATE UNIQUE INDEX idx_jobs_dedupe ON jobs (type, dedupe_key)
  WHERE status IN ('queued','running') AND dedupe_key IS NOT NULL;
```

- [ ] 2. Sanity-check statement count:
```powershell
Select-String -Path "db\migrations\0002_jobs_queue.sql" -Pattern '^\s*(CREATE TABLE|CREATE TYPE|CREATE INDEX|CREATE UNIQUE INDEX)' | Measure-Object | Select-Object -ExpandProperty Count
```
Expected output: `5`. If you see `4`, the dedupe index line was dropped.

- [ ] 3. Commit:
```powershell
git add db/migrations/0002_jobs_queue.sql
git commit -m @'
feat(db): jobs queue migration 0002 (§Infrastructure verbatim)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task S3 — Testcontainers helper `db/tests/helpers/container.ts`

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\db\tests\helpers\container.ts`

This is the shared fixture every DB-touching test in the workspace uses (schema, queue, cold-start, worker). It spins `postgres:16-alpine`, runs all migrations once against the live container, hands tests a `pg.Pool`, and wraps each test body in a `BEGIN … ROLLBACK` so real CHECK/FK/partial-unique constraints fire without persisting state. **REQUIRES Docker running.**

- [ ] 1. Create `db/tests/helpers/container.ts` with this exact content:

```ts
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool, type PoolClient } from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '..', '..', 'migrations');

export interface ContainerHandle {
  container: StartedPostgreSqlContainer;
  pool: Pool;
  /** Run `fn` inside a transaction that is ALWAYS rolled back. */
  inRolledBackTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T>;
  stop(): Promise<void>;
}

/** Apply every db/migrations/*.sql in lexical order against an already-connected pool. */
async function applyMigrations(pool: Pool): Promise<void> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    await pool.query(sql);
  }
}

/**
 * Start postgres:16-alpine, apply all migrations once, return a handle.
 * Falls back to DATABASE_URL_TEST (a throwaway Neon branch) when set, so the
 * suite can run if Docker Desktop is unavailable (documented fallback only).
 */
export async function startSchemaContainer(): Promise<ContainerHandle> {
  if (process.env.DATABASE_URL_TEST) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST });
    await applyMigrations(pool);
    return {
      container: undefined as unknown as StartedPostgreSqlContainer,
      pool,
      inRolledBackTx: (fn) => inRolledBackTx(pool, fn),
      stop: async () => {
        await pool.end();
      },
    };
  }

  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const pool = new Pool({ connectionString: container.getConnectionUri() });
  await applyMigrations(pool);
  return {
    container,
    pool,
    inRolledBackTx: (fn) => inRolledBackTx(pool, fn),
    stop: async () => {
      await pool.end();
      await container.stop();
    },
  };
}

async function inRolledBackTx<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    return await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

// --- Shared lazy singleton (one container per process) -----------------------
// Every DB/worker test imports `getContainerPool` / `withRolledBackClient` from
// this module. The pin: these EXACT exported symbol names are the contract.

let sharedHandle: Promise<ContainerHandle> | undefined;

/** Start (or reuse) the single per-process container handle. */
function sharedContainer(): Promise<ContainerHandle> {
  if (!sharedHandle) sharedHandle = startSchemaContainer();
  return sharedHandle;
}

/**
 * Lazy module-level SINGLETON: starts ONE postgres:16-alpine container per
 * process on first call (running all migrations), and returns its pg.Pool.
 * Every subsequent call reuses the same container/pool. Async because the
 * first call awaits container startup; callers `await getContainerPool()`
 * (typically once in an async `beforeAll`, then reuse the resolved pool).
 */
export async function getContainerPool(): Promise<Pool> {
  const handle = await sharedContainer();
  return handle.pool;
}

/**
 * Check out a client from the shared container pool, BEGIN, run `fn`, ALWAYS
 * ROLLBACK, release. Nothing the body writes persists between tests.
 */
export async function withRolledBackClient(fn: (client: PoolClient) => Promise<void>): Promise<void> {
  const handle = await sharedContainer();
  const client = await handle.pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
```

> **Pinned exports (the contract for Part 4):** this helper exports, by these EXACT names — `startSchemaContainer`, the `ContainerHandle` interface (with `.pool`, `.inRolledBackTx`, `.stop`), `getContainerPool()`, and `withRolledBackClient()`. Part 4 imports `getContainerPool` / `withRolledBackClient` from `./helpers/container.js` verbatim.

- [ ] 2. Typecheck the helper (no Docker needed for this step) to catch import/type errors early:
```powershell
pnpm --filter @wardrobe/db exec tsc --noEmit
```
Expected output: no errors, exits 0. (If `@testcontainers/postgresql` or `pg` types are missing, P0-1's `db/package.json` devDeps were not installed — run the workspace install from the toolchain commands first.)

- [ ] 3. Commit:
```powershell
git add db/tests/helpers/container.ts
git commit -m @'
test(db): Testcontainers helper (postgres:16-alpine + migrations + rollback tx)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task S4 — Idempotent migrate runner `db/scripts/migrate.ts` (TDD)

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\db\scripts\migrate.ts`
- create: `C:\Users\chiov\Projects\wardrobe\db\tests\migrate.test.ts`

The runner applies numbered `.sql` files in lexical order, each in its own transaction, recording `filename + checksum` in `schema_migrations`; it skips already-applied files and refuses on checksum drift. Tested against the container. **REQUIRES Docker running.**

- [ ] 1. Write the failing test first. Create `db/tests/migrate.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { runMigrations } from '../scripts/migrate.js';

let container: StartedPostgreSqlContainer;
let url: string;
let pool: Pool;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine').start();
  url = container.getConnectionUri();
  pool = new Pool({ connectionString: url });
}, 120_000);

afterAll(async () => {
  await pool.end();
  await container.stop();
});

describe('runMigrations', () => {
  it('applies 0001+0002 on a fresh DB and records both in schema_migrations', async () => {
    const applied = await runMigrations(url);
    expect(applied).toEqual(['0001_canonical_schema.sql', '0002_jobs_queue.sql']);

    const { rows } = await pool.query(
      `SELECT filename FROM schema_migrations ORDER BY filename`,
    );
    expect(rows.map((r) => r.filename)).toEqual([
      '0001_canonical_schema.sql',
      '0002_jobs_queue.sql',
    ]);

    // The canonical tables really exist.
    const t = await pool.query(
      `SELECT to_regclass('public.items') AS items, to_regclass('public.jobs') AS jobs`,
    );
    expect(t.rows[0].items).toBe('items');
    expect(t.rows[0].jobs).toBe('jobs');
  });

  it('is a no-op on re-run (skips already-applied files, no error)', async () => {
    const applied = await runMigrations(url);
    expect(applied).toEqual([]); // nothing new applied
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM schema_migrations`);
    expect(rows[0].n).toBe(2); // still exactly two
  });

  it('refuses when an applied file checksum drifts', async () => {
    // Corrupt the recorded checksum so the on-disk file no longer matches.
    await pool.query(
      `UPDATE schema_migrations SET checksum = 'deadbeef' WHERE filename = '0001_canonical_schema.sql'`,
    );
    await expect(runMigrations(url)).rejects.toThrow(/checksum mismatch/i);
  });
});
```

- [ ] 2. Run it to confirm it FAILS (no implementation yet). Run:
```powershell
pnpm --filter @wardrobe/db test -- db/tests/migrate.test.ts
```
Expected output: the run fails to resolve the import — error like `Failed to resolve import "../scripts/migrate.js"` / `Cannot find module` (the runner does not exist yet). This is the red state.

- [ ] 3. Implement the runner. Create `db/scripts/migrate.ts`:

```ts
import { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '..', 'migrations');

function checksum(sql: string): string {
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

/**
 * Apply every pending db/migrations/*.sql in lexical order. Idempotent:
 *  - records each applied file in schema_migrations(filename, applied_at, checksum)
 *  - skips files already recorded
 *  - verifies the recorded checksum matches the on-disk file; throws on drift
 *  - applies each file inside its own transaction
 * Returns the list of filenames newly applied this run (empty on a no-op re-run).
 */
export async function runMigrations(connectionString: string): Promise<string[]> {
  const pool = new Pool({ connectionString });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ DEFAULT now(),
        checksum   TEXT
      )
    `);

    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    const { rows } = await pool.query<{ filename: string; checksum: string }>(
      `SELECT filename, checksum FROM schema_migrations`,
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

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query(
          `INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)`,
          [file, sum],
        );
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
    return applied;
  } finally {
    await pool.end();
  }
}

// CLI entry: `tsx db/scripts/migrate.ts` -> applies against DATABASE_URL_UNPOOLED.
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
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
```

- [ ] 4. Run the test again to confirm it PASSES (Docker must be running). Run:
```powershell
pnpm --filter @wardrobe/db test -- db/tests/migrate.test.ts
```
Expected output: `3 passed` (the three `it` blocks: fresh apply, no-op re-run, checksum-drift refusal). Test file shows green.

- [ ] 5. Wire the root `pnpm migrate` script if not already present (P0-1 sets root scripts; confirm `"migrate": "tsx db/scripts/migrate.ts"` exists in root `package.json`). Verify the CLI guard exits non-zero with no env:
```powershell
$env:DATABASE_URL_UNPOOLED = $null; pnpm dlx tsx db/scripts/migrate.ts; echo "exit=$LASTEXITCODE"
```
Expected output: prints `DATABASE_URL_UNPOOLED is required to run migrations.` and `exit=1`.

- [ ] 6. Commit:
```powershell
git add db/scripts/migrate.ts db/tests/migrate.test.ts
git commit -m @'
feat(db): idempotent migrate runner (per-file txn, schema_migrations, checksum guard)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task S5 — Schema smoke test: tables + enums exist (TDD against container)

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\db\tests\schema.test.ts`

This is the structural half of the Phase-0 schema acceptance gate: after migrations run, the key tables, enums, and `gen_random_uuid()` exist. Task S6 adds the constraint-firing half (`chk_rec_linkage`) to the same file. **REQUIRES Docker running.** Uses the Task S3 helper.

- [ ] 1. Write the failing test first. Create `db/tests/schema.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startSchemaContainer, type ContainerHandle } from './helpers/container.js';

let h: ContainerHandle;

beforeAll(async () => {
  h = await startSchemaContainer();
}, 120_000);

afterAll(async () => {
  await h.stop();
});

describe('canonical schema structure', () => {
  it('creates the key domain tables', async () => {
    const expected = [
      'brands', 'retailer_adapters', 'items', 'item_attributes',
      'recommendations', 'recommendation_sizes', 'swipes', 'cart',
      'purchase_clicks', 'outfits', 'outfit_items', 'wear_log',
      'wear_log_items', 'preferences', 'learned_signals', 'budget_ledger',
      'vision_jobs', 'jobs',
    ];
    const { rows } = await h.pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [expected],
    );
    const found = rows.map((r) => r.table_name).sort();
    expect(found).toEqual([...expected].sort());
  });

  it('creates the canonical ENUM types with verbatim labels', async () => {
    const { rows } = await h.pool.query<{ typname: string; labels: string[] }>(
      `SELECT t.typname, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
         FROM pg_type t
         JOIN pg_enum e ON e.enumtypid = t.oid
        WHERE t.typname IN ('item_status','job_type','job_status','climate_zone')
        GROUP BY t.typname`,
    );
    const byName = Object.fromEntries(rows.map((r) => [r.typname, r.labels]));
    expect(byName.item_status).toEqual([
      'owned', 'recommended', 'cart', 'purchased', 'active', 'passed', 'archived',
    ]);
    expect(byName.job_type).toEqual(['vision_catalog', 'stock_verify', 'discovery_run']);
    expect(byName.job_status).toEqual(['queued', 'running', 'done', 'failed', 'canceled']);
    expect(byName.climate_zone).toEqual(['chicago_cold', 'miami_warm', 'all_climate']);
  });

  it('has pgcrypto so gen_random_uuid() works', async () => {
    const { rows } = await h.pool.query<{ uuid: string }>(`SELECT gen_random_uuid() AS uuid`);
    expect(rows[0].uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('has the discovery-eligible partial index and idx_jobs_dedupe', async () => {
    const { rows } = await h.pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public'
          AND indexname IN ('idx_brands_discovery_eligible','idx_jobs_dedupe','idx_jobs_due')`,
    );
    const names = rows.map((r) => r.indexname).sort();
    expect(names).toEqual(['idx_brands_discovery_eligible', 'idx_jobs_dedupe', 'idx_jobs_due']);
  });
});
```

- [ ] 2. Run it to confirm it FAILS until the helper applies migrations correctly (it should actually pass if S1–S4 are correct; run to confirm green, since the implementation it depends on already exists). Run:
```powershell
pnpm --filter @wardrobe/db test -- db/tests/schema.test.ts
```
Expected output: `4 passed`. (If a table or enum assertion fails, the migration SQL drifted from the spec — fix `0001`/`0002`, not the test.)

- [ ] 3. Commit:
```powershell
git add db/tests/schema.test.ts
git commit -m @'
test(db): schema smoke test — tables/enums/indexes/pgcrypto exist (real PG)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task S6 — `chk_rec_linkage` rejects an owned+active row (TDD against container)

**Files:**
- modify: `C:\Users\chiov\Projects\wardrobe\db\tests\schema.test.ts`

The semantic half of the acceptance gate: the lifecycle↔provenance invariant must fire at the database level. Inserting `is_recommendation = FALSE` with `status = 'active'` must be rejected by `chk_rec_linkage`; the two legal lineages must be accepted. Each assertion runs inside a rolled-back transaction so nothing persists. **REQUIRES Docker running.**

- [ ] 1. Add a failing `describe` block to `db/tests/schema.test.ts` (append after the existing `describe('canonical schema structure', …)` block; reuses the same `h` handle and `beforeAll`/`afterAll`):

```ts
describe('chk_rec_linkage invariant', () => {
  it('REJECTS an owned-lineage row in active status (is_recommendation=FALSE, status=active)', async () => {
    await expect(
      h.inRolledBackTx(async (client) => {
        await client.query(
          `INSERT INTO items (status, category, is_recommendation)
           VALUES ('active', 'tops', FALSE)`,
        );
      }),
    ).rejects.toThrow(/chk_rec_linkage/);
  });

  it('ACCEPTS an owned-lineage row in owned status', async () => {
    const id = await h.inRolledBackTx(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO items (status, category, is_recommendation)
         VALUES ('owned', 'tops', FALSE) RETURNING id`,
      );
      return rows[0].id;
    });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('ACCEPTS a recommendation-lineage row in active status', async () => {
    const id = await h.inRolledBackTx(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO items (status, category, is_recommendation)
         VALUES ('active', 'shoes', TRUE) RETURNING id`,
      );
      return rows[0].id;
    });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('REJECTS a recommendation-lineage row in owned status', async () => {
    await expect(
      h.inRolledBackTx(async (client) => {
        await client.query(
          `INSERT INTO items (status, category, is_recommendation)
           VALUES ('owned', 'tops', TRUE)`,
        );
      }),
    ).rejects.toThrow(/chk_rec_linkage/);
  });
});
```

- [ ] 2. Run to confirm green (the constraint already exists in `0001`, so this verifies it actually fires). Run:
```powershell
pnpm --filter @wardrobe/db test -- db/tests/schema.test.ts -t "chk_rec_linkage"
```
Expected output: `4 passed` (the four invariant cases). If the owned+active insert does NOT throw, the CHECK in `0001_canonical_schema.sql` was mangled — fix the migration, not the test.

- [ ] 3. Run the full db schema file once more to confirm both describe blocks pass together:
```powershell
pnpm --filter @wardrobe/db test -- db/tests/schema.test.ts
```
Expected output: `8 passed` (4 structural + 4 invariant).

- [ ] 4. Commit:
```powershell
git add db/tests/schema.test.ts
git commit -m @'
test(db): chk_rec_linkage rejects owned+active, accepts both legal lineages (real PG)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

> **Group acceptance.** After S1–S6: `pnpm --filter @wardrobe/db test` runs `migrate.test.ts` + `schema.test.ts` green against an ephemeral `postgres:16-alpine`; both migrations are recorded idempotently in `schema_migrations`; the canonical tables/enums/indexes exist; and `chk_rec_linkage` provably rejects an owned+active row. The queue-primitive and queue-concurrency tests (`db/queue.ts`, `db/tests/queue-concurrency.test.ts`) and the connection factories (`db/pool.ts`, `db/client.ts`, `db/cold-start.ts`) belong to sibling task groups (P0-5, P0-6, P0-7) and consume migration `0002` + this same container helper — they are out of scope here.

---

### Part 4 — Jobs queue primitives + worker tick skeleton + real-Postgres concurrency test group

> Prereqs already done by earlier task groups (do NOT redo): P0-1 scaffold (`pnpm-workspace.yaml`, `tsconfig.base.json`, per-package `package.json`/`tsconfig.json` for `@wardrobe/db` and `@wardrobe/worker`, root scripts, `vitest.workspace.ts`); P0-2 `db/ztypes.ts` (exports `JobType`, `JobStatus` Zod enums + inferred types); P0-4 `db/migrations/0001_canonical_schema.sql`, `db/migrations/0002_jobs_queue.sql`, `db/scripts/migrate.ts`, and the **shared container helper** `db/tests/helpers/container.ts` (spins `postgres:16-alpine`, runs migrations, exposes the shared pool + a per-test rolled-back client); P0-5 `db/pool.ts` (`getPool()`, pooled app path). **The DB connection factories `db/client.ts` (`getWorkerPool()`) and `db/cold-start.ts` (`withColdStartRetry()`) are NOT a prior group — they are created in this part by Tasks Q11a/Q11b (just before Task Q12).**
> All work is on branch `phase-0/foundation`. All `pnpm` commands run from repo root `C:\Users\chiov\Projects\wardrobe`. The DB/queue test tasks REQUIRE Docker Desktop running (Testcontainers). Verify once before starting: `docker info` must succeed.
> The `db/tests/helpers/container.ts` helper (created in **Part 3 Task S3**) exports, by these EXACT names: `withRolledBackClient(fn: (client: pg.PoolClient) => Promise<void>): Promise<void>` (BEGIN → run → ROLLBACK) and `getContainerPool(): Promise<pg.Pool>` (the shared per-process container pool, migrations already applied). Tasks below import those two names verbatim from `./helpers/container.js`.
> The `@wardrobe/db` package uses NodeNext module resolution, so every relative import inside it (and in the worker's references to `db/tests/helpers/container.js`) carries an explicit `.js` extension.
> The `db/client.ts` (`getWorkerPool()`) and `db/cold-start.ts` (`withColdStartRetry()`) connection factories are created **in this part by Tasks Q11a and Q11b** (immediately before Task Q12).
> **The `db` and `worker` vitest projects run non-parallel** (`fileParallelism: false`, set in Task 4's `vitest.workspace.ts`): the committing suites (queue-concurrency, worker tick) and the rolled-back suites share ONE container, so parallel files must not interleave on the `jobs` table.

---

#### Task Q1 — Domain `Job` row type + `JobHandler` signature

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\db\types.ts`
- modify `C:\Users\chiov\Projects\wardrobe\db\tests\queue.test.ts` (create)

The `Job` interface mirrors the `jobs` columns **snake_case verbatim** (golden rule: no camelCase remapping of DB rows). `JobType`/`JobStatus` come from `db/ztypes.ts`.

1. - [ ] **Failing test first.** Create `db\tests\queue.test.ts` with a pure type/shape smoke test (no DB yet) so the file compiles against the type:
   ```ts
   import { describe, it, expect } from 'vitest';
   import type { Job } from '../types.js';
   import { JobType, JobStatus } from '../ztypes.js';

   describe('Job row type', () => {
     it('parses a job row literal matching the jobs columns verbatim', () => {
       const row: Job = {
         id: '00000000-0000-0000-0000-000000000000',
         type: 'vision_catalog',
         status: 'queued',
         priority: 0,
         payload: {},
         dedupe_key: null,
         run_after: new Date(0),
         attempts: 0,
         max_attempts: 5,
         locked_by: null,
         last_error: null,
         created_at: new Date(0),
         started_at: null,
         finished_at: null,
       };
       expect(JobType.parse(row.type)).toBe('vision_catalog');
       expect(JobStatus.parse(row.status)).toBe('queued');
       expect(row.max_attempts).toBe(5);
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts`
   Expected: FAIL — `Cannot find module '../types'` (file does not exist yet).
3. - [ ] **Minimal implementation.** Create `db\types.ts`:
   ```ts
   import type { JobType, JobStatus } from './ztypes.js';

   /** Mirrors the `jobs` table columns (snake_case verbatim). */
   export interface Job {
     id: string;
     type: JobType;
     status: JobStatus;
     priority: number;
     payload: Record<string, unknown>;
     dedupe_key: string | null;
     run_after: Date;
     attempts: number;
     max_attempts: number;
     locked_by: string | null;
     last_error: string | null;
     created_at: Date;
     started_at: Date | null;
     finished_at: Date | null;
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts`
   Expected: PASS — `1 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add db/types.ts db/tests/queue.test.ts
   git commit -m @'
   feat(db): Job row type mirroring jobs columns (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q2 — `enqueueJob()` with `idx_jobs_dedupe` no-op on duplicate pending

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\db\queue.ts`
- modify `C:\Users\chiov\Projects\wardrobe\db\tests\queue.test.ts`

`enqueueJob` does ONE INSERT and swallows the `idx_jobs_dedupe` unique-violation (Postgres SQLSTATE `23505`) so a double-tap with a matching pending `(type, dedupe_key)` returns `null`. All queue functions take an explicit `pg.PoolClient | pg.Pool` so tests can pass the rolled-back client.

1. - [ ] **Failing test first.** Append to `db\tests\queue.test.ts`:
   ```ts
   import { withRolledBackClient } from './helpers/container.js';
   import { enqueueJob } from '../queue.js';

   describe('enqueueJob (real Postgres)', () => {
     it('inserts a job and returns its id', async () => {
       await withRolledBackClient(async (c) => {
         const res = await enqueueJob(c, 'vision_catalog', { item_id: 'x' }, { priority: 3, dedupeKey: 'item:x' });
         expect(res).not.toBeNull();
         const { rows } = await c.query('SELECT type, status, priority, payload, dedupe_key, attempts, max_attempts FROM jobs WHERE id = $1', [res!.id]);
         expect(rows[0]).toMatchObject({ type: 'vision_catalog', status: 'queued', priority: 3, dedupe_key: 'item:x', attempts: 0, max_attempts: 5 });
         expect(rows[0].payload).toEqual({ item_id: 'x' });
       });
     });

     it('is a no-op (returns null) on a duplicate (type, dedupe_key) while one is queued', async () => {
       await withRolledBackClient(async (c) => {
         const first = await enqueueJob(c, 'stock_verify', {}, { dedupeKey: 'cart:sweep' });
         expect(first).not.toBeNull();
         const dup = await enqueueJob(c, 'stock_verify', {}, { dedupeKey: 'cart:sweep' });
         expect(dup).toBeNull();
         const { rows } = await c.query("SELECT count(*)::int AS n FROM jobs WHERE type='stock_verify' AND dedupe_key='cart:sweep'");
         expect(rows[0].n).toBe(1);
       });
     });

     it('allows two NULL-dedupe_key jobs of the same type (partial index excludes NULLs)', async () => {
       await withRolledBackClient(async (c) => {
         const a = await enqueueJob(c, 'discovery_run', {});
         const b = await enqueueJob(c, 'discovery_run', {});
         expect(a).not.toBeNull();
         expect(b).not.toBeNull();
       });
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "enqueueJob"`
   Expected: FAIL — `Cannot find module '../queue'`.
3. - [ ] **Minimal implementation.** Create `db\queue.ts` (this file accretes more functions in later tasks):
   ```ts
   import type { Pool, PoolClient } from 'pg';
   import type { JobType } from './ztypes.js';
   import type { Job } from './types.js';

   type Db = Pool | PoolClient;

   const STALE_RUNNING_MINUTES = 15;

   export interface EnqueueOpts {
     priority?: number;
     dedupeKey?: string | null;
     runAfter?: Date;
   }

   /** One INSERT; swallows the idx_jobs_dedupe unique-violation (double-tap = no-op → null). */
   export async function enqueueJob(
     db: Db,
     type: JobType,
     payload: object,
     opts: EnqueueOpts = {},
   ): Promise<{ id: string } | null> {
     const { priority = 0, dedupeKey = null, runAfter } = opts;
     try {
       const { rows } = await db.query(
         `INSERT INTO jobs (type, payload, priority, dedupe_key, run_after)
          VALUES ($1, $2::jsonb, $3, $4, COALESCE($5, now()))
          RETURNING id`,
         [type, JSON.stringify(payload), priority, dedupeKey, runAfter ?? null],
       );
       return { id: rows[0].id };
     } catch (err) {
       // 23505 = unique_violation → idx_jobs_dedupe hit; a matching pending job exists.
       if ((err as { code?: string }).code === '23505') return null;
       throw err;
     }
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "enqueueJob"`
   Expected: PASS — `3 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add db/queue.ts db/tests/queue.test.ts
   git commit -m @'
   feat(db): enqueueJob with idx_jobs_dedupe no-op on duplicate pending (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q3 — `claimNextJob()` with FOR UPDATE SKIP LOCKED + priority/run_after ordering

**Files:**
- modify `C:\Users\chiov\Projects\wardrobe\db\queue.ts`
- modify `C:\Users\chiov\Projects\wardrobe\db\tests\queue.test.ts`

`claimNextJob` selects one `queued` job whose `run_after <= now()`, ordered `priority DESC, created_at ASC`, with `FOR UPDATE SKIP LOCKED LIMIT 1`, then flips it to `running` (sets `locked_by`, `started_at`, increments nothing yet) and returns the full `Job` row. The single-statement CTE form keeps claim atomic.

1. - [ ] **Failing test first.** Append to `db\tests\queue.test.ts`:
   ```ts
   import { claimNextJob } from '../queue.js';

   describe('claimNextJob (real Postgres)', () => {
     it('claims highest priority first, then oldest created_at', async () => {
       await withRolledBackClient(async (c) => {
         await c.query("INSERT INTO jobs (type, priority, created_at) VALUES ('stock_verify', 0, now() - interval '2 min')");
         await c.query("INSERT INTO jobs (type, priority, created_at) VALUES ('discovery_run', 5, now() - interval '1 min')");
         await c.query("INSERT INTO jobs (type, priority, created_at) VALUES ('vision_catalog', 5, now() - interval '5 min')");
         const job = await claimNextJob(c, 'worker-A');
         // priority 5 ties broken by oldest created_at → the vision_catalog row
         expect(job?.type).toBe('vision_catalog');
         expect(job?.status).toBe('running');
         expect(job?.locked_by).toBe('worker-A');
         expect(job?.started_at).toBeInstanceOf(Date);
       });
     });

     it('ignores jobs whose run_after is still in the future', async () => {
       await withRolledBackClient(async (c) => {
         await c.query("INSERT INTO jobs (type, run_after) VALUES ('discovery_run', now() + interval '10 min')");
         const job = await claimNextJob(c, 'worker-A');
         expect(job).toBeNull();
       });
     });

     it('returns null when the queue is empty', async () => {
       await withRolledBackClient(async (c) => {
         const job = await claimNextJob(c, 'worker-A');
         expect(job).toBeNull();
       });
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "claimNextJob"`
   Expected: FAIL — `claimNextJob is not a function` / `does not provide an export named 'claimNextJob'`.
3. - [ ] **Minimal implementation.** Add to `db\queue.ts`:
   ```ts
   /**
    * Atomically claim the next due job. Uses FOR UPDATE SKIP LOCKED so two concurrent
    * claimers never select the same row. Flips queued → running, stamps locked_by/started_at.
    */
   export async function claimNextJob(db: Db, lockedBy: string): Promise<Job | null> {
     const { rows } = await db.query(
       `UPDATE jobs
          SET status = 'running', locked_by = $1, started_at = now()
        WHERE id = (
          SELECT id FROM jobs
           WHERE status = 'queued' AND run_after <= now()
           ORDER BY priority DESC, created_at ASC
           FOR UPDATE SKIP LOCKED
           LIMIT 1
        )
        RETURNING *`,
       [lockedBy],
     );
     return rows.length ? (rows[0] as Job) : null;
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "claimNextJob"`
   Expected: PASS — `3 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add db/queue.ts db/tests/queue.test.ts
   git commit -m @'
   feat(db): claimNextJob FOR UPDATE SKIP LOCKED, priority/run_after ordered (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q4 — `markJobDone` / `markJobFailed` with attempts/max_attempts + backoff + no-requeue-on-terminal

**Files:**
- modify `C:\Users\chiov\Projects\wardrobe\db\queue.ts`
- modify `C:\Users\chiov\Projects\wardrobe\db\tests\queue.test.ts`

`markJobDone` sets `status='done'`, `finished_at=now()`. `markJobFailed` increments `attempts`; if `attempts < max_attempts` it re-queues with backoff `run_after = now() + (2^attempts) minutes` and clears `locked_by`; once `attempts >= max_attempts` it is terminal (`status='failed'`, `finished_at` set, NO requeue). A `terminal: true` option (vision refusal path) forces `attempts = max_attempts` so the job fails immediately with no retry consumed beyond this one.

1. - [ ] **Failing test first.** Append to `db\tests\queue.test.ts`:
   ```ts
   import { markJobDone, markJobFailed } from '../queue.js';

   describe('markJobDone / markJobFailed (real Postgres)', () => {
     it('markJobDone flips running → done and stamps finished_at', async () => {
       await withRolledBackClient(async (c) => {
         const { rows } = await c.query("INSERT INTO jobs (type, status, locked_by) VALUES ('stock_verify','running','w') RETURNING id");
         await markJobDone(c, rows[0].id);
         const r = await c.query('SELECT status, finished_at FROM jobs WHERE id=$1', [rows[0].id]);
         expect(r.rows[0].status).toBe('done');
         expect(r.rows[0].finished_at).toBeInstanceOf(Date);
       });
     });

     it('markJobFailed below max re-queues with exponential backoff and clears locked_by', async () => {
       await withRolledBackClient(async (c) => {
         const { rows } = await c.query("INSERT INTO jobs (type, status, attempts, max_attempts, locked_by) VALUES ('stock_verify','running',2,5,'w') RETURNING id");
         await markJobFailed(c, rows[0].id, 'boom');
         const r = await c.query("SELECT status, attempts, last_error, locked_by, finished_at, EXTRACT(EPOCH FROM (run_after - now()))::int AS delay_s FROM jobs WHERE id=$1", [rows[0].id]);
         expect(r.rows[0].status).toBe('queued');
         expect(r.rows[0].attempts).toBe(3);
         expect(r.rows[0].last_error).toBe('boom');
         expect(r.rows[0].locked_by).toBeNull();
         expect(r.rows[0].finished_at).toBeNull();
         // 2^3 = 8 minutes ≈ 480s (allow scheduling slack)
         expect(r.rows[0].delay_s).toBeGreaterThan(470);
         expect(r.rows[0].delay_s).toBeLessThan(490);
       });
     });

     it('markJobFailed at the last attempt is terminal (failed, no requeue)', async () => {
       await withRolledBackClient(async (c) => {
         const { rows } = await c.query("INSERT INTO jobs (type, status, attempts, max_attempts, locked_by) VALUES ('stock_verify','running',4,5,'w') RETURNING id");
         await markJobFailed(c, rows[0].id, 'final');
         const r = await c.query('SELECT status, attempts, finished_at FROM jobs WHERE id=$1', [rows[0].id]);
         expect(r.rows[0].status).toBe('failed');
         expect(r.rows[0].attempts).toBe(5);
         expect(r.rows[0].finished_at).toBeInstanceOf(Date);
       });
     });

     it('markJobFailed with terminal:true fails immediately and consumes no further retries (refusal path)', async () => {
       await withRolledBackClient(async (c) => {
         const { rows } = await c.query("INSERT INTO jobs (type, status, attempts, max_attempts, locked_by) VALUES ('vision_catalog','running',0,5,'w') RETURNING id");
         await markJobFailed(c, rows[0].id, 'refused', { terminal: true });
         const r = await c.query('SELECT status, attempts FROM jobs WHERE id=$1', [rows[0].id]);
         expect(r.rows[0].status).toBe('failed');
         expect(r.rows[0].attempts).toBe(5); // forced to max_attempts, never requeued
       });
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "markJobDone / markJobFailed"`
   Expected: FAIL — `markJobDone is not a function`.
3. - [ ] **Minimal implementation.** Add to `db\queue.ts`:
   ```ts
   export async function markJobDone(db: Db, id: string): Promise<void> {
     await db.query("UPDATE jobs SET status='done', finished_at=now() WHERE id=$1", [id]);
   }

   /**
    * Fail a running job. Increments attempts; requeues with 2^attempts-minute backoff
    * while attempts < max_attempts; otherwise terminal failed (no requeue).
    * terminal:true forces attempts=max_attempts (vision refusal — fail without further retries).
    */
   export async function markJobFailed(
     db: Db,
     id: string,
     lastError: string,
     opts: { terminal?: boolean } = {},
   ): Promise<void> {
     await db.query(
       `UPDATE jobs
          SET attempts = CASE WHEN $3 THEN max_attempts ELSE attempts + 1 END,
              last_error = $2,
              status = CASE
                WHEN $3 OR attempts + 1 >= max_attempts THEN 'failed'
                ELSE 'queued' END,
              run_after = CASE
                WHEN $3 OR attempts + 1 >= max_attempts THEN run_after
                ELSE now() + ((2 ^ (attempts + 1)) || ' minutes')::interval END,
              locked_by = CASE
                WHEN $3 OR attempts + 1 >= max_attempts THEN locked_by
                ELSE NULL END,
              finished_at = CASE
                WHEN $3 OR attempts + 1 >= max_attempts THEN now()
                ELSE NULL END
        WHERE id = $1`,
       [id, lastError, opts.terminal ?? false],
     );
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "markJobDone / markJobFailed"`
   Expected: PASS — `4 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add db/queue.ts db/tests/queue.test.ts
   git commit -m @'
   feat(db): markJobDone/markJobFailed with backoff + no-requeue-on-terminal (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q5 — `reapStaleJobs()` re-queues lease-expired 'running' jobs exactly once

**Files:**
- modify `C:\Users\chiov\Projects\wardrobe\db\queue.ts`
- modify `C:\Users\chiov\Projects\wardrobe\db\tests\queue.test.ts`

`reapStaleJobs(db, staleMinutes=15)` finds rows stuck in `running` whose `started_at` is older than the threshold and re-queues them (`status='queued'`, clears `locked_by`, `run_after=now()`), returning the count requeued. The single UPDATE..RETURNING makes it atomic so it requeues each stale row **exactly once** even under concurrent ticks (a second concurrent reap sees them already `queued`).

1. - [ ] **Failing test first.** Append to `db\tests\queue.test.ts`:
   ```ts
   import { reapStaleJobs } from '../queue.js';

   describe('reapStaleJobs (real Postgres)', () => {
     it('requeues a running job whose started_at is older than the threshold', async () => {
       await withRolledBackClient(async (c) => {
         const { rows } = await c.query("INSERT INTO jobs (type, status, locked_by, started_at) VALUES ('vision_catalog','running','dead-worker', now() - interval '20 min') RETURNING id");
         const n = await reapStaleJobs(c, 15);
         expect(n).toBe(1);
         const r = await c.query('SELECT status, locked_by FROM jobs WHERE id=$1', [rows[0].id]);
         expect(r.rows[0].status).toBe('queued');
         expect(r.rows[0].locked_by).toBeNull();
       });
     });

     it('leaves a fresh running job alone', async () => {
       await withRolledBackClient(async (c) => {
         await c.query("INSERT INTO jobs (type, status, locked_by, started_at) VALUES ('vision_catalog','running','live', now() - interval '2 min')");
         const n = await reapStaleJobs(c, 15);
         expect(n).toBe(0);
       });
     });

     it('a second reap finds nothing to requeue (exactly once)', async () => {
       await withRolledBackClient(async (c) => {
         await c.query("INSERT INTO jobs (type, status, locked_by, started_at) VALUES ('vision_catalog','running','dead', now() - interval '30 min')");
         expect(await reapStaleJobs(c, 15)).toBe(1);
         expect(await reapStaleJobs(c, 15)).toBe(0);
       });
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "reapStaleJobs"`
   Expected: FAIL — `reapStaleJobs is not a function`.
3. - [ ] **Minimal implementation.** Add to `db\queue.ts`:
   ```ts
   /**
    * Requeue jobs stuck in 'running' past staleMinutes (lease expired). Exactly-once:
    * the atomic UPDATE flips each matching row to 'queued', so a concurrent reaper
    * sees nothing left to requeue. Returns the number requeued.
    */
   export async function reapStaleJobs(db: Db, staleMinutes = STALE_RUNNING_MINUTES): Promise<number> {
     const { rowCount } = await db.query(
       `UPDATE jobs
          SET status='queued', locked_by=NULL, run_after=now()
        WHERE status='running'
          AND started_at < now() - ($1 || ' minutes')::interval`,
       [staleMinutes],
     );
     return rowCount ?? 0;
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "reapStaleJobs"`
   Expected: PASS — `3 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add db/queue.ts db/tests/queue.test.ts
   git commit -m @'
   feat(db): reapStaleJobs requeues lease-expired running jobs exactly once (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q6 — `heartbeat()` worker-last-seen DB write

**Files:**
- modify `C:\Users\chiov\Projects\wardrobe\db\queue.ts`
- modify `C:\Users\chiov\Projects\wardrobe\db\tests\queue.test.ts`

`heartbeat(db, lockedBy)` records "worker last seen" so the UI ops panel can show it. The canonical `jobs`-only schema has no separate heartbeat table, so the heartbeat is an idempotent upsert into a tiny `worker_heartbeat` singleton row created by this task's inline DDL guard (one row, id=TRUE). This keeps the DB heartbeat the UI reads (spec §worker "a DB heartbeat so the UI can show 'worker last seen'").

> **Rationale:** The canonical schema has no heartbeat table, so Phase-0 adds `0003_worker_heartbeat.sql` as an operational (non-domain) singleton, mirroring how `0002` split out the jobs queue; Task 10's `getWorkerLastSeen` reads it in Phase 1. (Part 3 Task S1's `46` statement count counts only `0001`, and Task S5's table-set membership test asserts a fixed list — both are unaffected by `0003`; do NOT "fix" that count.)

1. - [ ] **Failing test first.** Append to `db\tests\queue.test.ts`:
   ```ts
   import { heartbeat } from '../queue.js';

   describe('heartbeat (real Postgres)', () => {
     it('records a worker-last-seen row and updates it on the next beat', async () => {
       await withRolledBackClient(async (c) => {
         await heartbeat(c, 'worker-A');
         const first = await c.query('SELECT locked_by, last_seen_at FROM worker_heartbeat WHERE id=TRUE');
         expect(first.rows[0].locked_by).toBe('worker-A');
         expect(first.rows[0].last_seen_at).toBeInstanceOf(Date);
         await heartbeat(c, 'worker-B');
         const second = await c.query('SELECT count(*)::int AS n, max(locked_by) AS who FROM worker_heartbeat');
         expect(second.rows[0].n).toBe(1);        // still a singleton
         expect(second.rows[0].who).toBe('worker-B');
       });
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "heartbeat"`
   Expected: FAIL — `heartbeat is not a function` (and, once added, would fail on missing `worker_heartbeat` table until the migration below exists).
3. - [ ] **Migration for the singleton table.** Create `C:\Users\chiov\Projects\wardrobe\db\migrations\0003_worker_heartbeat.sql`:
   ```sql
   CREATE TABLE worker_heartbeat (
     id           BOOLEAN PRIMARY KEY DEFAULT TRUE,
     locked_by    TEXT NOT NULL,
     last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     CONSTRAINT worker_heartbeat_singleton CHECK (id = TRUE)
   );
   ```
   (The container helper from P0-4 applies all `db/migrations/*.sql` in lexical order, so `0003` is picked up automatically.)
4. - [ ] **Minimal implementation.** Add to `db\queue.ts`:
   ```ts
   /** Upserts the singleton worker-last-seen row the UI ops panel reads. */
   export async function heartbeat(db: Db, lockedBy: string): Promise<void> {
     await db.query(
       `INSERT INTO worker_heartbeat (id, locked_by, last_seen_at)
        VALUES (TRUE, $1, now())
        ON CONFLICT (id) DO UPDATE SET locked_by = EXCLUDED.locked_by, last_seen_at = EXCLUDED.last_seen_at`,
       [lockedBy],
     );
   }
   ```
5. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "heartbeat"`
   Expected: PASS — `1 passed`.
6. - [ ] **Commit.**
   ```powershell
   git add db/migrations/0003_worker_heartbeat.sql db/queue.ts db/tests/queue.test.ts
   git commit -m @'
   feat(db): worker_heartbeat singleton + heartbeat() upsert (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q7 — Worker bounded-sweep constants + `appendRunLog()` heartbeat file

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\worker\src\constants.ts`
- create `C:\Users\chiov\Projects\wardrobe\worker\src\log.ts`
- create `C:\Users\chiov\Projects\wardrobe\worker\tests\log.test.ts`

`appendRunLog(line)` appends one timestamped line to `data/run_log.txt` under the worker working dir, creating the dir if needed. Constants are the canonical names from §conventions.

1. - [ ] **Failing test first.** Create `worker\tests\log.test.ts`:
   ```ts
   import { describe, it, expect, beforeEach, afterEach } from 'vitest';
   import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
   import { tmpdir } from 'node:os';
   import { join } from 'node:path';
   import { appendRunLog } from '../src/log';
   import { MAX_JOBS_PER_TICK, MAX_TICK_WALL_MS, STALE_RUNNING_MINUTES, ADVISORY_LOCK_KEY } from '../src/constants';

   let dir: string;
   beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'wlog-')); process.env.WORKER_DATA_DIR = dir; });
   afterEach(() => { delete process.env.WORKER_DATA_DIR; rmSync(dir, { recursive: true, force: true }); });

   describe('appendRunLog', () => {
     it('appends a timestamped line to data/run_log.txt, creating the dir', () => {
       appendRunLog('tick start');
       appendRunLog('tick done drained=3');
       const path = join(dir, 'data', 'run_log.txt');
       expect(existsSync(path)).toBe(true);
       const lines = readFileSync(path, 'utf8').trim().split('\n');
       expect(lines).toHaveLength(2);
       expect(lines[0]).toMatch(/^\d{4}-\d{2}-\d{2}T.*tick start$/);
       expect(lines[1]).toContain('drained=3');
     });
   });

   describe('bounded-sweep constants', () => {
     it('match the canonical values', () => {
       expect(MAX_JOBS_PER_TICK).toBe(25);
       expect(MAX_TICK_WALL_MS).toBe(4 * 60_000);
       expect(STALE_RUNNING_MINUTES).toBe(15);
       expect(typeof ADVISORY_LOCK_KEY).toBe('bigint');
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/worker test -- worker/tests/log.test.ts`
   Expected: FAIL — `Cannot find module '../src/log'`.
3. - [ ] **Minimal implementation.** Create `worker\src\constants.ts`:
   ```ts
   export const MAX_JOBS_PER_TICK = 25;
   export const MAX_TICK_WALL_MS = 4 * 60_000;
   export const STALE_RUNNING_MINUTES = 15;
   /** Fixed bigint key for pg_try_advisory_lock — single-worker mutual exclusion. */
   export const ADVISORY_LOCK_KEY = 7263987654321n;
   /** Production working dir; overridable in tests via WORKER_DATA_DIR. */
   export const WORKER_DATA_DIR = process.env.WORKER_DATA_DIR ?? 'C:\\Users\\chiov\\.wardrobe-worker';
   ```
   Create `worker\src\log.ts`:
   ```ts
   import { appendFileSync, mkdirSync } from 'node:fs';
   import { join } from 'node:path';

   function dataDir(): string {
     return process.env.WORKER_DATA_DIR ?? 'C:\\Users\\chiov\\.wardrobe-worker';
   }

   /** Append-only heartbeat line to data/run_log.txt (one per tick event). */
   export function appendRunLog(line: string): void {
     const dir = join(dataDir(), 'data');
     mkdirSync(dir, { recursive: true });
     appendFileSync(join(dir, 'run_log.txt'), `${new Date().toISOString()} ${line}\n`, 'utf8');
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/worker test -- worker/tests/log.test.ts`
   Expected: PASS — `2 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add worker/src/constants.ts worker/src/log.ts worker/tests/log.test.ts
   git commit -m @'
   feat(worker): bounded-sweep constants + appendRunLog heartbeat file (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q8 — `assertSecrets()` env guard (refuse with non-zero exit if `DATABASE_URL_UNPOOLED` missing)

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\worker\src\env.ts`
- create `C:\Users\chiov\Projects\wardrobe\worker\tests\env.test.ts`

Phase-0 worker is queue plumbing only (no `@anthropic-ai/sdk` yet), so `assertSecrets()` requires only `DATABASE_URL_UNPOOLED` and throws a clear error if it's absent. `index.ts` (Task Q13) turns that throw into exit≠0.

1. - [ ] **Failing test first.** Create `worker\tests\env.test.ts`:
   ```ts
   import { describe, it, expect, afterEach } from 'vitest';
   import { assertSecrets } from '../src/env';

   const saved = process.env.DATABASE_URL_UNPOOLED;
   afterEach(() => {
     if (saved === undefined) delete process.env.DATABASE_URL_UNPOOLED;
     else process.env.DATABASE_URL_UNPOOLED = saved;
   });

   describe('assertSecrets', () => {
     it('throws when DATABASE_URL_UNPOOLED is missing', () => {
       delete process.env.DATABASE_URL_UNPOOLED;
       expect(() => assertSecrets()).toThrow(/DATABASE_URL_UNPOOLED/);
     });
     it('passes when DATABASE_URL_UNPOOLED is present', () => {
       process.env.DATABASE_URL_UNPOOLED = 'postgres://x';
       expect(() => assertSecrets()).not.toThrow();
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/worker test -- worker/tests/env.test.ts`
   Expected: FAIL — `Cannot find module '../src/env'`.
3. - [ ] **Minimal implementation.** Create `worker\src\env.ts`:
   ```ts
   /** Refuse to run unless the worker's required secrets are present. */
   export function assertSecrets(): void {
     if (!process.env.DATABASE_URL_UNPOOLED) {
       throw new Error('Missing required secret: DATABASE_URL_UNPOOLED');
     }
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/worker test -- worker/tests/env.test.ts`
   Expected: PASS — `2 passed`.
5. - [ ] **Create `worker\.env.example`** (documents the secrets, no values):
   ```
   # Worker secrets (env only — NEVER committed with real values, NEVER on OneDrive)
   DATABASE_URL_UNPOOLED=
   # Phase 1 (not used by Phase-0 plumbing):
   ANTHROPIC_API_KEY=
   BLOB_READ_WRITE_TOKEN=
   ```
6. - [ ] **Commit.**
   ```powershell
   git add worker/src/env.ts worker/tests/env.test.ts worker/.env.example
   git commit -m @'
   feat(worker): assertSecrets refuses without DATABASE_URL_UNPOOLED (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q9 — Advisory session lock (`acquireSessionLock` / `releaseSessionLock`)

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\worker\src\lock.ts`
- create `C:\Users\chiov\Projects\wardrobe\worker\tests\lock.test.ts`

`acquireSessionLock(client)` wraps `pg_try_advisory_lock(ADVISORY_LOCK_KEY)` (non-blocking; returns whether acquired); `releaseSessionLock(client)` calls `pg_advisory_unlock`. The lock is session-scoped, so the test holds it on one dedicated client and proves a second client cannot acquire it.

1. - [ ] **Failing test first.** Create `worker\tests\lock.test.ts`:
   ```ts
   import { describe, it, expect } from 'vitest';
   import { getContainerPool } from '@wardrobe/db/tests/helpers/container';
   import { acquireSessionLock, releaseSessionLock } from '../src/lock';

   describe('advisory session lock (real Postgres)', () => {
     it('a second client cannot acquire while the first holds it; can after release', async () => {
       const pool = await getContainerPool();
       const a = await pool.connect();
       const b = await pool.connect();
       try {
         expect(await acquireSessionLock(a)).toBe(true);
         expect(await acquireSessionLock(b)).toBe(false); // held by a
         await releaseSessionLock(a);
         expect(await acquireSessionLock(b)).toBe(true);  // now free
         await releaseSessionLock(b);
       } finally {
         a.release();
         b.release();
       }
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/worker test -- worker/tests/lock.test.ts`
   Expected: FAIL — `Cannot find module '../src/lock'`.
3. - [ ] **Minimal implementation.** Create `worker\src\lock.ts`:
   ```ts
   import type { PoolClient } from 'pg';
   import { ADVISORY_LOCK_KEY } from './constants';

   /** Non-blocking single-worker guard. Returns true if this session got the lock. */
   export async function acquireSessionLock(client: PoolClient): Promise<boolean> {
     const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [ADVISORY_LOCK_KEY]);
     return rows[0].locked === true;
   }

   export async function releaseSessionLock(client: PoolClient): Promise<void> {
     await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/worker test -- worker/tests/lock.test.ts`
   Expected: PASS — `1 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add worker/src/lock.ts worker/tests/lock.test.ts
   git commit -m @'
   feat(worker): pg_try_advisory_lock session guard (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q10 — Handler registry (Phase-0 stubs that mark jobs done)

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\worker\src\handlers\index.ts`
- create `C:\Users\chiov\Projects\wardrobe\worker\tests\handlers.test.ts`

A `JobHandler` is `(job: Job) => Promise<void>`. Phase-0 stubs do no real work (no LLM/scraper). The registry maps each `JobType` to a stub; `getHandler(type)` returns it. The tick (Task Q11) runs the handler then calls `markJobDone`.

1. - [ ] **Failing test first.** Create `worker\tests\handlers.test.ts`:
   ```ts
   import { describe, it, expect } from 'vitest';
   import { HANDLERS, getHandler } from '../src/handlers';
   import type { Job } from '@wardrobe/db/types';

   const job = (type: Job['type']): Job => ({
     id: 'id', type, status: 'running', priority: 0, payload: {}, dedupe_key: null,
     run_after: new Date(), attempts: 0, max_attempts: 5, locked_by: 'w', last_error: null,
     created_at: new Date(), started_at: new Date(), finished_at: null,
   });

   describe('handler registry', () => {
     it('has a stub for every job_type', () => {
       expect(Object.keys(HANDLERS).sort()).toEqual(['discovery_run', 'stock_verify', 'vision_catalog']);
     });
     it('getHandler returns a no-throw stub for a known type', async () => {
       await expect(getHandler('vision_catalog')(job('vision_catalog'))).resolves.toBeUndefined();
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/worker test -- worker/tests/handlers.test.ts`
   Expected: FAIL — `Cannot find module '../src/handlers'`.
3. - [ ] **Minimal implementation.** Create `worker\src\handlers\index.ts`:
   ```ts
   import type { Job } from '@wardrobe/db/types';
   import type { JobType } from '@wardrobe/db/ztypes';

   export type JobHandler = (job: Job) => Promise<void>;

   /** Phase-0 stubs: no real work yet (vision/scrape/discovery land in Phase 1). */
   const noop: JobHandler = async () => {};

   export const HANDLERS: Record<JobType, JobHandler> = {
     vision_catalog: noop,
     stock_verify: noop,
     discovery_run: noop,
   };

   export function getHandler(type: JobType): JobHandler {
     return HANDLERS[type];
   }
   ```
   (Worker imports of the `@wardrobe/db` package always use the `@wardrobe/db/*` subpath alias from `tsconfig.base.json` — never deep `../../db/...` relative paths.)
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/worker test -- worker/tests/handlers.test.ts`
   Expected: PASS — `2 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add worker/src/handlers/index.ts worker/tests/handlers.test.ts
   git commit -m @'
   feat(worker): JobHandler registry with Phase-0 mark-done stubs (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q11 — `runTick()` bounded drain: lock → reap → drain ≤25 → heartbeat → release

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\worker\src\tick.ts`
- modify `C:\Users\chiov\Projects\wardrobe\worker\tests\tick.test.ts` (create)

`runTick(client)` acquires the advisory lock; if it can't, it logs "lock busy" and returns (no-op). Otherwise it reaps stale jobs, then drains up to `MAX_JOBS_PER_TICK` due jobs (stopping early at `MAX_TICK_WALL_MS`), dispatching each through `getHandler` then `markJobDone`, catching handler errors into `markJobFailed`; finally writes a `heartbeat` + run-log line and releases the lock. `runTick` takes the client so tests inject one against the container.

1. - [ ] **Failing test first.** Create `worker\tests\tick.test.ts`:
   ```ts
   import { describe, it, expect, beforeEach, afterEach } from 'vitest';
   import { mkdtempSync, rmSync } from 'node:fs';
   import { tmpdir } from 'node:os';
   import { join } from 'node:path';
   import { getContainerPool } from '@wardrobe/db/tests/helpers/container';
   import { enqueueJob } from '@wardrobe/db/queue';
   import { acquireSessionLock, releaseSessionLock } from '../src/lock';
   import { runTick } from '../src/tick';
   import { MAX_JOBS_PER_TICK } from '../src/constants';

   let dir: string;
   beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'wtick-')); process.env.WORKER_DATA_DIR = dir; });
   afterEach(async () => {
     delete process.env.WORKER_DATA_DIR;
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
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/worker test -- worker/tests/tick.test.ts`
   Expected: FAIL — `Cannot find module '../src/tick'`.
3. - [ ] **Minimal implementation.** Create `worker\src\tick.ts`:
   ```ts
   import type { PoolClient } from 'pg';
   import { claimNextJob, markJobDone, markJobFailed, reapStaleJobs, heartbeat } from '@wardrobe/db/queue';
   import { acquireSessionLock, releaseSessionLock } from './lock';
   import { getHandler } from './handlers';
   import { appendRunLog } from './log';
   import { MAX_JOBS_PER_TICK, MAX_TICK_WALL_MS, STALE_RUNNING_MINUTES } from './constants';

   /** One bounded one-shot sweep. Returns the number of jobs processed. */
   export async function runTick(client: PoolClient, lockedBy: string): Promise<number> {
     if (!(await acquireSessionLock(client))) {
       appendRunLog('tick skipped: advisory lock busy');
       return 0;
     }
     const deadline = Date.now() + MAX_TICK_WALL_MS;
     let processed = 0;
     try {
       await reapStaleJobs(client, STALE_RUNNING_MINUTES);
       while (processed < MAX_JOBS_PER_TICK && Date.now() < deadline) {
         const job = await claimNextJob(client, lockedBy);
         if (!job) break;
         try {
           await getHandler(job.type)(job);
           await markJobDone(client, job.id);
         } catch (err) {
           await markJobFailed(client, job.id, (err as Error).message);
         }
         processed++;
       }
       await heartbeat(client, lockedBy);
       appendRunLog(`tick done drained=${processed}`);
       return processed;
     } finally {
       await releaseSessionLock(client);
     }
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/worker test -- worker/tests/tick.test.ts`
   Expected: PASS — `3 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add worker/src/tick.ts worker/tests/tick.test.ts
   git commit -m @'
   feat(worker): runTick bounded drain (lock→reap→drain≤25→heartbeat→release) (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q11a — `db/client.ts`: unpooled worker `getWorkerPool()` singleton (TDD)

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\db\client.ts`
- create `C:\Users\chiov\Projects\wardrobe\db\tests\client.test.ts`

`getWorkerPool()` is the worker's single long-lived `pg.Pool` against the DIRECT/unpooled Neon endpoint (`DATABASE_URL_UNPOOLED`), with a 10s connect timeout to ride out a Neon scale-to-zero cold start. It is a process singleton: calling twice returns the same instance. It throws if `DATABASE_URL_UNPOOLED` is unset. This is the pool Tasks Q12/Q13 connect through.

1. - [ ] **Failing test first.** Create `db\tests\client.test.ts`:
   ```ts
   import { describe, it, expect, afterEach } from 'vitest';
   import { Pool } from 'pg';
   import { getWorkerPool } from '../client.js';

   const saved = process.env.DATABASE_URL_UNPOOLED;
   afterEach(() => {
     if (saved === undefined) delete process.env.DATABASE_URL_UNPOOLED;
     else process.env.DATABASE_URL_UNPOOLED = saved;
   });

   describe('getWorkerPool', () => {
     it('throws when DATABASE_URL_UNPOOLED is unset', () => {
       delete process.env.DATABASE_URL_UNPOOLED;
       expect(() => getWorkerPool()).toThrow(/DATABASE_URL_UNPOOLED/);
     });

     it('returns a singleton pg.Pool built from DATABASE_URL_UNPOOLED', () => {
       process.env.DATABASE_URL_UNPOOLED = 'postgres://u:p@localhost:5432/wardrobe';
       const a = getWorkerPool();
       const b = getWorkerPool();
       expect(a).toBeInstanceOf(Pool);
       expect(b).toBe(a); // same instance on the second call
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/db test -- db/tests/client.test.ts`
   Expected: FAIL — `Cannot find module '../client.js'`.
3. - [ ] **Minimal implementation.** Create `db\client.ts`:
   ```ts
   import { Pool } from 'pg';

   let pool: Pool | undefined;

   /**
    * Unpooled DIRECT Neon endpoint (DATABASE_URL_UNPOOLED) for the worker.
    * One long-lived process singleton; 10s connect timeout to survive a Neon
    * scale-to-zero cold start. Throws if the secret is missing.
    */
   export function getWorkerPool(): Pool {
     if (!pool) {
       const connectionString = process.env.DATABASE_URL_UNPOOLED;
       if (!connectionString) {
         throw new Error('DATABASE_URL_UNPOOLED is not set (unpooled endpoint required for the worker)');
       }
       pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000 });
     }
     return pool;
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/db test -- db/tests/client.test.ts`
   Expected: PASS — `2 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add db/client.ts db/tests/client.test.ts
   git commit -m @'
   feat(db): getWorkerPool unpooled singleton (DATABASE_URL_UNPOOLED, 10s connect) (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q11b — `db/cold-start.ts`: `withColdStartRetry()` one-retry on connect-shaped errors (TDD)

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\db\cold-start.ts`
- create `C:\Users\chiov\Projects\wardrobe\db\tests\cold-start.test.ts`

`withColdStartRetry(fn)` calls `fn`; if it rejects with a **connect-shaped** error (message matching `/connection terminated|connect ETIMEDOUT|connection timeout|terminated unexpectedly/i`) it retries EXACTLY once and returns the second result. A second connect-shaped failure propagates. A NON-connect error is NOT retried — it propagates immediately. This gives Neon scale-to-zero exactly one extra chance without masking real errors.

1. - [ ] **Failing test first.** Create `db\tests\cold-start.test.ts`:
   ```ts
   import { describe, it, expect, vi } from 'vitest';
   import { withColdStartRetry } from '../cold-start.js';

   describe('withColdStartRetry', () => {
     it('retries exactly once on a connect-shaped error then returns the second result', async () => {
       const fn = vi.fn()
         .mockRejectedValueOnce(new Error('Connection terminated due to connection timeout'))
         .mockResolvedValueOnce('ok');
       await expect(withColdStartRetry(fn)).resolves.toBe('ok');
       expect(fn).toHaveBeenCalledTimes(2);
     });

     it('propagates a second consecutive connect-shaped failure (no infinite retry)', async () => {
       const fn = vi.fn()
         .mockRejectedValueOnce(new Error('connect ETIMEDOUT'))
         .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));
       await expect(withColdStartRetry(fn)).rejects.toThrow(/terminated unexpectedly/);
       expect(fn).toHaveBeenCalledTimes(2);
     });

     it('does NOT retry a non-connect error (propagates immediately)', async () => {
       const fn = vi.fn().mockRejectedValueOnce(new Error('relation "jobs" does not exist'));
       await expect(withColdStartRetry(fn)).rejects.toThrow(/relation "jobs" does not exist/);
       expect(fn).toHaveBeenCalledTimes(1); // tried once, not retried
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/db test -- db/tests/cold-start.test.ts`
   Expected: FAIL — `Cannot find module '../cold-start.js'`.
3. - [ ] **Minimal implementation.** Create `db\cold-start.ts`:
   ```ts
   /** A Neon scale-to-zero cold start surfaces as one of these connect-shaped messages. */
   const COLD_START_RE = /connection terminated|connect ETIMEDOUT|connection timeout|terminated unexpectedly/i;

   function isColdStart(err: unknown): boolean {
     return err instanceof Error && COLD_START_RE.test(err.message);
   }

   /**
    * Run `fn`; on a connect-shaped failure retry EXACTLY once. A second connect-shaped
    * failure propagates; a non-connect error is never retried (propagates immediately).
    */
   export async function withColdStartRetry<T>(fn: () => Promise<T>): Promise<T> {
     try {
       return await fn();
     } catch (err) {
       if (!isColdStart(err)) throw err; // real error — do not retry
       return await fn();                // exactly one retry; a second failure propagates
     }
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/db test -- db/tests/cold-start.test.ts`
   Expected: PASS — `3 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add db/cold-start.ts db/tests/cold-start.test.ts
   git commit -m @'
   feat(db): withColdStartRetry one-retry on connect-shaped errors (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q12 — Neon cold-start one-retry on the worker connect path

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\worker\src\connect.ts`
- create `C:\Users\chiov\Projects\wardrobe\worker\tests\connect.test.ts`

`connectWorker()` wraps `getWorkerPool().connect()` in `withColdStartRetry` (from P0-5) so a single Neon scale-to-zero connect failure is retried exactly once; a second consecutive failure propagates. The test stubs the connect fn to fail once then succeed, and (separately) to fail twice.

1. - [ ] **Failing test first.** Create `worker\tests\connect.test.ts`:
   ```ts
   import { describe, it, expect, vi } from 'vitest';
   import { connectWithRetry } from '../src/connect';

   describe('connectWithRetry (cold-start one-retry)', () => {
     it('retries exactly once then succeeds', async () => {
       const fn = vi.fn()
         .mockRejectedValueOnce(new Error('Connection terminated due to connection timeout'))
         .mockResolvedValueOnce({ ok: true });
       const res = await connectWithRetry(fn);
       expect(res).toEqual({ ok: true });
       expect(fn).toHaveBeenCalledTimes(2);
     });

     it('propagates a second consecutive failure (no infinite retry)', async () => {
       const fn = vi.fn()
         .mockRejectedValueOnce(new Error('connect ETIMEDOUT 10.0.0.1:5432'))
         .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));
       await expect(connectWithRetry(fn)).rejects.toThrow('Connection terminated unexpectedly');
       expect(fn).toHaveBeenCalledTimes(2);
     });

     it('does NOT retry a non-connect error (propagates immediately)', async () => {
       const fn = vi.fn().mockRejectedValueOnce(new Error('syntax error at or near "SELCT"'));
       await expect(connectWithRetry(fn)).rejects.toThrow(/syntax error/);
       expect(fn).toHaveBeenCalledTimes(1);
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/worker test -- worker/tests/connect.test.ts`
   Expected: FAIL — `Cannot find module '../src/connect'`.
3. - [ ] **Minimal implementation.** Create `worker\src\connect.ts`:
   ```ts
   import { withColdStartRetry } from '@wardrobe/db/cold-start';

   /** Run a connect/first-query through the shared cold-start one-retry. */
   export async function connectWithRetry<T>(fn: () => Promise<T>): Promise<T> {
     return withColdStartRetry(fn);
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/worker test -- worker/tests/connect.test.ts`
   Expected: PASS — `3 passed`.
5. - [ ] **Commit.**
   ```powershell
   git add worker/src/connect.ts worker/tests/connect.test.ts
   git commit -m @'
   feat(worker): connectWithRetry wires Neon cold-start one-retry (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q13 — Worker entry `index.ts`: assertSecrets → connect → runTick → exit(0), one tick then exit

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\worker\src\index.ts`
- modify `C:\Users\chiov\Projects\wardrobe\worker\tests\index.test.ts` (create)

`main()` calls `assertSecrets()`, opens one client via `connectWithRetry`, runs `runTick` once, closes, and resolves. The module's bottom runs `main()` and maps success→`exit(0)`, any throw→log + `exit(1)`. The test imports `main` directly (not the auto-run) and asserts behavior with secrets present/absent. The auto-run is guarded so importing the module in tests does not exit the process.

1. - [ ] **Failing test first.** Create `worker\tests\index.test.ts`:
   ```ts
   import { describe, it, expect, vi, afterEach } from 'vitest';

   const savedUrl = process.env.DATABASE_URL_UNPOOLED;
   afterEach(() => {
     vi.restoreAllMocks();
     if (savedUrl === undefined) delete process.env.DATABASE_URL_UNPOOLED;
     else process.env.DATABASE_URL_UNPOOLED = savedUrl;
   });

   describe('worker main()', () => {
     it('throws (→ caller exits non-zero) when secrets are missing', async () => {
       delete process.env.DATABASE_URL_UNPOOLED;
       const { main } = await import('../src/index');
       await expect(main()).rejects.toThrow(/DATABASE_URL_UNPOOLED/);
     });
   });
   ```
2. - [ ] **Run-to-fail.** `pnpm --filter @wardrobe/worker test -- worker/tests/index.test.ts`
   Expected: FAIL — `Cannot find module '../src/index'`.
3. - [ ] **Minimal implementation.** Create `worker\src\index.ts`:
   ```ts
   import { getWorkerPool } from '@wardrobe/db/client';
   import { assertSecrets } from './env';
   import { connectWithRetry } from './connect';
   import { runTick } from './tick';
   import { appendRunLog } from './log';
   import { hostname } from 'node:os';

   /** One-shot tick: assert secrets → connect → runTick → done. Caller maps to exit code. */
   export async function main(): Promise<void> {
     assertSecrets();
     const pool = getWorkerPool();
     const client = await connectWithRetry(() => pool.connect());
     try {
       await runTick(client, `${hostname()}:${process.pid}`);
     } finally {
       client.release();
       await pool.end();
     }
   }

   // Auto-run only when executed directly (tsx worker/src/index.ts), not when imported in tests.
   if (process.env.VITEST !== 'true') {
     main()
       .then(() => process.exit(0))
       .catch((err) => {
         appendRunLog(`tick FAILED: ${(err as Error).message}`);
         process.exit(1);
       });
   }
   ```
4. - [ ] **Run-to-pass.** `pnpm --filter @wardrobe/worker test -- worker/tests/index.test.ts`
   Expected: PASS — `1 passed`. (Vitest sets `process.env.VITEST='true'`, so the auto-run is suppressed during the test.)
5. - [ ] **Commit.**
   ```powershell
   git add worker/src/index.ts worker/tests/index.test.ts
   git commit -m @'
   feat(worker): one-shot index entry (assertSecrets→connect→runTick→exit) (TDD)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q14 — REAL-Postgres concurrency group: SKIP LOCKED claim race (two claimers never collide)

**Files:**
- create `C:\Users\chiov\Projects\wardrobe\db\tests\queue-concurrency.test.ts`

This is the required acceptance group (spec §queue concurrency primitives). It is a **regression/acceptance guard** over the `claimNextJob` primitive already built in Q3 — not red-green TDD (the implementation predates these tests). These tests run against the live container and intentionally do NOT use the rolled-back-transaction helper for the cross-session tests, because `FOR UPDATE SKIP LOCKED` and advisory locks must observe TWO separate sessions. Each test cleans the `jobs` table itself.

1. - [ ] **Write the acceptance test.** Create `db\tests\queue-concurrency.test.ts`:
   ```ts
   import { describe, it, expect, afterEach } from 'vitest';
   import { getContainerPool } from './helpers/container.js';
   import { enqueueJob, claimNextJob } from '../queue.js';

   afterEach(async () => { await (await getContainerPool()).query('DELETE FROM jobs'); });

   describe('SKIP LOCKED claim race (required group #1)', () => {
     it('two concurrent claimers never receive the same job id', async () => {
       const pool = await getContainerPool();
       // 10 due jobs, two claimers each grabbing in a loop concurrently.
       for (let i = 0; i < 10; i++) await enqueueJob(pool, 'stock_verify', { i }, { dedupeKey: `j${i}` });

       const claimAll = async (who: string) => {
         const c = await pool.connect();
         const ids: string[] = [];
         try {
           // each claim in its own transaction so the row lock releases on commit
           for (;;) {
             await c.query('BEGIN');
             const job = await claimNextJob(c, who);
             await c.query('COMMIT');
             if (!job) break;
             ids.push(job.id);
           }
         } finally { c.release(); }
         return ids;
       };

       const [a, b] = await Promise.all([claimAll('A'), claimAll('B')]);
       const all = [...a, ...b];
       expect(all).toHaveLength(10);                 // every job claimed once
       expect(new Set(all).size).toBe(10);           // NO id claimed by both
     });
   });
   ```
2. - [ ] **Verify green (regression guard for Q3).** `pnpm --filter @wardrobe/db test -- db/tests/queue-concurrency.test.ts -t "SKIP LOCKED"`
   Expected: PASS — `1 passed`. (This guards the `FOR UPDATE SKIP LOCKED` behavior built in Q3; do NOT mutate `db/queue.ts` to "prove" a failure — that risks an uncommitted source edit and a non-deterministic hang.)
3. - [ ] **Commit.**
   ```powershell
   git add db/tests/queue-concurrency.test.ts
   git commit -m @'
   test(db): SKIP LOCKED claim race — two claimers never collide (real PG)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q15 — Concurrency group: advisory-lock mutual exclusion + reaper-exactly-once + dedupe no-op + cold-start retry

**Files:**
- modify `C:\Users\chiov\Projects\wardrobe\db\tests\queue-concurrency.test.ts`

Adds the remaining four required scenarios (#2–#5) to the same file so the whole group lives together as the Phase-0 acceptance gate. Like Q14, these are **regression/acceptance guards** over primitives already built (the advisory lock from Q9, the reaper from Q5, the dedupe index from Q2, the cold-start retry from Q11b) — not red-green TDD.

1. - [ ] **Write the acceptance tests.** Append to `db\tests\queue-concurrency.test.ts`:
   ```ts
   import { reapStaleJobs } from '../queue.js';
   import { withColdStartRetry } from '../cold-start.js';

   describe('advisory-lock mutual exclusion (required group #2)', () => {
     it('a second session cannot pg_try_advisory_lock the same key while held', async () => {
       const pool = await getContainerPool();
       const KEY = 7263987654321n;
       const a = await pool.connect();
       const b = await pool.connect();
       try {
         const r1 = await a.query('SELECT pg_try_advisory_lock($1) AS l', [KEY]);
         expect(r1.rows[0].l).toBe(true);
         const r2 = await b.query('SELECT pg_try_advisory_lock($1) AS l', [KEY]);
         expect(r2.rows[0].l).toBe(false);          // overlap blocked
         await a.query('SELECT pg_advisory_unlock($1)', [KEY]);
         const r3 = await b.query('SELECT pg_try_advisory_lock($1) AS l', [KEY]);
         expect(r3.rows[0].l).toBe(true);
         await b.query('SELECT pg_advisory_unlock($1)', [KEY]);
       } finally { a.release(); b.release(); }
     });
   });

   describe('reaper exactly-once (required group #3)', () => {
     it('two concurrent reaps requeue a stale running job exactly once total', async () => {
       const pool = await getContainerPool();
       await pool.query("INSERT INTO jobs (type, status, locked_by, started_at) VALUES ('vision_catalog','running','dead', now() - interval '30 min')");
       const [n1, n2] = await Promise.all([reapStaleJobs(pool, 15), reapStaleJobs(pool, 15)]);
       expect(n1 + n2).toBe(1);                      // requeued once across both reapers
       const q = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE status='queued'");
       expect(q.rows[0].n).toBe(1);
     });
   });

   describe('dedupe no-op (required group #4)', () => {
     it('duplicate (type, dedupe_key) enqueue is a no-op while one is queued/running', async () => {
       const pool = await getContainerPool();
       const a = await enqueueJob(pool, 'discovery_run', {}, { dedupeKey: 'find-more' });
       const b = await enqueueJob(pool, 'discovery_run', {}, { dedupeKey: 'find-more' });
       expect(a).not.toBeNull();
       expect(b).toBeNull();
       // flip the first to running — still blocked (index covers queued AND running)
       await pool.query("UPDATE jobs SET status='running' WHERE id=$1", [a!.id]);
       const c = await enqueueJob(pool, 'discovery_run', {}, { dedupeKey: 'find-more' });
       expect(c).toBeNull();
       const cnt = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE dedupe_key='find-more'");
       expect(cnt.rows[0].n).toBe(1);
     });
   });

   describe('Neon cold-start one-retry (required group #5)', () => {
     it('a first-query cold-start failure retries once then succeeds against real PG', async () => {
       const pool = await getContainerPool();
       let calls = 0;
       const res = await withColdStartRetry(async () => {
         calls++;
         if (calls === 1) throw new Error('Connection terminated due to connection timeout');
         return (await pool.query('SELECT 1 AS ok')).rows[0].ok;
       });
       expect(res).toBe(1);
       expect(calls).toBe(2);
     });
   });
   ```
2. - [ ] **Verify green (regression guard for Q2/Q5/Q9/Q11b).** `pnpm --filter @wardrobe/db test -- db/tests/queue-concurrency.test.ts`
   Expected: PASS — all five required scenarios green (`5 passed` across the describes). (Diagnostic: if the dedupe-no-op (#4) "flip to running, still blocked" assertion ever fails, `idx_jobs_dedupe` is missing or wrongly scoped to `queued` only — the partial index must cover `status IN ('queued','running')`; fix the migration, not the test.)
3. - [ ] **Run the whole DB suite offline + the worker suite** to confirm nothing regressed:
   ```powershell
   pnpm --filter @wardrobe/db test
   pnpm --filter @wardrobe/worker test
   ```
   Expected: both report all-green; no live-network errors (the global fetch interceptor stays silent because no test fetches).
4. - [ ] **Commit.**
   ```powershell
   git add db/tests/queue-concurrency.test.ts
   git commit -m @'
   test(db): queue concurrency acceptance group — advisory lock, reaper-once, dedupe, cold-start (real PG)

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

#### Task Q16 — Barrel exports + full-workspace green gate

**Files:**
- modify `C:\Users\chiov\Projects\wardrobe\db\queue.ts` (no change if already complete — verify exports)
- run-only verification (no new source)

Final wiring check: confirm `db/queue.ts` exports the canonical four-plus primitives (`enqueueJob`, `claimNextJob`, `reapStaleJobs`, `heartbeat`, `markJobDone`, `markJobFailed`) and the worker tick path is importable, then run the whole workspace.

1. - [ ] **Failing test first.** Append a barrel-surface assertion to `db\tests\queue.test.ts`:
   ```ts
   import * as queue from '../queue.js';
   describe('queue barrel surface', () => {
     it('exports every canonical primitive', () => {
       for (const name of ['enqueueJob','claimNextJob','reapStaleJobs','heartbeat','markJobDone','markJobFailed']) {
         expect(typeof (queue as Record<string, unknown>)[name]).toBe('function');
       }
     });
   });
   ```
2. - [ ] **Run-to-fail-or-pass.** `pnpm --filter @wardrobe/db test -- db/tests/queue.test.ts -t "barrel surface"`
   Expected: PASS if all six exist (they do after Q2–Q6). If any is missing, it fails naming the absent export — fix the export in `db/queue.ts`.
3. - [ ] **Full-workspace gate (Docker running).**
   ```powershell
   pnpm -r test
   ```
   Expected: all packages green — `@wardrobe/core`, `@wardrobe/db` (incl. `queue.test.ts`, `queue-concurrency.test.ts`, `schema.test.ts`, `migrate.test.ts`), `@wardrobe/worker` (incl. `tick.test.ts`, `log.test.ts`, `env.test.ts`, `lock.test.ts`, `handlers.test.ts`, `connect.test.ts`, `index.test.ts`).
4. - [ ] **Typecheck.**
   ```powershell
   pnpm typecheck
   ```
   Expected: `tsc` exits 0 across the workspace (no `any` leaks from the queue primitives; `Job` row type matches column usage).
5. - [ ] **Commit.**
   ```powershell
   git add db/tests/queue.test.ts
   git commit -m @'
   test(db): assert queue barrel exports all canonical primitives; workspace green

   Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
   '@
   ```

---

> Acceptance for this group (matches spec §queue concurrency primitives, the Phase-0 gate): `pnpm --filter @wardrobe/db test -- db/tests/queue-concurrency.test.ts` passes all five required scenarios against real containerized Postgres; `runTick` drains ≤25 and no-ops under a held advisory lock; the worker entry exits non-zero without `DATABASE_URL_UNPOOLED`; each tick appends one `run_log.txt` line + a `worker_heartbeat` row. Docker Desktop must be running for every DB/worker-DB test task.

---

### Part 5 — wintask: VBS no-popup wrapper + ClaudeWardrobeWorker 5-min Scheduled Task (verify by side effect)

> **Group P0-9 — Windows hidden Scheduled Task.** Implements the user's *authoritative no-popup rule*: a user-session scheduled task that points at a console executable (`node.exe`/`wscript`-less) opens a **visible (empty) Windows Terminal window** (`CASCADIA_HOSTING_WINDOW_CLASS`) — root cause of the 2026-06-12 "empty terminals" complaint. The proven fix (used by `~\.claude-heartbeat\run-watcher.vbs`, `~\.file-organizer\run-hidden-ps.vbs`, `~\Projects\chase-growth-advisor\tools\run-hidden.vbs`) is to route the action through `wscript.exe <wrapper>.vbs` whose body is `WshShell.Run cmd, 0, True` (`0` = hidden window). `-WindowStyle Hidden` does NOT fix it (the window flashes anyway). **NEVER point the task at a bare console exe/script.**
>
> GUI popups cannot be unit-tested, so this group's acceptance is **verify-by-side-effect**: run the task, confirm a fresh `run_log.txt` heartbeat line appeared AND zero terminal windows flashed. A sandbox-registered task can report `LastResult=0` without its body running — never trust task status alone.
>
> **Prerequisite:** Group P0-8 (worker skeleton) must be done — `worker/src/index.ts` (one-shot `main()` → `appendRunLog` → exit 0) and `worker/src/log.ts` (`appendRunLog(line)` → `data/run_log.txt`) exist and `pnpm --filter @wardrobe/worker tick` runs one tick. This group only adds the OS scheduling shell around that entry. The task is registered **interactively from a real PowerShell session on the user's machine** (not the sandbox) so the popup observation is meaningful.

---

#### Task W1 — VBS no-popup wrapper `run-hidden.vbs`

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\worker\ops\run-hidden.vbs`
- (verify against, do not edit) `C:\Users\chiov\Projects\wardrobe\worker\src\index.ts`, `C:\Users\chiov\Projects\wardrobe\worker\src\log.ts`

- [ ] **Write the wrapper.** Create `C:\Users\chiov\Projects\wardrobe\worker\ops\run-hidden.vbs` verbatim. It mirrors the proven generic wrapper (`chase-growth-advisor\tools\run-hidden.vbs`): builds a fully-quoted command that runs the worker tick via the pinned Node + `tsx`, launches it **hidden (`0`) and waiting (`True`)** so the task's `LastResult` reflects the worker exit code, and propagates that code via `WScript.Quit`. It `cd`s into the repo first (single quoted command string passed to `cmd /c`) so `tsx` resolves the worker entry and `worker/.env`:

```vbs
' Wardrobe worker — Task Scheduler entrypoint. Runs ONE worker tick with NO visible window.
' Task Scheduler launching node/tsx (a console app) directly opens a visible (empty) Windows
' Terminal window — the documented 2026-06-12 "empty terminals" failure mode. Routing through
' wscript + Run(...,0,...) hides it from the start; -WindowStyle Hidden does NOT (it still flashes).
' Same proven pattern as ~\.claude-heartbeat\run-watcher.vbs and ~\.file-organizer\run-hidden-ps.vbs.
' 0 = hidden window; True = wait, so the task's run state and exit code (LastResult) stay meaningful.
Option Explicit
Dim sh, repo, tsx, entry, cmd
Set sh = CreateObject("WScript.Shell")
repo  = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\Projects\wardrobe"
' Run one one-shot tick via the workspace's tsx (no build step). cmd /c so we can cd first.
cmd = "cmd /c cd /d """ & repo & """ && " & _
      """C:\Program Files\nodejs\node.exe"" "".\node_modules\tsx\dist\cli.mjs"" "".\worker\src\index.ts"""
WScript.Quit sh.Run(cmd, 0, True)
```

- [ ] **Run to fail — confirm the wrapper actually ticks the worker (side-effect check, NOT popup).** From a real PowerShell session on the user's machine (worker secrets present in `worker/.env` per P0-11, or `DATABASE_URL_UNPOOLED` exported), capture the run_log line count before and after invoking the wrapper directly:
```powershell
$log = "$HOME\.wardrobe-worker\data\run_log.txt"   # appendRunLog target (see worker/src/log.ts)
$before = if (Test-Path $log) { (Get-Content $log | Measure-Object -Line).Lines } else { 0 }
wscript.exe "$HOME\Projects\wardrobe\worker\ops\run-hidden.vbs"   # blocks (Run wait=True)
$after = (Get-Content $log | Measure-Object -Line).Lines
"before=$before after=$after"
```
Expected on a CORRECT wrapper: `after` is `before + 1` (one fresh heartbeat line) and `$LASTEXITCODE`/the `wscript` exit is `0`. If the wrapper path or `tsx` path is wrong it ticks zero lines — that is the failing state this step guards against. (If `worker/src/log.ts` writes the run_log relative to the worker package rather than `%USERPROFILE%\.wardrobe-worker\data`, set `$log` to that path — match P0-8's `appendRunLog` target exactly; do not change the wrapper.)
- [ ] **Confirm ZERO popup windows for the bare wrapper invocation.** Watch the window classes around a second wrapper run; expect an EMPTY result (no `CASCADIA_HOSTING_WINDOW_CLASS`, no `OpenConsole`):
```powershell
$mon = Start-Job {
  Add-Type 'using System;using System.Runtime.InteropServices;using System.Text;
    public class W{ [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb,IntPtr l);
    public delegate bool EnumWindowsProc(IntPtr h,IntPtr l);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h,StringBuilder s,int n);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); }'
  $hits=@(); $end=(Get-Date).AddSeconds(15)
  while((Get-Date) -lt $end){
    [W]::EnumWindows({ param($h,$l) $sb=New-Object Text.StringBuilder 256; [W]::GetClassName($h,$sb,256)|Out-Null
      if([W]::IsWindowVisible($h) -and $sb.ToString() -match 'CASCADIA_HOSTING_WINDOW_CLASS|OpenConsole'){$script:hits+=$sb.ToString()}; $true },[IntPtr]::Zero)|Out-Null
    Start-Sleep -Milliseconds 200 }
  $script:hits | Select-Object -Unique
}
wscript.exe "$HOME\Projects\wardrobe\worker\ops\run-hidden.vbs"
Receive-Job -Wait $mon; Remove-Job $mon   # expect NO output (zero terminal windows)
```
Expected output: nothing (empty) — the hidden launcher popped no visible terminal.
- [ ] **Commit.**
```powershell
git add worker/ops/run-hidden.vbs
git commit -m @'
feat(ops): hidden VBS launcher for the worker tick (no-popup wrapper)

WshShell.Run(cmd,0,True) — hidden window + wait so LastResult propagates.
Never point a scheduled task at a bare console exe (the documented empty-terminal rule).

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task W2 — `register-task.ps1` (Register-ScheduledTask: 5-min, StartWhenAvailable, wscript+VBS)

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\worker\ops\register-task.ps1`
- (verify against) `C:\Users\chiov\Projects\wardrobe\worker\ops\run-hidden.vbs`

- [ ] **Write the register script.** Create `C:\Users\chiov\Projects\wardrobe\worker\ops\register-task.ps1`. Use `Register-ScheduledTask` (NOT `schtasks` — `schtasks` cannot set `StartWhenAvailable`; the PowerShell cmdlets can in one shot). The action **MUST** be `wscript.exe` with the VBS as its argument — never `node.exe`/`tsx` directly. Trigger = every 5 minutes indefinitely; settings `StartWhenAvailable=$true`; principal = interactive logon (`-LogonType Interactive`, current user):

```powershell
# Registers ClaudeWardrobeWorker: every 5 min, StartWhenAvailable, interactive logon,
# action = wscript.exe + the hidden VBS wrapper (NEVER a bare console exe — the no-popup rule).
# Run from a real (non-sandbox) elevated-not-required PowerShell session on the user's machine.
$ErrorActionPreference = 'Stop'
$TaskName = 'ClaudeWardrobeWorker'
$Vbs      = Join-Path $HOME 'Projects\wardrobe\worker\ops\run-hidden.vbs'
if (-not (Test-Path $Vbs)) { throw "VBS wrapper not found: $Vbs" }

$action = New-ScheduledTaskAction `
  -Execute 'wscript.exe' `
  -Argument ('"{0}"' -f $Vbs)

# Every 5 minutes, indefinitely, starting now.
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) `
  -RepetitionInterval (New-TimeSpan -Minutes 5) `
  -RepetitionDuration ([TimeSpan]::MaxValue)

$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal `
  -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) `
  -LogonType Interactive `
  -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName `
  -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Wardrobe local worker: one-shot tick every 5 min via hidden VBS (no popup).' `
  -Force | Out-Null

Write-Host "Registered '$TaskName' (5-min, StartWhenAvailable, wscript+VBS)."
```

- [ ] **Run to fail — register, then assert the registration shape (NOT a popup test).** From a real PowerShell session on the user's machine:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\Projects\wardrobe\worker\ops\register-task.ps1"
$t = Get-ScheduledTask -TaskName ClaudeWardrobeWorker
$t.Actions[0].Execute                                  # expect: wscript.exe
$t.Actions[0].Arguments                                # expect: "...\worker\ops\run-hidden.vbs"
$t.Triggers[0].Repetition.Interval                     # expect: PT5M
$t.Settings.StartWhenAvailable                         # expect: True
```
Expected: `Execute` = `wscript.exe` (asserts the no-bare-console rule), `Arguments` ends in `run-hidden.vbs`, `Interval` = `PT5M`, `StartWhenAvailable` = `True`. Before the script exists this command-block errors with "Cannot find path …register-task.ps1"; that is the failing state.
- [ ] **Run to pass — verify BY SIDE EFFECT + zero popup (the acceptance gate).** Trigger the registered task and confirm a fresh heartbeat appears while no terminal window flashes. Use the same EnumWindows monitor as W1:
```powershell
$log = "$HOME\.wardrobe-worker\data\run_log.txt"
$before = if (Test-Path $log) { (Get-Content $log | Measure-Object -Line).Lines } else { 0 }
# (start the EnumWindows $mon job from W1 here)
Start-ScheduledTask -TaskName ClaudeWardrobeWorker
do { Start-Sleep -Milliseconds 500 } while ((Get-ScheduledTask -TaskName ClaudeWardrobeWorker).State -eq 'Running')
$after = (Get-Content $log | Measure-Object -Line).Lines
"before=$before after=$after"                          # expect after = before + 1 (fresh heartbeat line)
(Get-ScheduledTaskInfo -TaskName ClaudeWardrobeWorker).LastTaskResult  # informational only — do NOT trust alone
# Receive-Job -Wait $mon  ->  expect EMPTY (zero CASCADIA/OpenConsole windows)
```
Expected: `after = before + 1`, the `$mon` job returns nothing, and the last `run_log.txt` line is a brand-new tick timestamp. The heartbeat row + `jobs.finished_at` side-effect (per P0-8's `heartbeat()`) is the proof — `LastTaskResult` is informational only.
- [ ] **Commit.**
```powershell
git add worker/ops/register-task.ps1
git commit -m @'
feat(ops): register ClaudeWardrobeWorker 5-min Scheduled Task via wscript+VBS

Register-ScheduledTask (not schtasks) so StartWhenAvailable=true is set in one shot;
interactive logon; action = wscript.exe + run-hidden.vbs (never a bare console exe).

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task W3 — `unregister-task.ps1` (clean teardown)

**Files:**
- create: `C:\Users\chiov\Projects\wardrobe\worker\ops\unregister-task.ps1`

- [ ] **Write the unregister script.** Create `C:\Users\chiov\Projects\wardrobe\worker\ops\unregister-task.ps1`. Idempotent: removes `ClaudeWardrobeWorker` if present, no-op (with a message) if absent — so re-running it never errors:

```powershell
# Removes the ClaudeWardrobeWorker scheduled task. Idempotent: no-op if it doesn't exist.
$ErrorActionPreference = 'Stop'
$TaskName = 'ClaudeWardrobeWorker'
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($null -eq $existing) {
  Write-Host "'$TaskName' is not registered — nothing to do."
  return
}
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Host "Removed scheduled task '$TaskName'."
```

- [ ] **Run to fail / run to pass — round-trip the registration.** From a real PowerShell session (assumes W2 left the task registered):
```powershell
Get-ScheduledTask -TaskName ClaudeWardrobeWorker -ErrorAction SilentlyContinue | Select-Object TaskName  # expect: ClaudeWardrobeWorker
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\Projects\wardrobe\worker\ops\unregister-task.ps1"  # expect: Removed scheduled task 'ClaudeWardrobeWorker'.
Get-ScheduledTask -TaskName ClaudeWardrobeWorker -ErrorAction SilentlyContinue | Select-Object TaskName  # expect: (no output)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\Projects\wardrobe\worker\ops\unregister-task.ps1"  # expect: '...' is not registered — nothing to do.
```
Expected: first call prints `Removed scheduled task 'ClaudeWardrobeWorker'.` and the task disappears from `Get-ScheduledTask`; the second call prints the idempotent "nothing to do" message and exits 0 (proves no error on a missing task).
- [ ] **Re-register for normal operation** (leave the machine in the intended state after the round-trip test):
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\Projects\wardrobe\worker\ops\register-task.ps1"
```
- [ ] **Commit.**
```powershell
git add worker/ops/unregister-task.ps1
git commit -m @'
feat(ops): idempotent unregister script for ClaudeWardrobeWorker

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```

---

#### Task W4 — Manual verification checklist (verify-by-side-effect, no popup) in the worker README

**Files:**
- modify: `C:\Users\chiov\Projects\wardrobe\worker\ops\register-task.ps1` (append the checklist as a `<# ... #>` block-comment at the END of the file — keeps the procedure next to the script and avoids creating a stray *.md)

- [ ] **Append the manual verification checklist.** Add this verbatim comment block to the bottom of `register-task.ps1` (the GUI popup cannot be unit-tested; this is the authoritative manual gate, executed once on the user's real machine — NOT the sandbox, since a sandbox-registered task can report `LastResult=0` without its body running):

```powershell
<#
================ MANUAL VERIFICATION CHECKLIST (run once on the real machine) ================
Acceptance is BY SIDE EFFECT, not LastResult=0. Do every step in a real PowerShell session.

  1. REGISTER
       powershell -NoProfile -ExecutionPolicy Bypass -File .\worker\ops\register-task.ps1
     Confirm shape:
       $t = Get-ScheduledTask -TaskName ClaudeWardrobeWorker
       $t.Actions[0].Execute                  # MUST be: wscript.exe   (never node.exe/tsx)
       $t.Actions[0].Arguments                # MUST end in: run-hidden.vbs
       $t.Triggers[0].Repetition.Interval     # MUST be: PT5M
       $t.Settings.StartWhenAvailable         # MUST be: True

  2. CAPTURE BASELINE
       $log = "$HOME\.wardrobe-worker\data\run_log.txt"
       $before = (Get-Content $log -ErrorAction SilentlyContinue | Measure-Object -Line).Lines

  3. RUN THE TASK AND WATCH FOR WINDOWS (start the EnumWindows monitor from run-hidden.vbs's
     test block first, then:)
       Start-ScheduledTask -TaskName ClaudeWardrobeWorker
       do { Start-Sleep -Milliseconds 500 } while ((Get-ScheduledTask -TaskName ClaudeWardrobeWorker).State -eq 'Running')

  4. ASSERT SIDE EFFECT (the proof):
       $after = (Get-Content $log | Measure-Object -Line).Lines
       # PASS if $after -eq $before + 1   (one fresh heartbeat line)
       Get-Content $log -Tail 1           # MUST be a brand-new tick timestamp
     And the DB heartbeat / jobs.finished_at advanced (per worker queue heartbeat()).

  5. ASSERT NO POPUP (the no-popup rule):
       The EnumWindows monitor MUST report EMPTY — no CASCADIA_HOSTING_WINDOW_CLASS, no
       OpenConsole window appeared while the task fired. Also watch the screen directly:
       NO empty terminal window flashes. (-WindowStyle Hidden would still flash; the VBS
       Run(cmd,0,True) does not.)

  6. NEGATIVE CONTROL (optional, proves the test detects a popup): temporarily change the
     action to node.exe directly, Start-ScheduledTask, and confirm the monitor DOES catch a
     window — then restore the wscript+VBS action. This proves the monitor isn't a false PASS.

  7. LEAVE-AS-INTENDED: task remains registered (5-min, StartWhenAvailable) for normal ops.
     To remove: powershell -File .\worker\ops\unregister-task.ps1
=============================================================================================
#>
```

- [ ] **Run to pass — confirm the checklist is parseable PowerShell (no broken here-string/comment block).** The appended block is a `<# … #>` comment, so the file must still parse cleanly:
```powershell
$null = [System.Management.Automation.PSParser]::Tokenize((Get-Content "$HOME\Projects\wardrobe\worker\ops\register-task.ps1" -Raw), [ref]$null)
"parse OK"
```
Expected output: `parse OK` (the script with the trailing comment block tokenizes without error — a malformed `<#`/`#>` would throw here).
- [ ] **Commit.**
```powershell
git add worker/ops/register-task.ps1
git commit -m @'
docs(ops): manual verify-by-side-effect + no-popup checklist for the worker task

Run-once procedure on the real machine: assert a fresh run_log.txt heartbeat line and
zero terminal windows (EnumWindows monitor), since LastResult=0 is not trustworthy.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
'@
```


---

## Phase-0 Done When

- [ ] `pnpm test` is green — both the pure-function suite and the Testcontainers-backed DB suite.
- [ ] `pnpm migrate` applies the canonical schema top-to-bottom on a fresh database and is idempotent on re-run; `chk_rec_linkage` rejects an owned+active row.
- [ ] The worker tick claims and acks a job via `FOR UPDATE SKIP LOCKED` under the advisory lock; concurrency tests prove no double-claim, an exactly-once reaper, a dedupe no-op, and the Neon cold-start retry.
- [ ] The `ClaudeWardrobeWorker` scheduled task runs the tick with ZERO visible window and updates `run_log.txt`.
- [ ] `scoreCohesionStage1()` passes its numeric cases (neutral palette scores high; a boxy item fails the fit gate; heavy outerwear fails `miami_warm`; analogous beats clashing) using the set-of-items palette input contract.
