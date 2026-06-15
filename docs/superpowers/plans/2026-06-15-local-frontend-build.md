# Wardrobe App — Local Fully-Functional Front End (No Accounts) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. TDD for all logic (failing test first); browser/manual verification for UI.

**Goal:** Take the merged Phase-0 foundation to a **viewable, fully-functional, 100% local** app the owner opens with `pnpm dev` — **zero external accounts/services**: no Vercel, no Neon, no Vercel Blob, no `ANTHROPIC_API_KEY`, no SerpApi/Serper. Real wardrobe, real outfit builder, real public-Shopify discovery, local image storage, local color-inference "vision" fallback, real Open-Meteo weather.

**Branch / workspace:** all work lands on `worktree-local-frontend-build` in
`C:\Users\chiov\Projects\wardrobe\.claude\worktrees\local-frontend-build`. Never touch `main` directly.

**Reuse, do not redefine (Phase-0 contracts — verified present):**
- `@wardrobe/core`: `scoreCohesionStage1(CohesionInput): Stage1Result`, `fitGate`/`formalityGate`/`climateGate`, `hexToHsv`/`hueDistanceDeg`/`isNeutral`. `CohesionItem` mirrors `items.*` columns verbatim (`dominant_color_hex`, `secondary_color_hex`, `formality_rank`, `fit`, `climate_zone`, `category`).
- `@wardrobe/db`: `ztypes.ts` (every enum), `pool.ts` (`getPool()` pooled, app), `client.ts` (`getWorkerPool()` unpooled, worker), `queue.ts` (`enqueueJob`/`claimNextJob`/`markJobDone`/`markJobFailed`/`reapStaleJobs`/`heartbeat`), `scripts/migrate.ts` (`runMigrations(url|pool)`, `applyPendingMigrations(client)`), `types.ts` (`Job`), migrations `0001`–`0003`.
- `db/tests/helpers/pg-global-setup.ts` (embedded-postgres boot/teardown — **mirror this exactly** for the persistent dev DB) and `db/tests/helpers/container.ts` (`getContainerPool`, `withRolledBackClient`).
- `lib/db.ts` (re-exports `getPool`), `lib/queries.ts` (`unstable_cache` + `TAGS`), `lib/auth.ts` (passphrase gate), `middleware.ts`.
- App Router shells: `app/{wardrobe,discover,cart,outfits,settings}/page.tsx`, `app/page.tsx` (home), `app/unlock/page.tsx`, `app/api/jobs/status/route.ts`.
- Worker: `worker/src/{index,tick,lock,connect,env,log}.ts`, `worker/src/handlers/index.ts` (`HANDLERS` registry, currently no-op stubs).

**Tech facts verified in this worktree (do not re-discover):**
- `embedded-postgres@18.4.0-beta.17` + `@embedded-postgres+windows-x64@18.4.0-beta.17` are **already installed** (in `db` devDeps). `sharp@0.33.5` is **already installed** (transitive). Both are reusable with no account.
- `items.primary_image_url` / `back_image_url` / `tag_image_url` are plain `TEXT` (comment says "Vercel Blob" but the column is generic). **No migration needed for local image URLs** — store `/uploads/<file>` paths there.
- `next.config.ts` `images.remotePatterns` only allows the Blob host. Local images under `public/` (or a route handler) must be rendered with `next/image unoptimized` OR plain `<img>` to avoid the remote-pattern optimizer; we use a `<Thumb>` component that renders a plain `<img>` for local `/uploads/*` and `/placeholder/*` URLs (no loader config churn).
- `.gitignore` ignores `.env.*` except `*.example`; `data/` and `public/uploads/` are **not yet ignored** — Task L0 adds them.
- `app/*` pages already pin `export const runtime = 'nodejs'`. `middleware.ts` already gates everything except `/unlock`, `/api`, static.

**Local-only deviations from the spec (intentional, all reversible):**
| Spec (cloud) | This plan (local) | Re-cloud later |
|---|---|---|
| Neon Postgres | persistent embedded-postgres, fixed port 54329, fixed data dir `./data/pgdata` | swap `DATABASE_URL` only |
| Vercel Blob | local `./data/uploads`, served by `app/api/images/[...path]/route.ts` | swap storage helper impl |
| Claude vision | local `sharp` dominant-color extraction → `{value,confidence,source:'inferred'}`; everything else `needs_confirmation` | drop in real vision handler; same `item_attributes` write |
| SerpApi/LLM novelty | curated allowlist IS the candidate set; public Shopify `/products.json`; comparative analysis = local heuristic | add PROPOSE + exists-gate later |
| Open-Meteo | **unchanged — already keyless**, used as-is | n/a |

**The contract for a later real-Claude swap is preserved everywhere:** every attribute write uses the `{value, confidence, source}` triple into `item_attributes`; the vision job still flows through the `jobs` queue (`vision_catalog`) and the same persistence transaction shape; only the *extractor* is local.

---

## File Tree (new + modified files; all under the worktree root)

```
.env.local.example                         # MOD: add LOCAL DATABASE_URL/UNPOOLED, LOCAL_DATA_DIR, WEATHER notes
.env.local                                 # NEW (git-ignored): localhost values, no secrets
.gitignore                                 # MOD: ignore /data and /public/uploads (keep .gitkeep)
next.config.ts                             # MOD: allow local image route; serverExternalPackages += 'sharp'
package.json                               # MOD: scripts: dev:db, dev:seed, dev (orchestrated), dev:next, seed, migrate:local
data/                                       # NEW (git-ignored) — persistent dev cluster + uploads live here
  pgdata/                                   #   embedded-postgres data dir (created on first boot)
  uploads/.gitkeep                          #   local image bytes
scripts/
  dev-db.ts                                 # NEW: boot/keep-alive persistent embedded-postgres (fixed port+dir)
  dev.ts                                    # NEW: orchestrator — boot PG → migrate → seed(if empty) → next dev
  assert-test-env.mjs                       # (exists) unchanged
lib/
  storage.ts                                # NEW: local image storage helper (save bytes → /uploads URL)
  storage.test.ts                           # NEW (root suite): URL scheme + path-traversal guard
  images.ts                                 # NEW: dominant-color extraction (sharp) — pure-ish, testable
  images.test.ts                            # NEW: known-swatch → expected hex (fixtures)
  weather.ts                                # NEW: Open-Meteo client → {climate hint, outerwear_required}; fail-soft
  weather.test.ts                           # NEW: fixture parse + fail-soft default
  format.ts                                 # NEW: cents↔$ + budget math (potential/spent) pure fns
  format.test.ts                            # NEW: budget math matrix (count-once, never double)
  queries.ts                                # MOD: real tagged reads (wardrobe, deck, cart, purchases, outfits, prefs, budget)
  actions/                                  # NEW: Server Actions (one file per concern)
    upload.ts                               #   saveUpload → items row + item_attributes + enqueue vision_catalog
    attributes.ts                           #   confirmAttribute (chip tap → source='user_edited')
    swipe.ts                                #   swipeRight (→cart) / swipeLeft (→passed)
    cart.ts                                 #   deleteFromCart (soft-archive+undo), logBuyClick (→purchased)
    purchases.ts                            #   confirmPurchase(bought, amountCents) / didntBuy / stillDeciding
    outfits.ts                              #   acceptOutfit (wear_log) / rejectOutfit / regenerate
    preferences.ts                          #   savePreferences, toggleAllowlist, toggleKnown
    discovery.ts                            #   runDiscoveryNow (enqueue discovery_run; lazy-trigger)
core/src/outfit/                            # NEW package area in @wardrobe/core (pure, DB-free)
  builder.ts                                #   slotPlanner, candidateFilter, combinationBuilder(beam), rotationAdjuster, assemble
  builder.test.ts                           #   beam search, max_wear_count=0 degenerate, MIN_COHESION floor, distinctness
  rotation.ts                               #   rotation_weight / final_rank_score formulas (spec §833)
  rotation.test.ts
core/src/discovery/                         # NEW package area in @wardrobe/core (pure, DB-free)
  filter.ts                                 #   priceClimateGate, shoe/NULL-category drop, premium flag, comparative heuristic
  filter.test.ts                            #   price band, climate, shoe exclusion (release-blocker), premium quota, comparison
core/src/index.ts                           # MOD: export outfit + discovery barrels
db/migrations/
  0004_local_seed_support.sql               # NEW (only if a gap is found; see Task L1 — expected: NONE needed)
db/scripts/
  seed.ts                                   # NEW: demo wardrobe (12-16 owned items + placeholder imgs) + preferences + brands/adapters
  seed.test.ts                              # NEW (db suite): seed is idempotent; produces N owned items + 1 prefs row
worker/src/scraper/                         # NEW (local, no accounts)
  fetcher.ts                                #   polite fetch: real browser UA, timeout, bounded retry, fail-soft
  poll-guard.ts                             #   min interval + robots.txt (cached) before any socket
  adapters/tier1-shopify.ts                 #   public /collections/all/products.json → per-size available
  adapters/tier4-manual.ts                  #   deep-link only, unknown
  rollup.ts                                 #   rollupStockStatus(sizes) → {stock_status,tier_used,fail_soft} (pure)
  service.ts                                #   verifyForDiscovery / recheckCart facade
  fixtures/                                 #   recorded products.json + robots.txt for offline TDD
worker/src/handlers/
  vision-catalog-local.ts                   # NEW: local color-inference handler (replaces noop)
  discovery-run-local.ts                    # NEW: scrape allowlist → gate → score → write recommendations
  stock-verify-local.ts                     # NEW: recheck cart/rec sizes via tier1/tier4
  index.ts                                  # MOD: wire the three handlers into HANDLERS
components/
  nav.tsx                                   # NEW: bottom-tab/sidebar nav (5 screens) + cart/pending badges
  budget-header.tsx                         # NEW: spent vs total + potential overlay (RSC)
  thumb.tsx                                 # NEW: <img> wrapper for local /uploads + /placeholder + category-tint fallback
  attribute-chip.tsx                        # NEW: confirm/edit chip (client island)
  swipe-deck.tsx                            # NEW: client island — drag/keyboard/buttons, optimistic
  ui/* (badge, input, label, select, switch, slider, separator, tabs)  # ADD via shadcn as needed
app/
  layout.tsx                                # MOD: render <Nav/>
  page.tsx                                  # MOD: home = redirect/link to /outfits; worker-last-seen real
  placeholder/[slug]/route.ts               # NEW: generate solid-color labeled SVG swatch on the fly (seed images)
  api/images/[...path]/route.ts             # NEW: serve ./data/uploads bytes (no account, replaces Blob)
  wardrobe/page.tsx + _components           # MOD: real grouped grid, upload entry, confirm chips
  wardrobe/upload/page.tsx                  # NEW: client downsample + POST to upload action
  wardrobe/[id]/page.tsx                    # NEW: item detail + chips + "scan the tag" prompt
  discover/page.tsx                         # MOD: RSC first batch + <SwipeDeck/> + "find more"
  cart/page.tsx                             # MOD: active-cart + pending-purchase lanes + subtotal
  purchases/page.tsx                        # NEW (spec Screen 4): "did you buy it?" resolution
  outfits/page.tsx                          # MOD: per-climate toggle, accept/reject, lazy-generate
  settings/page.tsx                         # MOD: preferences form + allowlist/known toggles + learning preset
```

---

## Build Order (phases — sequenced so the app is RUNNABLE + viewable as early as possible)

1. **Local runtime + orchestration** (persistent embedded-PG, `pnpm dev` orchestrator, `.env.local`).
2. **Local image storage + serving** (`lib/storage.ts`, `/api/images`, `/placeholder` SVG, `<Thumb>`).
3. **Seed demo data** (`db/scripts/seed.ts`) — wardrobe + preferences + brands/adapters. **App is now populated.**
4. **Wardrobe screen (Screen 1)** real — grouped grid, chips, nav, budget header. **First viewable feature.**
5. **Local vision fallback** (`lib/images.ts` + `vision-catalog-local` handler + upload action + upload/detail pages).
6. **Outfit builder logic + Outfits screen (Screen 5/Home)** (`@wardrobe/core/outfit`, Open-Meteo gate, accept/reject → `wear_log`).
7. **Discovery scraper + engine** (`worker/src/scraper/*` tier1/tier4, `@wardrobe/core/discovery` gates/heuristic, `discovery-run-local` handler).
8. **Discover (Screen 2) + Cart (Screen 3) + Purchases (Screen 4)** + budget header + buy→confirm→active loop.
9. **Settings/preferences (Screen 6)** + nav finalization.
10. **Polish (frontend-design aesthetic) + browser verification (agent-browser) of every screen.**

---

## Part 1 — Local runtime + dev orchestration

> Outcome: `pnpm dev` boots a persistent local Postgres, migrates, seeds (if empty), and starts `next dev`, all on localhost with no accounts. Windows-aware: UTF-8 initdb, no Docker, lowercase-`projects` cwd tolerated (absolute paths only).

### Task L0 — `.gitignore`, `.env.local`, data dirs

**Files:** `C:\Users\chiov\Projects\wardrobe\.claude\worktrees\local-frontend-build\.gitignore`, `.env.local.example`, `.env.local`, `data/uploads/.gitkeep`

- [ ] In `.gitignore`, under "logs / runtime", add:
  ```
  # local dev data (persistent embedded postgres cluster + uploaded/scraped images)
  /data/
  !/data/uploads/.gitkeep
  ```
  (The cluster `data/pgdata` and image bytes never get committed.)
- [ ] Create `data/uploads/.gitkeep` (empty) so the uploads dir exists in a fresh checkout.
- [ ] Append a LOCAL block to `.env.local.example` (placeholders only — these are localhost, no real secrets):
  ```
  # ---- LOCAL DEV (no accounts) ----
  # Persistent embedded-postgres on a fixed local port (scripts/dev-db.ts boots it).
  DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/wardrobe
  DATABASE_URL_UNPOOLED=postgres://postgres:postgres@127.0.0.1:54329/wardrobe
  # Where the embedded cluster + uploaded images live (absolute or repo-relative).
  LOCAL_DATA_DIR=./data
  # Trivial passphrase gate (NOT auth). Any non-empty value works locally.
  UNLOCK_HASH=local
  ```
- [ ] Create `.env.local` (git-ignored) with the same values (this is what `next dev` + scripts read). No secrets exist; localhost only.
- [ ] **Verify:** `git check-ignore .env.local data/pgdata` prints both; `git check-ignore data/uploads/.gitkeep` prints **nothing** (tracked).
- [ ] **Commit:** `chore(local): gitignore /data, .env.local example for local runtime`.

### Task L1 — Confirm NO schema gap for local images (flag if found)

**Files:** read-only check; create `db/migrations/0004_local_seed_support.sql` ONLY if a real gap exists.

- [ ] Re-read `db/migrations/0001_canonical_schema.sql` lines around `items` image columns. Confirm `primary_image_url`/`back_image_url`/`tag_image_url` are `TEXT` (they are) → local `/uploads/...` and `/placeholder/...` URLs store with **no migration**. Confirm `recommendations.product_url`/`primary_image_url` path likewise (recommendations reuse `items.primary_image_url`).
- [ ] **Expected result: NO migration needed.** Document this in the task notes. Only if a column is genuinely missing (it is not) add `0004_local_seed_support.sql`. Do **not** create an empty migration.

### Task L2 — Persistent dev-DB booter (`scripts/dev-db.ts`) — mirror `pg-global-setup.ts`

**Files:** `scripts/dev-db.ts`; add `tsx` is already present.

- [ ] Mirror `db/tests/helpers/pg-global-setup.ts` but **persistent + fixed**:
  - `databaseDir = resolve(LOCAL_DATA_DIR, 'pgdata')` (absolute), `port = 54329`, `persistent: true`, `user/password = postgres`, `initdbFlags: ['--encoding=UTF8','--locale=C']` (Windows UTF-8 fix — same reason as the helper).
  - On first run (`pgdata` absent), `await instance.initialise()`; always `await instance.start()`; ensure database `wardrobe` exists (`createDatabase('wardrobe')` inside try/catch — ignore "already exists").
  - Export `bootDevDb(): Promise<EmbeddedPostgres>` and `stopDevDb()`. Keep `onLog: () => {}` quiet; `onError` to `console.error`.
  - Windows cleanup note: do NOT `rmSync` the data dir (it is persistent). On SIGINT/SIGTERM call `instance.stop()`.
- [ ] Add a CLI entry (`isMain` pattern from `migrate.ts`): `tsx scripts/dev-db.ts` boots, applies `runMigrations(DATABASE_URL_UNPOOLED)`, then **keeps the process alive** (so the cluster stays up) and logs `dev-db ready on 54329`.
- [ ] **Verify (manual):** `pnpm dlx tsx scripts/dev-db.ts` in one terminal → logs "ready"; in another, `pnpm dlx tsx db/scripts/migrate.ts` → "No pending migrations." Ctrl-C stops cleanly, `data/pgdata` persists.
- [ ] **Commit:** `feat(local): persistent embedded-postgres dev cluster (fixed port+dir, UTF-8)`.

### Task L3 — Orchestrator + scripts (`scripts/dev.ts`, `package.json`)

**Files:** `scripts/dev.ts`, `package.json`

- [ ] `scripts/dev.ts`: in order — (1) `bootDevDb()`; (2) `await runMigrations(process.env.DATABASE_URL_UNPOOLED!)`; (3) check `SELECT count(*) FROM items` — if 0, run the seed (`import { seed } from '../db/scripts/seed.js'`); (4) spawn `next dev` (`child_process.spawn('pnpm', ['exec','next','dev'], { stdio:'inherit', shell:true })`); (5) on exit/signals, `stopDevDb()`. Use absolute paths; tolerate the lowercase `projects` cwd by resolving from `import.meta.url`.
- [ ] `package.json` scripts:
  ```json
  "dev": "tsx scripts/dev.ts",
  "dev:next": "next dev",
  "dev:db": "tsx scripts/dev-db.ts",
  "seed": "tsx db/scripts/seed.ts",
  "migrate:local": "tsx db/scripts/migrate.ts"
  ```
  Keep existing `build`/`start`/`typecheck`/`test`/`pretest`. (`next dev` remains available standalone via `dev:next` once the DB is up.)
- [ ] Add root devDep so scripts resolve embedded-postgres at the root: `pnpm add -D embedded-postgres@18.4.0-beta.17` (already resolvable via workspace; add at root for `scripts/`). `dotenv` is not needed — Next loads `.env.local`; for the standalone scripts, load it via `process.loadEnvFile?.('.env.local')` (Node 22 built-in) at the top of `dev.ts`/`dev-db.ts`/`seed.ts`.
- [ ] **Verify (manual, deferred until seed exists):** after Task S1, `pnpm dev` boots PG → migrates → seeds → serves on `http://localhost:3000`. Until then, verify steps 1-2 only.
- [ ] **Commit:** `feat(local): pnpm dev orchestrator (boot pg -> migrate -> seed -> next dev)`.

---

## Part 2 — Local image storage + serving (replaces Vercel Blob)

> Outcome: a storage helper saves uploaded/scraped bytes to `./data/uploads`, a route handler serves them, and a `/placeholder` route generates labeled solid-color SVG swatches for seed items. URL scheme: `/api/images/<sha-or-name>.<ext>` for real bytes, `/placeholder/<slug>?c=<hex>&l=<label>` for generated swatches. Both render via `<Thumb>` (plain `<img>`, bypassing the remote-pattern optimizer).

### Task I1 — `lib/storage.ts` + test (TDD)

**Files:** `lib/storage.ts`, `lib/storage.test.ts` (root suite — place under `test/` glob or add `lib/**` to root include; reuse existing root project)

- [ ] **Failing test first** (`lib/storage.test.ts`): `imageUrlFor('abc.png')` → `'/api/images/abc.png'`; `resolveStoredPath('abc.png')` returns an absolute path inside `data/uploads`; `resolveStoredPath('../secret')` **throws** (path-traversal guard).
- [ ] `lib/storage.ts`: `UPLOAD_DIR = resolve(process.env.LOCAL_DATA_DIR ?? './data','uploads')`; `saveImageBytes(buf, ext): Promise<string>` → writes `<sha256(buf).slice(0,16)>.<ext>`, returns `/api/images/<name>`; `imageUrlFor(name)`; `resolveStoredPath(name)` (reject any name containing `/`, `\`, or `..`). Node `fs/promises` + `crypto`.
- [ ] **Verify:** `pnpm test -- lib/storage.test.ts` → green.
- [ ] **Commit:** `feat(local): local image storage helper + traversal guard (TDD)`.

### Task I2 — `app/api/images/[...path]/route.ts` + `app/placeholder/[slug]/route.ts`

**Files:** both route files; `next.config.ts`; `components/thumb.tsx`

- [ ] `app/api/images/[...path]/route.ts` (Node runtime): GET reads `resolveStoredPath(...)` bytes, returns with correct `Content-Type` (png/jpeg/webp/svg) + `Cache-Control: public, max-age=31536000, immutable`; 404 on miss. **Add the matcher exception:** confirm `middleware.ts` already excludes `/api` (it does) so images are reachable behind the gate.
- [ ] `app/placeholder/[slug]/route.ts` (Node runtime): GET reads `?c=<hex>&l=<label>`, returns an SVG (`image/svg+xml`) — a solid `c` rectangle with the `l` label centered. Deterministic; no deps.
- [ ] `components/thumb.tsx`: a server-safe component rendering a plain `<img src={url} alt={alt}>` with a category-tinted fallback `onError` (client wrapper if needed). Use this everywhere instead of `next/image` for local URLs (avoids `remotePatterns`).
- [ ] `next.config.ts`: add `'sharp'` to `serverExternalPackages` (used by `lib/images.ts` server-side); leave `images.remotePatterns` as-is (local images bypass it via `<Thumb>`).
- [ ] **Verify (manual after seed):** hit `http://localhost:3000/placeholder/test?c=2E3138&l=Navy%20Tee` → SVG renders.
- [ ] **Commit:** `feat(local): /api/images byte server + /placeholder SVG swatches + Thumb`.

---

## Part 3 — Seed demo data (app populated on first load)

> Outcome: `db/scripts/seed.ts` inserts a realistic demo wardrobe (12-16 owned items spanning all six categories) with locally-generated `/placeholder` swatch images, the `preferences` row (spec §A taste anchors), seed `brands`, and seed `retailer_adapters` (spec §B allowlist) so discovery has real targets. Idempotent (safe to re-run; orchestrator runs it only when `items` is empty).

### Task S1 — `db/scripts/seed.ts` + test (TDD)

**Files:** `db/scripts/seed.ts`, `db/scripts/seed.test.ts` (db suite — uses `getContainerPool`/`withRolledBackClient`)

- [ ] **Failing test first** (`db/scripts/seed.test.ts`, db project): after `seed(client)` in a rolled-back tx, assert ≥12 rows in `items WHERE status='owned'`, exactly 1 `preferences` row, ≥5 `brands` with `is_allowlisted=TRUE`, ≥1 `retailer_adapters` with `tier='tier1_shopify_json'`, and that every owned item has a non-null `primary_image_url` and a `dominant_color` `item_attributes` row with `source='inferred'`.
- [ ] `db/scripts/seed.ts` — export `seed(db: Pool|PoolClient)`. Insert:
  - **Preferences (1 row, spec §A):** `preferred_styles={minimal,sleek,athletic-preppy,clean-lines}`, `preferred_colors={black,white,grey,navy,olive,tan/khaki,cream,earth-tones}`, `preferred_fits={fitted-within-reason,tapered,straight}`, `aesthetic_notes`/`build_notes` placeholders from §A, `total_budget_cents=100000`, `price_band_low_cents=4000`, `price_band_high_cents=18000`, `home_climate='chicago_cold'`, `school_climate='miami_warm'`, `learning_rate=0.200`. Set `anchor_brand_ids` to the seeded anchor brand ids.
  - **Brands (spec §B):** Aimé Leon Dore (`is_premium=TRUE`, `is_allowlisted=TRUE`, tier1), Todd Snyder, Taylor Stitch, Allbirds, UntuckIt (all `is_allowlisted=TRUE`, tier1); Lululemon, Buck Mason, Bonobos, Abercrombie & Fitch, Uniqlo (`is_allowlisted=FALSE`, tier4 manual). Set `homepage_url`, `homepage_verified_at=now()`, `sample_product_verified_at=now()`, `discovery_source='seed'`. Wire `brands.retailer_adapter_id`.
  - **retailer_adapters:** one tier1 adapter per tier1 brand with `config={collection_path:'/collections/all/products.json',page_limit:250,size_option_index:1,user_agent:'<real browser UA>'}`, `base_url=<brand store>`, `enabled=TRUE`, `min_poll_interval_seconds=3600`; one tier4 adapter with `deep_link_template`. (Real store URLs: aimeleondore.com, toddsnyder.com, taylorstitch.com, allbirds.com, untuckit.com.)
  - **12-16 owned items** spanning `tops` (×4), `bottoms` (×3), `outerwear` (×2), `shoes` (×2), `hats` (×1), `accessories` (×2). For each: `status='owned'`, `is_recommendation=FALSE`, realistic `style`/`fit`/`material`/`pattern`, `dominant_color_hex` (neutral-anchored: navy `#2E3138`, charcoal `#36393B`, white `#F2F0EA`, olive `#5A5A3C`, tan `#C8B79E`, black `#1A1A1A`, grey `#8A8D8F`), `secondary_color_hex` where apt, `formality_rank` (gym tee=1, hoodie=2, oxford=4, etc.), `climate_zone` (heavy outerwear=`chicago_cold`, linen=`miami_warm`, most=`all_climate`), `wear_count`/`last_worn_at` varied (some 0/NULL, some worn — so rotation has signal). `primary_image_url = '/placeholder/<slug>?c=<hex-no#>&l=<label>'`. `cataloged_at=now()`.
  - **item_attributes per item:** one `dominant_color` row (`value=hex`, `confidence='high'`, `source='inferred'`, `needs_confirmation=FALSE`); `category`/`style`/`fit` rows mirroring the column (`source='user_edited'`, confirmed); leave `brand`/`size` as NULL chip-state rows (`value=NULL`, `confidence='low'`, `source='inferred'`, `needs_confirmation=FALSE` — surfaces the "scan the tag" prompt, not a fabricated guess) for ~half the items so the chip/scan UI is demonstrable.
  - Idempotency: `ON CONFLICT DO NOTHING` keyed on stable natural keys (brand `name` UNIQUE; for items, guard with a `WHERE NOT EXISTS` count check at the top — return early if `items` already has owned rows).
  - `isMain` CLI entry loads `.env.local`, connects via `DATABASE_URL_UNPOOLED`, runs `seed`, exits 0.
- [ ] **Verify:** `pnpm --filter @wardrobe/db test -- seed.test.ts` green; then end-to-end `pnpm dev` boots and seeds (manual: home loads, no crash).
- [ ] **Commit:** `feat(local): seed demo wardrobe + preferences + allowlist brands/adapters (TDD)`.

---

## Part 4 — Wardrobe screen (Screen 1) — FIRST VIEWABLE FEATURE

> Outcome: `/wardrobe` reads owned/active items grouped by category (re-group by style / sort by HSV color = client state), cards show thumbnail + color swatch + style/fit/pattern chips + wear-frequency, **no price**, confirm/edit chips for `needs_confirmation` attributes, "Scan the tag" prompt for null brand/size, and an upload entry point. Nav + budget header render app-wide.

### Task W1 — real read queries (`lib/queries.ts`)

**Files:** `lib/queries.ts`

- [ ] Replace the Phase-0 stub with real tagged reads (keep `unstable_cache` + `TAGS`; add tags `wardrobe`, `deck`, `cart`, `purchases`, `outfits`, `prefs`, `budget`):
  - `getWardrobeItems()` → `items` + aggregated `item_attributes` WHERE `status IN ('owned','active')`, ordered by category; **select no price column.**
  - `getItem(id)` → item + all its `item_attributes` (for the detail/chips view).
  - `getPreferences()`, `getBudget()` (`Σ budget_ledger` spent + potential = cart+pending), `getDeck()`, `getCart()`, `getPurchasesPending()`, `getOutfitsForClimate(date, zone)` — implement now or stub returning `[]` and fill in their respective parts (wardrobe queries are required here).
- [ ] Use `getPool()` from `lib/db.ts`. Wrap each in `unstable_cache([...], {tags:[TAGS.x]})`.
- [ ] **Verify:** `pnpm typecheck` green; manual — `/wardrobe` shows seeded items.

### Task W2 — Nav + BudgetHeader + Thumb wiring + layout

**Files:** `components/nav.tsx`, `components/budget-header.tsx`, `app/layout.tsx`, shadcn `badge`/`separator` (add via `pnpm dlx shadcn@2.1.x add -y badge separator`)

- [ ] `components/nav.tsx`: links to `/outfits` (Home), `/wardrobe`, `/discover`, `/cart`, `/purchases`, `/settings`; cart + pending-purchase count badges (RSC reads `getCart`/`getPurchasesPending` counts). Active-link styling.
- [ ] `components/budget-header.tsx` (RSC): spent (`Σ budget_ledger`) vs `total_budget_cents` progress bar + faint potential overlay. Uses `lib/format.ts` (Task C-fmt below).
- [ ] `app/layout.tsx`: render `<Nav/>` (and `<BudgetHeader/>` on money screens only — or app-wide faint). Keep `<Toaster/>`.
- [ ] **Verify:** nav appears on every screen; badges reflect seed (likely 0 cart).

### Task C-fmt — `lib/format.ts` budget math (TDD) — needed by Parts 4/8

**Files:** `lib/format.ts`, `lib/format.test.ts`

- [ ] **Failing test first:** `formatCents(4000)==='$40.00'`; `potentialCents({cart:[5000,7000],pending:[9000]})===21000`; a clicked-but-unconfirmed item counted **once** (in pending, not also cart) — assert no double count; `spentCents(ledgerRows)`.
- [ ] Implement pure fns. **Verify** green. **Commit** alongside W-tasks: `feat(app): wardrobe screen, nav, budget header, format math (TDD)`.

### Task W3 — `/wardrobe` grid + chips + detail + upload entry

**Files:** `app/wardrobe/page.tsx`, `app/wardrobe/_components/*` (e.g. `wardrobe-grid.tsx` client island for group/sort toggle), `components/attribute-chip.tsx`, `app/wardrobe/[id]/page.tsx`

- [ ] `app/wardrobe/page.tsx` (RSC): fetch `getWardrobeItems()`, render grouped-by-category sections; pass to a `WardrobeGrid` client island that toggles group-by-style / HSV-color-sort (client state, no round-trip; reuse `hexToHsv` from `@wardrobe/core` for the sort key). Cards: `<Thumb>` + color swatch (`dominant_color_hex`) + style/fit/pattern chips + `wear_count`. **No price element.** Empty state if seed missing.
- [ ] `components/attribute-chip.tsx` (client island): renders a `needs_confirmation` attribute as a tappable "confirm?" chip; on tap calls the `confirmAttribute` Server Action (Part 5) → rewrites to `source='user_edited'`, `needs_confirmation=FALSE`. For NULL brand/size with no `tag_image_url` render a "Scan the tag" prompt (links to `/wardrobe/[id]` upload-tag), never a guess chip.
- [ ] `app/wardrobe/[id]/page.tsx`: item detail — all attributes, chips, "Scan the tag" prompt, back/garment images.
- [ ] Add an "Add item" button → `/wardrobe/upload` (Part 5).
- [ ] **Verify (browser, deferred to Part 10 full pass; smoke now):** `pnpm dev` → `/wardrobe` shows ~14 cards grouped, swatches correct, group/sort toggle works, chips render.
- [ ] **Commit:** `feat(app): wardrobe screen 1 — grouped grid, chips, detail (no prices)`.

---

## Part 5 — Local vision fallback (no Claude key)

> Outcome: upload an image → it saves locally, `sharp` extracts the dominant color, an `items` row + `item_attributes` are created (`dominant_color` auto-filled `source:'inferred'`; type/style/fit/material/brand/size as `needs_confirmation` user-confirm fields), and a `vision_catalog` job flows through the queue exactly like the cloud path — only the extractor is local. Contract preserved for a later real-Claude swap.

### Task V1 — `lib/images.ts` dominant-color extraction (TDD)

**Files:** `lib/images.ts`, `lib/images.test.ts`, fixture swatches under `test/fixtures/swatches/`

- [ ] **Failing test first:** generate (or commit) small solid-color PNGs (navy `#2E3138`, olive `#5A5A3C`); `dominantColorHex(buf)` returns a hex within a small delta of the known color. Add an averaged-region test (two-tone image → reasonable dominant).
- [ ] `lib/images.ts`: use the already-installed `sharp` — `resize(16,16,{fit:'inside'}).raw()` → average non-transparent pixels → `#RRGGBB` (or use `sharp().stats()` dominant). Pure function over a `Buffer`. Also `downscale(buf, maxEdge=1568)` safety-net resizer. Regex-validate the `#RRGGBB` output (mirrors the spec's post-parse validation).
- [ ] **Verify** green. **Commit:** `feat(local): sharp dominant-color extraction (vision fallback, TDD)`.

### Task V2 — `vision-catalog-local` handler + wire into `HANDLERS`

**Files:** `worker/src/handlers/vision-catalog-local.ts`, `worker/src/handlers/index.ts`, `worker/tests/vision-catalog-local.test.ts`

- [ ] **Failing test first (worker suite, db container):** enqueue a `vision_catalog` job with payload `{item_id, image_name}` for a pre-inserted draft item; run the handler; assert the item now has a `dominant_color` attribute (`source='inferred'`, `needs_confirmation=FALSE`), `items.dominant_color_hex` mirrored, `items.cataloged_at` set, and `category`/`style`/etc. attribute rows exist with `needs_confirmation=TRUE` (user-confirm). Assert it **never fabricates** brand/size (those stay NULL/`source='inferred'`/no `needs_confirmation` guess).
- [ ] Implement the handler in the **persistence transaction shape from spec §680**: upsert `item_attributes` (skip `source='user_edited'`), set `needs_confirmation = (confidence in med/low AND source<>'user_edited')`, mirror high-confidence into `items.*`, resolve/create brand only if a tag value exists (here: none → NULL), default `climate_zone='all_climate'`, leave `formality_rank` NULL, write a `vision_jobs` audit row (`model='local-sharp-fallback'`, `garment_processed=TRUE`), set `cataloged_at`. The `dominant_color` is the one inferred value; the rest are seeded as confirm chips.
- [ ] `worker/src/handlers/index.ts`: replace the `vision_catalog: noop` with this handler.
- [ ] **Verify:** `pnpm --filter @wardrobe/worker test` green.
- [ ] **Commit:** `feat(local): vision_catalog local handler (color-infer, never fabricate, TDD)`.

### Task V3 — upload Server Action + upload page

**Files:** `lib/actions/upload.ts`, `lib/actions/attributes.ts`, `app/wardrobe/upload/page.tsx`

- [ ] `lib/actions/upload.ts` (`'use server'`): accept `FormData` (image bytes from a client downsample), `saveImageBytes()` → URL, INSERT a draft `items` row (`status='owned'`, `is_recommendation=FALSE`, `primary_image_url=<url>`), `enqueueJob(pool,'vision_catalog',{item_id,image_name})`, `revalidateTag(TAGS.wardrobe)`, return `{ok, itemId}`. Because `pnpm dev` does not run the worker loop by default, also **invoke the handler inline** (await `visionCatalogLocal(job)`) after enqueue so the local flow completes immediately without a background tick (documented: the queue row still exists for parity; a future real worker would drain it). Guard against double-processing (status-guarded).
- [ ] `lib/actions/attributes.ts`: `confirmAttribute(itemId, attrName, value)` → upsert `item_attributes` `source='user_edited'`, `needs_confirmation=FALSE`, mirror into `items.*`, `revalidateTag(TAGS.wardrobe)`.
- [ ] `app/wardrobe/upload/page.tsx` (client): file input → canvas downsample to ≤1568px → POST to the `upload` action; show "Cataloging…" then redirect to `/wardrobe/[id]`. (Local handler runs inline, so it is effectively instant.)
- [ ] **Verify (browser, Part 10):** upload a photo → item appears with an inferred swatch + confirm chips.
- [ ] **Commit:** `feat(app): upload action + page (local vision flow), attribute confirm action`.

---

## Part 6 — Outfit builder + Outfits screen (Screen 5 / Home)

> Outcome: `/outfits` shows 3-5 daily head-to-toe outfits for the toggled climate, generated over owned/active items using `scoreCohesionStage1` + a hard Open-Meteo climate gate + wear-frequency rotation; accept → `wear_log` (+ `wear_count++`, `last_worn_at`), reject → no wear writes. Per-climate batch keyed `(suggested_for_date, climate_zone)`; lazy-generate on first load.

### Task O1 — `@wardrobe/core/outfit` builder logic (TDD)

**Files:** `core/src/outfit/rotation.ts` + `.test.ts`, `core/src/outfit/builder.ts` + `.test.ts`, `core/src/index.ts` (export barrel)

- [ ] **Failing tests first** (`core` suite, pure, no DB):
  - `rotation.ts`: `rotationWeight(item, maxWearCount)` and `finalRankScore(cohesion, avgRotationWeight)` per spec §833 — assert the `max_wear_count=0` degenerate case (every weight=1 → rotation term contributes uniform 0; cohesion dominates), and that over-worn items subtract up to `ROTATION_PENALTY=0.10`.
  - `builder.ts`: `slotPlanner(activity, outerwearRequired)` (top/bottom/shoes always; outerwear iff required & not miami heavy; hat/accessory optional); `candidateFilter` applies the §827 hard gates (reuse `fitGate`/`formalityGate`/`climateGate`); `combinationBuilder` beam search (K=12, seed strongest neutral bottom, distinct slot-maps, item in ≤2 outfits); `assembleOutfits(items, activity, targetClimate, outerwearRequired)` returns complete outfits ≥ `MIN_COHESION=0.35` or skips with a reason; reuses `scoreCohesionStage1` over the full slot-map.
- [ ] Implement; export from `core/src/index.ts`. **Verify** `pnpm --filter @wardrobe/core test` green.
- [ ] **Commit:** `feat(core): outfit builder — slots, beam search, rotation (TDD)`.

### Task O2 — `lib/weather.ts` Open-Meteo (TDD, keyless)

**Files:** `lib/weather.ts`, `lib/weather.test.ts`, fixture JSON

- [ ] **Failing test first:** parse a recorded Open-Meteo response → `{tempC, outerwearRequired}`; on fetch error → fail-soft default (no outerwear, banner flag), **never throw**. Register the Open-Meteo URL against the offline interceptor in a setup, or inject a `fetchImpl` param so the test passes a fixture (the offline guard blocks real network).
- [ ] `lib/weather.ts`: `resolveClimate(zone: ClimateZone, fetchImpl=fetch)` → calls `https://api.open-meteo.com/v1/forecast?latitude&longitude&current=temperature_2m` for Chicago (41.88,-87.63) / Miami (25.76,-80.19); the **toggle is authoritative** for the zone, temp only refines `outerwear_required` (spec §823). 5s timeout, fail-soft.
- [ ] **Verify** green. **Commit:** `feat(local): Open-Meteo climate refiner (keyless, fail-soft, TDD)`.

### Task O3 — outfit generation + accept/reject actions + `/outfits` screen

**Files:** `lib/actions/outfits.ts`, `lib/queries.ts` (`getOutfitsForClimate`, generation), `app/outfits/page.tsx`, `app/page.tsx`

- [ ] `lib/actions/outfits.ts`: `generateOutfits(date, zone)` — advisory-lock guarded; load `items WHERE status IN ('owned','active')`, map to `CohesionItem`s, call `resolveClimate(zone)` then `assembleOutfits` per activity, persist `outfits` + `outfit_items` (`decision='pending'`, idempotent on `(suggested_for_date, climate_zone, activity)`); `acceptOutfit(outfitId)` (one tx: `decision='accepted'`, insert `wear_log`+`wear_log_items`, `wear_count++`, `last_worn_at=now()`; guarded `decision<>'pending'`); `rejectOutfit(outfitId)` (no wear writes); `regenerate(date, zone)` (clear that climate's pending, rebuild). `revalidateTag(TAGS.outfits)`.
- [ ] `app/outfits/page.tsx` (RSC, also Home): read prefs for default zone; climate toggle (`chicago_cold`/`miami_warm`) selects the per-climate batch; if none for `(today, zone)`, lazy-call `generateOutfits` (idempotent). Render 3-5 outfits grouped by activity, each a head-to-toe slot stack with color swatches + `llm_judge_notes` (will be deterministic-order note locally — no LLM). **No prices.** Accept/Reject buttons. Honest empty state.
- [ ] `app/page.tsx`: make Home redirect to `/outfits` (or render the same). Set `worker-last-seen` from `worker_heartbeat` (or "local, inline" copy).
- [ ] **Verify (browser, Part 10):** `/outfits` shows outfits for Chicago, toggle to Miami regenerates, accept logs a wear (re-render shows it counted).
- [ ] **Commit:** `feat(app): outfits screen 5 + generation/accept/reject (wear_log)`.

---

## Part 7 — Discovery scraper + engine (real public scraping, no accounts)

> Outcome: a `discovery_run` handler hits the public Shopify `/collections/all/products.json` for the seeded allowlist tier-1 brands (real browser UA), gets real products with price + per-size `available`, filters by price band + climate, scores with `scoreCohesionStage1`, writes `recommendations` + `recommendation_sizes` + staged `items`, then SURFACEs (`status='recommended'`). Tier-4 brands = manual deep-link `unknown` rows. No LLM, no SerpApi — the allowlist IS the candidate set; comparative analysis is a local heuristic. Shoes excluded at the surfacing chokepoint.

### Task D1 — polite-fetch + tier1/tier4 adapters + rollup (TDD against fixtures)

**Files:** `worker/src/scraper/{fetcher,poll-guard,rollup,service}.ts`, `worker/src/scraper/adapters/{tier1-shopify,tier4-manual}.ts`, `worker/src/scraper/fixtures/*`, `worker/tests/scraper.test.ts`

- [ ] **Record fixtures (one-time, opt-in):** commit a real `products.json` snapshot from one allowlist store (e.g. taylorstitch.com `/collections/all/products.json?limit=250`) + a `robots.txt` snapshot, under `fixtures/`. Tests run **offline** against these (the offline interceptor blocks live network in CI).
- [ ] **Failing tests first (worker suite):**
  - `rollup.ts`: `rollupStockStatus(sizes)` (pure) — `in_stock` if any size in stock; `sold_out` if all known sold out; else `unknown`; `tier_used` = max tier; `fail_soft` = any contributing fail-soft. Cover all-unknown / mixed / fail-soft (spec §750).
  - `tier1-shopify.ts`: parse the fixture `products.json` → `ProductFacts` (title, `price_cents`, `product_handle`) + `SizeVerdict[]` (`option1`=size, `available` bool). Fail-soft on missing keys (returns `unknown`, increments failures — pass an injected fetch returning the fixture).
  - `tier4-manual.ts`: returns `unknown` + deep link, never fetches.
  - `poll-guard.ts`: short-circuits within `min_poll_interval_seconds`; robots disallow → `unknown`/cache, **no** failure increment.
  - `fetcher.ts`: real-UA header injection, timeout, bounded retry, fail-soft (never throws). Use the adapter contract from spec §715 verbatim (`VerifyResult`, `SizeVerdict`, `ProductFacts`).
- [ ] Implement to green. `service.ts` exposes `verifyForDiscovery(adapter, input)` and `recheckCart(...)`.
- [ ] **Verify** `pnpm --filter @wardrobe/worker test` green.
- [ ] **Commit:** `feat(local): polite-fetch + tier1 Shopify + tier4 adapters + rollup (TDD, fixtures)`.

### Task D2 — `@wardrobe/core/discovery` gates + comparative heuristic (TDD)

**Files:** `core/src/discovery/filter.ts` + `.test.ts`, `core/src/index.ts`

- [ ] **Failing tests first (core suite, pure):**
  - `priceClimateGate(product, prefs)` → `passed_price_band` (numeric band), `passed_climate_gate` (Chicago/Miami mapping per §783), `is_premium` (`price > price_band_high_cents` OR brand premium flag passed in).
  - **Shoe exclusion (release-blocker test):** `category='shoes'` and NULL category are dropped at the surfacing chokepoint — assert no shoe ever passes `surfaceable()`.
  - **Premium quota:** at most 1 premium per 10 standard in a run; 0 premium when remaining budget < `PREMIUM_BUDGET_FLOOR_CENTS=15000`.
  - `comparativeNote(candidate, peers, wardrobe)` → local heuristic string (price vs band, cohesion rank, stock) + `compatibility_count`/`compatibility_flag` (threshold ~2). No LLM.
- [ ] Implement; export from `core/src/index.ts`. **Verify** green.
- [ ] **Commit:** `feat(core): discovery price/climate/shoe gates + comparative heuristic (TDD)`.

### Task D3 — `discovery-run-local` + `stock-verify-local` handlers + wire `HANDLERS`

**Files:** `worker/src/handlers/{discovery-run-local,stock-verify-local}.ts`, `worker/src/handlers/index.ts`, `lib/actions/discovery.ts`, `worker/tests/discovery-run-local.test.ts`

- [ ] **Failing test first (worker suite, db container, injected fetch=fixture):** run `discovery_run` over the seeded allowlist; assert tier-1 brands produce `recommendations` rows (real `price_cents`, `recommendation_sizes`) flipped to `items.status='recommended'`; tier-4 brands produce `unknown`+deep-link recs surfaced below confirmed peers; **no shoe** recommendation is ever produced; all-sold-out is not surfaced; budget heuristic respected.
- [ ] Implement `discovery-run-local`: for each allowlisted tier-1 brand → `verifyForDiscovery` via fixture/live fetch → `priceClimateGate` → build `CohesionInput` `[candidate + relevant wardrobe anchors]` → `scoreCohesionStage1` → write `recommendations` + `recommendation_sizes` (rollup) + `comparativeNote` → SURFACE (`status='recommended'`, `surfaced_at`) only if `stock_status in ('in_stock','unknown')` and not shoe/NULL category. Tier-4 → `unknown` manual rows. Order deck by `cohesion_score DESC` (no `llm_judge_rank` locally).
- [ ] `stock-verify-local`: re-verify cart/recommended sizes older than interval (tier1 live/fixture, tier4 skipped).
- [ ] `worker/src/handlers/index.ts`: wire `discovery_run` and `stock_verify` to the real handlers.
- [ ] `lib/actions/discovery.ts`: `runDiscoveryNow()` → `enqueueJob('discovery_run',{})` + invoke the handler inline (same inline pattern as upload, since no background tick in `pnpm dev`), `revalidateTag(TAGS.deck)`.
- [ ] **Verify** worker tests green; manual after Part 8 wiring.
- [ ] **Commit:** `feat(local): discovery_run + stock_verify handlers (allowlist scrape, surface, no shoes)`.

---

## Part 8 — Discover (Screen 2) + Cart (Screen 3) + Purchases (Screen 4) + budget loop

> Outcome: Tinder swipe deck (right→cart no confirm, left→pass), compatibility flag at add; cart review/delete + direct buy links + recently-clicked tracker; manual "did you buy it?" → moves item to `active` (outfit-eligible); budget header tracking ~$1000 with potential-vs-spent.

### Task X1 — swipe + cart + purchases Server Actions (TDD where logic)

**Files:** `lib/actions/{swipe,cart,purchases}.ts`, `lib/actions/swipe.test.ts` (idempotency), `lib/queries.ts` (`getDeck`/`getCart`/`getPurchasesPending`)

- [ ] **Failing test first (db suite or worker-style):** `swipeRight` writes `swipes`(right_like)+`cart`+`status='cart'`+positive `learned_signals`; a double-fire is a **no-op** (`swipes` UNIQUE per item). `swipeLeft` → `status='passed'`+negative signal. Budget potential counts a clicked-but-unconfirmed item once.
- [ ] Implement actions per spec §886-887:
  - `swipe.ts`: `swipeRight(itemId)` / `swipeLeft(itemId)`; snapshot `compatibility_flag` at add. `revalidateTag(deck,cart)`.
  - `cart.ts`: `deleteFromCart(itemId)` (soft-archive `cart.removed_at`, status→`archived`, undo-able) feeding `learned_signals` reversal; `logBuyClick(itemId)` (writes `purchase_clicks` NULL, status→`purchased`, opens `product_url` client-side). `revalidateTag(cart,purchases,budget)`.
  - `purchases.ts`: `confirmPurchase(itemId, amountCents)` (status→`active`, write `budget_ledger`, resolve sibling pending clicks to FALSE), `didntBuy(itemId)` (→`archived`), `stillDeciding` (no-op). `revalidateTag(purchases,budget,outfits)`.
- [ ] **Verify** logic tests green.

### Task X2 — `/discover` deck + `<SwipeDeck/>`

**Files:** `app/discover/page.tsx`, `components/swipe-deck.tsx`, shadcn as needed

- [ ] `app/discover/page.tsx` (RSC): `getDeck()` first batch ordered `cohesion_score DESC` (shoes already excluded upstream). "Find more" button → `runDiscoveryNow()`. Empty state self-triggers discovery.
- [ ] `components/swipe-deck.tsx` (client island): drag (CSS/pointer or a tiny lib — no account) + keyboard ←/→ + on-screen buttons; right→`swipeRight` (optimistic), left→`swipeLeft`. Cards show **price** + splurge badge + `comparative_notes` + compatibility heads-up + stock chip (in-stock / sold-out / unknown→"check on site" when `last_verify_fail_soft`). Refill below ~5 cards.
- [ ] **Verify (browser, Part 10):** swipe right moves a card to cart; left passes; deck refills.
- [ ] **Commit:** `feat(app): discover screen 2 — swipe deck (right=cart, left=pass)`.

### Task X3 — `/cart` two lanes + `/purchases` resolution + budget header on money screens

**Files:** `app/cart/page.tsx`, `app/purchases/page.tsx`

- [ ] `app/cart/page.tsx` (RSC): active-cart lane (`status='cart'`) + pending-purchase lane (`status='purchased'`, `confirmed_purchased IS NULL`); subtotal = potential (cart+pending, counted once) labeled vs spent (`Σ budget_ledger`); per-size availability chips; delete (undo) on active lane; Buy → `logBuyClick` + open `product_url`.
- [ ] `app/purchases/page.tsx` (Screen 4): list pending items; "I bought it" (`confirmPurchase`, amount prefilled from `price_cents_at_click`), "Didn't buy it" (`didntBuy`), "Still deciding". Confirming flips to `active` → outfit-eligible (visible next `/outfits` generation).
- [ ] Render `<BudgetHeader/>` on discover/cart/purchases.
- [ ] **Verify (browser, Part 10):** buy-click moves item to pending lane (still visible); confirm → active, budget spent increments, item appears in a regenerated outfit.
- [ ] **Commit:** `feat(app): cart screen 3 (two lanes) + purchases screen 4 (buy->confirm->active)`.

---

## Part 9 — Settings / preferences (Screen 6) + nav finalization

> Outcome: `/settings` edits the `preferences` row + known/allowlist brand toggles + budget/band + climate + learning-rate preset; writes change config the next discovery/outfit run reads.

### Task ST1 — preferences actions + `/settings`

**Files:** `lib/actions/preferences.ts`, `app/settings/page.tsx`, shadcn `input`/`label`/`select`/`switch`/`slider` (`pnpm dlx shadcn@2.1.x add -y input label select switch slider`)

- [ ] `lib/actions/preferences.ts`: `savePreferences(form)` (styles/colors/fits/notes/budget/band/climate/learning-rate per spec §A/§C presets Gentle 0.10 / Balanced 0.20 / Responsive 0.35), `toggleAllowlist(brandId, on)` (the deliberate live-scrape authorization), `toggleKnown(brandId, on)`. `revalidateTag(prefs,deck)`.
- [ ] `app/settings/page.tsx`: the form + brand toggle list (allowlist + known) + budget/band + climate + learning preset + "changes apply on the next discovery run" copy.
- [ ] **Verify (browser, Part 10):** edit budget → budget header updates; toggle a tier-4 brand allowlist (informational locally).
- [ ] **Commit:** `feat(app): settings screen 6 — preferences, allowlist/known toggles, learning preset`.

---

## Part 10 — Final polish + browser verification

> Outcome: the `frontend-design` aesthetic (minimal / sleek / athletic-preppy, neutral-anchored) applied, then `agent-browser` loads EACH screen on the running `next dev`, interacts (upload, swipe, accept an outfit, buy→confirm), and screenshots to confirm real render + function.

### Task P1 — apply `frontend-design` aesthetic

**Files:** `app/globals.css`, `tailwind.config.ts`, `components/*`, screen components

- [ ] Invoke the **frontend-design** skill. Refine the neutral-anchored theme (the spec's palette: black/white/grey/navy/olive/tan/cream), typography, spacing, card/chip/deck styling, nav, budget header — minimal, sleek, athletic-preppy. Keep it cohesive across all six screens. No generic AI look.
- [ ] **Verify:** `pnpm build` succeeds (no type/lint errors); `pnpm -r test` green.

### Task P2 — full browser verification (agent-browser)

**Steps (must observe rendered output, not just assert code):**

- [ ] Start the app: `pnpm dev` (boots PG → migrates → seeds → `next dev` on `:3000`). Confirm "ready" + seeded.
- [ ] Invoke the **agent-browser** skill. Unlock at `/unlock` (passphrase `local`). Then for EACH screen:
  - `/outfits` (Home): screenshot; toggle Chicago↔Miami (regenerates); **accept an outfit** → confirm a wear logged.
  - `/wardrobe`: screenshot grouped grid; toggle group/sort; open an item detail; **tap a confirm chip**; **upload an image** at `/wardrobe/upload` → confirm a new item with inferred swatch.
  - `/discover`: screenshot deck; **swipe right** (→cart) and **left** (→pass); "find more".
  - `/cart`: screenshot two lanes; delete (undo); **Buy** → moves to pending lane.
  - `/purchases`: **"I bought it"** → confirm item flips active + budget spent increments.
  - `/settings`: screenshot; edit budget; toggle a brand.
- [ ] Capture a screenshot per screen + per key interaction. If any screen errors or renders empty, **fix and re-verify** (do not claim success without the screenshot evidence — per verification-before-completion).
- [ ] **Commit:** `chore(app): frontend-design polish + agent-browser verification of all screens`.

### Task P3 — finish the branch

- [ ] `pnpm -r test` green; `pnpm typecheck` green; `pnpm build` green; `pnpm dev` opens a fully-functional app with zero external accounts.
- [ ] Use **superpowers:finishing-a-development-branch** to decide merge/PR. Update README "Local dev (no accounts)" section: `cp .env.local.example .env.local` → `pnpm install` → `pnpm dev` → open `http://localhost:3000` → unlock with `local`.

---

## Cross-cutting notes & flagged gaps

- **Schema gap check (Task L1): NONE.** `items.*_image_url` are generic `TEXT`; local `/uploads`/`/placeholder` URLs fit. `recommendations`, `swipes`, `cart`, `purchase_clicks`, `budget_ledger`, `outfits`, `wear_log` all match the screens. No `0004` migration is expected — create one only if a concrete missing column surfaces during implementation, and flag it explicitly.
- **No background worker loop in `pnpm dev`.** The `jobs` queue rows are still written (parity + future-proofing), but `vision_catalog` / `discovery_run` handlers are invoked **inline** from their Server Actions so the local UX is synchronous. A real worker (`worker/src/index.ts` tick) would drain the same rows unchanged — the contract holds.
- **Offline test guarantee preserved.** `test/offline-setup.ts` blocks live network in tests. Scraper/weather tests use **committed fixtures** + injected fetch; the only live network is the opt-in `--smoke` discovery run and the runtime app itself (real Open-Meteo + real public Shopify), never CI.
- **Contract for later real-Claude swap:** every `item_attributes` write keeps `{value, confidence, source}`; vision still flows `vision_catalog` job → persistence transaction; only `lib/images.ts` (local extractor) is replaced by a Claude call + `worker/.env` `ANTHROPIC_API_KEY` later. Discovery PROPOSE + exists-gate (LLM/SerpApi) are deferred, not designed out — the allowlist scrape is the local candidate set.
- **Windows specifics:** UTF-8 `initdb` flags (`--encoding=UTF8 --locale=C`); fixed port 54329; absolute paths resolved from `import.meta.url`; no Docker anywhere; persistent `data/pgdata` never `rmSync`'d; `next dev` spawned with `shell:true`.
```