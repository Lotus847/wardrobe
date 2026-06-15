# Personal Wardrobe App — Design Doc

## Overview & Bottom Line

A single-user, $0/mo personal wardrobe app that does three things: **catalogs the clothes you own** from phone photos, **discovers new pieces** from lesser-known brands that fit your taste and provably exist + are in stock, and **builds daily head-to-toe outfits** from your closet. You make every final decision; the app advises and executes only the low-stakes lifecycle writes.

The architecture is a **local-first hybrid**: a stateless Next.js dashboard on Vercel Hobby (the UI + light writes) plus a **single local Node worker** on the user's Windows machine that owns every slow, rate-limited, anti-bot-sensitive, or refusal-prone job (vision, scraping, discovery, daily curation). The two halves never call each other directly — they rendezvous through one shared **Neon Postgres** database via a `jobs` queue table. Images live in **Vercel Blob**.

**Bottom line.** Recurring cost is **$0/mo** (Vercel Hobby + Neon free + Blob free); the only spend is one-time vision API (~$0.15–$1.30 to catalog ~40 items) plus pay-as-you-go Claude on user-triggered discovery runs. The foundation (schema + shared contracts), the **vision cataloging pipeline**, and the **daily outfit builder** are GREEN / low-risk and deliver value first; **discovery** and the **tiered stock scraper** are the riskier surfaces (anti-bot, brand hallucination) and are layered after, starting with a one-evening stock-verifier pilot. The accepted tradeoff: the worker runs only while the machine is on — explicitly fine for a personal tool, with a $5–7/mo always-on host as a documented, no-rewrite escape hatch.

---

## Goals & Non-Goals

### Goals

- **Catalog the owned closet** from 1–2 phone photos per garment, extracting structured, confidence-tagged attributes without ever fabricating brand/size.
- **Discover novel, real, in-stock pieces** from lesser-known/DTC brands that match taste anchors, pass a hard climate gate (Chicago-cold vs Miami-warm) and a $40–$180 price band, and cohere with the wardrobe being built — tracked against a ~$1000 build budget.
- **Curate 3–5 complete daily outfits** across gym / hangout / nice-dinner contexts, prioritizing cohesion over variety, gating hard on climate, rotating by wear frequency.
- **Keep the user in control**: approve/reject/confirm every state transition; the app never auto-checks-out and never lurches on a few noisy signals.
- **Stay free and license-compliant**: $0/mo recurring, strictly personal/non-commercial.

### Non-Goals (explicitly out of scope)

- **No automated checkout.** The app logs a buy-link click and asks the user to manually confirm "did you buy it?"; it never transacts.
- **No work/internship/formal wardrobe.** Scope is weekend/casual (gym, hangout, nice-dinner).
- **Shoes are not in the buying flow.** Shoes are catalogued and freely used in outfits, but discovery never produces shoe recommendations (enforced in code by `category != 'shoes'` at a single surfacing chokepoint, not a DB constraint, so scope can flip later by config). See §6 and the Discovery HARD GATES for the single-chokepoint enforcement and the release-blocker test.
- **No condition/wear-and-tear tracking.** Only wear *frequency* (`wear_count` / `last_worn_at`) is tracked, to drive rotation.
- **Single-user, non-commercial.** No accounts, no multi-tenant, no selling/sharing. A trivial passphrase-cookie gate, not real auth.

---

## User Profile & Constraints

- **One user.** Athletic/burly build, recently lost weight — standard sizing reads boxy, so the fit gate is calibrated toward "fitted-within-reason," avoiding boxy/oversized cuts.
- **Aesthetic:** minimal, sleek, clean lines, athletic-preppy; gym-involved lifestyle; not overdressed relative to friends. Neutral-anchored color palette.
- **Two climates:** home = Chicago (`chicago_cold`), school = Miami (`miami_warm`). This is a hard gate, not a preference.
- **Budget:** ~$1000 new-wardrobe build, ~$40–$180 per item, occasional premium splurge allowed but rare.
- **Operating constraints:** $0/mo recurring; runs on the user's own Windows machine via the documented wscript-VBS-wrapped Scheduled Task pattern (never a bare console-app task — that pops an empty terminal window); deliverables/secrets never on OneDrive.

---

## High-Level Architecture

A **local-first hybrid**. Vercel runs the thin, free, stateless UI and short request/response logic. The local Node worker owns all long/slow/sensitive work. They communicate only through Neon — the frontend writes intent to a `jobs` table; the worker polls, runs the work, and writes results back to the canonical domain tables, which the UI then reads.

```
                         ┌────────────────────────────────────────────┐
                         │  Neon Postgres (free, scale-to-zero)         │
                         │  • canonical schema (items, recommendations, │
                         │    jobs, vision_jobs, retailer_adapters …)   │
                         │  • the `jobs` table = the rendezvous queue   │
                         └───────────────▲───────────────▲─────────────┘
              pooled URL (Vercel)        │               │  direct/unpooled URL (worker)
        ┌────────────────────────────────┴──┐         ┌──┴──────────────────────────────┐
        │  Next.js on Vercel Hobby           │         │  LOCAL WORKER (Windows, Node 22) │
        │  • UI: wardrobe / discover / cart /│         │  • polls `jobs` every 5 min      │
        │    outfits / purchases / settings  │         │  • vision / stock / discovery /  │
        │  • Server Components (reads)        │         │    daily curation                │
        │  • Server Actions (light writes)   │         │  • writes results back to DB     │
        │  • ENQUEUES jobs (INSERT jobs row) │         │  Task Scheduler → wscript        │
        │  • issues Blob upload tokens       │         │  run-hidden.vbs (no popup)       │
        └────────────────┬───────────────────┘         └──────────────┬───────────────────┘
                 client uploads bytes direct                  downloads image bytes
                         ▼                                            ▼  for Claude vision
                   ┌──────────────────────────────────────────────────────┐
                   │  Vercel Blob (free; ~50–150MB for 40 items)            │
                   │  garment / back / tag images; URLs in DB               │
                   └──────────────────────────────────────────────────────┘
                                         │ outbound only (worker → external)
                                         ▼
                   Claude API (vision + LLM judge/candidates) · retailer sites
                   (tiered scrape) · SerpApi/Serper (resolve only) · Open-Meteo/NWS
```

**Why this split.** Everything the frontend does is short and synchronous (read the closet, render the deck, record a swipe, log a wear). Everything slow, anti-bot-sensitive, rate-limited, or refusal-prone (Claude vision) is pushed to the worker — the only component that holds long-lived state, retries with backoff, and respects polite poll intervals. Vercel cannot run the worker: Hobby cron fires at most once/day and functions cap at 60s, fatal for a paginating, rate-limited scraper. The worker has no public address (home machine, often asleep, behind NAT), so a **pull-based DB queue** is the only reliable seam — it tolerates the machine being offline (jobs wait), needs zero inbound networking, and reuses the single shared Neon URL both halves already hold.

---

## Data Model

The canonical PostgreSQL schema (Postgres 15+, Neon) is the **single source of truth for every subsystem** — no subsystem redefines it. One `items` table spans the full lifecycle (owned → recommended → cart → purchased → active); `items.status` is the sole discriminator. Prices live on `recommendations`, never on owned items. Run top-to-bottom; FK order is respected.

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

One **operational addition** outside the domain schema — the `jobs` queue that is the sole frontend↔worker seam — is defined in the Infrastructure section, since it is plumbing, not domain data.

---

## Shared Contracts (The Spine)

Every subsystem references these normative contracts and never redefines them.

### 1. Item Lifecycle State Machine

A single `items` row is the source of truth across all statuses; `items.status` is the only discriminator. Two provenance lineages share the table: **owned** (`is_recommendation = FALSE`, created by vision) and **recommendation** (`is_recommendation = TRUE`, created by discovery). An owned item never reaches `active` — `active` is exclusively a recommendation-lineage status (see `chk_rec_linkage`); owned items retire directly to `archived`.

```
OWNED LINEAGE:
  (vision catalog) ──> owned ──(retire)──> archived

RECOMMENDATION LINEAGE:
  (discovery surfaces) ──> recommended
       │                       │
   swipe left              swipe right
       ▼                       ▼
     passed                  cart ──(delete from cart)──> archived
                               │
                        click buy link
                               │  (purchase_clicks row, confirmed_purchased = NULL)
                               ▼
                          purchased  ── user confirms NOT bought ──> archived
                               │  (stays visible in cart's "pending purchase" lane)
                    user confirms bought (confirmed_purchased = TRUE)
                               ▼
                           active   (merged into wardrobe; outfit-eligible)
```

| Transition | Trigger | Side effects |
|---|---|---|
| → `owned` | Vision finishes cataloging an uploaded item | Sets `cataloged_at`; writes `item_attributes` |
| → `recommended` | Discovery surfaces a verified candidate | Requires a `recommendations` row; sets `surfaced_at` |
| `recommended` → `passed` | Left swipe | Writes `swipes`; feeds `learned_signals` (negative) |
| `recommended` → `cart` | Right swipe (no extra confirm) | Writes `swipes` + `cart`; sets `added_to_cart_at`; emits compatibility flag; feeds `learned_signals` (positive) |
| `cart` → `archived` | User deletes from cart | Sets `cart.removed_at`, `archived_at`; feeds `learned_signals` directly (cart-delete reversal — see §Learning) |
| `cart` → `purchased` | User clicks the buy link | Writes `purchase_clicks` (`confirmed_purchased = NULL`); item **stays visible** in the cart's "pending purchase" lane until confirmed (see Frontend Screen 3/4) |
| `purchased` → `active` | User confirms bought (`= TRUE`) | Sets `purchased_confirmed_at`; writes `budget_ledger`; item becomes outfit-eligible |
| `purchased` → `archived` | User confirms NOT bought | `confirmed_purchased = FALSE`; `archived_at`; feeds `learned_signals` directly (not-bought reversal — see §Learning) |
| `owned`/`active` → `archived` | User retires an item | `archived_at` (soft-delete; condition NOT tracked) |

**Outfit eligibility** = `status IN ('owned','active')`. Shoes/hats/accessories are eligible here even though shoes are excluded from the buying flow.

### 2. Per-Attribute `{value, confidence, source}` Schema

Vision emits, and all downstream consumers read, every catalogued attribute as a triple, backed by `item_attributes` (canonical) and mirrored into resolved `items.*` columns.

```jsonc
{
  "attr_name": "size",          // category|dominant_color|secondary_color|pattern|style|fit|material|brand|size
  "value": "M" | null,           // null when not inferable — NEVER fabricate
  "confidence": "high" | "medium" | "low",
  "source": "garment_photo" | "tag_photo" | "inferred" | "user_edited" | "retailer"
}
```

**Vision confidence baseline:**

| Attribute | From garment photo | Authoritative source |
|---|---|---|
| category / dominant color / pattern | HIGH | garment_photo |
| style / fit | MEDIUM (interpretive) | garment_photo |
| material | LOW–MED | tag_photo (OCR) |
| **brand** | LOW (null unless logo in frame) | **tag_photo (OCR)** |
| **size** | **NOT inferable** → null | **tag_photo (OCR)** |

**Hard rules:**
- Never emit a garment-only brand/size as a filled value. Return `value=null`, `confidence='low'`, plus a "scan the tag" prompt. A fabricated `M` is worse than useless.
- UI auto-settles `confidence='high'`; surfaces `medium`/`low` as editable "confirm?" chips (`needs_confirmation = TRUE`). A user edit rewrites the triple with `source='user_edited'` (authoritative thereafter).
- Photo 2 (interior tag) is OCR'd as **authoritative** for brand + material + size; it overrides garment guesses.

**Vision operational contract:** Claude via structured outputs (`output_config.format`). Default model `claude-haiku-4-5`; escalate to `claude-opus-4-8` for accuracy. The `effort` parameter is **NOT** sent on Haiku calls — `effort` is supported only on `claude-opus-4-8` (the accuracy-escalation / config-flag path) and would 400 on Haiku. Haiku calls use adaptive thinking with **no `effort` field**; only the `claude-opus-4-8` escalation path sets `output_config.effort`. Optional Batches API (50% off) for bulk catalog. Downsample images to ~1092–1568px long edge. Steer to garment-only / flat-lay shots. Cost to catalog ~40 items once: ~$0.15 (Haiku) to ~$1.30 (Opus full-res). Tracked in `vision_jobs`. (A request-builder test asserts the request omits `effort` whenever `model == 'claude-haiku-4-5'` — see Cross-Cutting §Testing.)

### 3. Scraper Tier Taxonomy + RetailerAdapter Interface

Stock verification is **tiered, not universal**. A curated brand **allowlist** is mandatory and is set only by a deliberate user/settings action — never auto-expanded by the discovery pipeline.

| Tier | Mechanism | Yields |
|---|---|---|
| `tier1_shopify_json` | `/collections/all/products.json?limit=250` → `variants[].option1`=size + `available` bool. Real browser UA required. Use the COLLECTION feed (not `/products/{handle}.json`, which omits `available`). | per-size in-stock boolean |
| `tier2_jsonld` | Fetch PDP HTML → parse `<script type=application/ld+json>` `ProductGroup.hasVariant[].offers.availability`. Match the SHORT enum `InStock`/`OutOfStock`, not the full schema.org URI. | per-size boolean |
| `tier2_embedded_state` | J.Crew-style: GET PDP with FULL browser headers (sec-ch-ua, Sec-Fetch-\*, Upgrade-Insecure-Requests, cookie `AKA_A2=A`) → a `{color,size}` is SOLD OUT iff its `COLORCODE-SIZE` key is in `outOfStockSkus`. | per-size boolean |
| `tier4_manual` | Hard anti-bot (Lululemon, A&F, Uniqlo, Buck Mason, Bonobos). Do NOT automate — present one-click deep link; user eyeballs stock. | always `unknown` |

**RetailerAdapter interface:**
```
input:  { product_url | product_handle, retailer_adapter_id }
output: { size: string, stock: 'in_stock' | 'sold_out' | 'unknown' }[]   // per size
```
- **Must fail soft**: on any error, return last-known cached verdict (or `unknown`), never crash. Increment `retailer_adapters.consecutive_failures`.
- Adding a retailer = inserting a `retailer_adapters` row (config in `config` JSONB) — **not** a code rewrite.
- **Allowlist is deliberate, never auto.** The scraper refuses to live-fetch any brand where `brands.is_allowlisted = FALSE`; such brands surface as Tier-4 manual (`unknown` + deep link) regardless of any working feed the exists-gate detected.
- **ToS/legal hygiene:** low poll rate (`min_poll_interval_seconds`), honor robots.txt, no auth-bypass, personal/non-commercial only, never redistribute copied descriptions/images. All third-party fetches — retailer product surfaces AND the discovery listicle/exists-gate fetches — route through the shared polite-fetch layer (`fetcher.ts` + robots/poll-guard primitives); see §Polite-fetch layer.
- **Dropped entirely:** affiliate feeds, Google Content/Merchant API, Google Programmable Search.
- SerpApi/Serper used ONLY to RESOLVE a known candidate brand's homepage/product URL, never to find novelty.

### 4. Cohesion Scoring Contract (reused by discovery AND outfit builder)

A single engine, called in two places. Its **Stage-1 input contract scores a SET of items as a palette** — this shape covers both call sites:
- **Discovery** passes `[candidate + relevant wardrobe anchors]` (the candidate plus the wardrobe pieces it would sit beside).
- **Outfit builder** passes the full slot-map (the n-item palette of filled slots).

The engine has no separate "single-candidate" entry point; both callers hand it a set, and this is pinned in the Phase-0 unit tests so Phase 2 reuses it with no signature change. Two stages:

**Stage 1 — Rule-based feature set (deterministic, cheap):**
- **Color theory:** `dominant_color_hex` → HSV. Neutral-anchored (the aesthetic is minimal); reward neutral anchors; score analogous (~30°) / complementary (~180°) relationships, including the 350°↔10° wrap.
- **Hard gates (boolean, must pass before scoring):** Fit gate (fitted-within-reason; reject boxy mismatch given the build), Formality gate (`formality_rank` consistency, 1=gym … 5=nice_dinner), Climate gate (see §5).
- Output: `cohesion_score` ∈ [0,1] (`NUMERIC(5,4)`).

**Stage 2 — LLM-judge final ranker:**
```
input:  top ~15 candidates (by stage-1 score) + taste anchors + learned_signals
output: ranked order + per-item rationale notes
```
- Discovery: writes `recommendations.cohesion_score` + `llm_judge_rank`.
- Outfit builder: writes `outfits.cohesion_score` + `llm_judge_notes`.
- **Prioritize cohesion over variety.** Compatibility flagging (`compatibility_count` / `compatibility_flag`) is a heads-up, never a block.

### 5. Climate / Location Model + Price-Tier Band

- `climate_zone` ENUM(`chicago_cold`,`miami_warm`,`all_climate`). Home = Chicago, school = Miami (`preferences.home_climate` / `school_climate`).
- **HARD climate gate** (discovery + outfit assembly): an item only enters a set/recommendation whose `climate_zone` matches the target OR is `all_climate`. Heavy outerwear is never surfaced for Miami-warm, etc. Weather feed (Open-Meteo / NWS, free) informs the target zone.
- **Price-tier band** (discovery only; prices never shown for owned): per-item ~$40–$180 (`price_band_low_cents`=4000, `price_band_high_cents`=18000); `recommendations.passed_price_band` gates surfacing. Total build budget ~$1000 (`total_budget_cents`=100000) tracked via `budget_ledger`. Premium pieces (`is_premium`) allowed but surfaced sparingly (premium quota defined in the Discovery HARD GATES step).

### 6. Category Taxonomy + Outfit Slot Model

- **Categories** (`item_category`): `tops`, `bottoms`, `outerwear`, `shoes`, `hats`, `accessories`.
- **Outfit slots** (`outfit_slot`): a head-to-toe slot map — `top`, `bottom`, `outerwear` (optional, climate-driven), `shoes`, `hat` (optional), `accessory` (optional). Exactly one item per filled slot.
- **Buying-flow scope:** shoes/hats/accessories are catalogued and worn; **shoes are NOT in the buying flow** — discovery excludes `category = 'shoes'` at a single chokepoint (the surfacing gate), enforced in code, not by a DB constraint, so scope can flip later by config. A NULL-category candidate is treated as non-surfaceable until categorized (never reaches the deck). A release-blocker test feeds both a shoe-category and a NULL-category candidate through PROPOSE→SURFACE and asserts no `recommended` shoe item is ever produced (see Cross-Cutting §Testing). The outfit builder freely uses owned/active shoes.
- Daily curation produces ~3–5 outfits/day across gym / hangout / nice_dinner; accept logs a wear event (`wear_log` + `wear_log_items`, increments `items.wear_count`); both accept and reject feed `learned_signals`. Wear FREQUENCY tracked; condition NOT.

---

## Subsystem: Vision Cataloging Pipeline

Turns 1–2 uploaded photos of a single garment into one `items` row (`status='owned'`) plus a full set of `item_attributes` triples, via a single Claude vision call returning a structured-output JSON object. This is the **owned lineage** entry point of the state machine (Spine §1) — the only producer of `is_recommendation = FALSE` rows.

### Scope, inputs, outputs

**In scope:** all six categories (shoes/hats/accessories catalogued identically to apparel; the shoe *buying* exclusion is enforced in discovery, not here).

**Inputs per item:**
- **Photo 1 — garment (required):** flat-lay or on-hanger. Interpretive source: type, color(s), pattern, style, fit, material (low).
- **Photo 2 — interior care/size tag (optional, strongly prompted):** OCR'd as **authoritative** for `brand`, `material`, `size`. Without it, brand/size stay permanently `null` (never fabricated).
- Optional **back image** — treated like photo 1 (interpretive only).

**Output:** exactly one `items` row + N `item_attributes` rows + one `vision_jobs` audit row.

### Where it runs

The **local Node worker** (wscript-VBS Scheduled Task), not a Vercel function — paginating/rate-limited Claude calls exceed the Hobby 60s cap. Uses the official `@anthropic-ai/sdk` against the same Neon connection string. The Next.js app only enqueues jobs (Blob upload → `items` row pre-catalog → `jobs` row of type `vision_catalog`) and renders results.

### The single Claude call

One `messages.parse()` (or `messages.create()` with `output_config.format`) carrying **both images plus the prompt**, returning a structured object. **Never** a second call for the tag.

- **Default:** `claude-haiku-4-5` — cheap, fast, sufficient for catalog extraction. Adaptive thinking on; **no `effort` field** (unsupported on Haiku — would 400).
- **Accuracy escalation:** `claude-opus-4-8`, per-job (hard-to-read tags, ambiguous patterns, user "re-run with high accuracy"). This is the only path that sets `output_config.effort` (low–medium).
- **Bulk (initial import):** the async Batches API (50% off) for the initial ~40-item import. See **Async batch lifecycle** below — the synchronous single call above is used for interactive, one-at-a-time catalogs; only bulk import uses Batches.
- **Cost envelope (~40 items, once):** ~$0.15 Haiku to ~$1.30 Opus full-res. Tracked per job (`input_tokens`, `output_tokens`, `model`, `used_batch_api`).

**Structured-output schema** returns one entry per attribute, each a `{value, confidence, source}` triple matching `item_attributes`, with `additionalProperties:false` mandatory on every object, `enum` constraints on category (the six-value taxonomy) and confidence, and `source ∈ {garment_photo, tag_photo, inferred}` (model never emits `user_edited`/`retailer`). String constraints like `pattern`/`minLength` are NOT supported in structured outputs, so the `#RRGGBB` color shape is regex-validated **in the worker after parse**. The schema is frozen/versioned in code so it stays in the 24h compile cache.

**System prompt** (frozen constant, cache-friendly) encodes: per-attribute authority + confidence baseline; the HARD RULE ("Never guess brand or size from the garment photo … return `value: null`, `confidence: "low"`, `source: "inferred"` … a fabricated size is worse than a null"); steering away from people ("describe only the garment … if a person is visible, set `people_present: true` and still describe the garment"); color as `#RRGGBB`; category constrained to the six-value taxonomy. Adaptive thinking on (no `effort` on Haiku).

### Async batch lifecycle (bulk initial import only)

The worker tick is bounded to ≤4 minutes and is one-shot/exit-0; the Batches API is asynchronous ("most batches complete within 1 hour, maximum 24 hours"), so a single tick cannot block on a batch. Bulk vision cataloging is therefore a **multi-tick** job:

1. **Submit tick.** A `vision_catalog` job whose payload flags it as a bulk batch submits the Batches request, records the returned batch id on `vision_jobs.batch_id` (with `vision_jobs.status='batch_awaiting'`, `used_batch_api=TRUE`), then re-enqueues itself as a delayed poll job (`jobs.run_after = now() + a few min`) and exits. The submit tick never waits for results.
2. **Poll ticks.** Subsequent ticks retrieve batch status. While `processing_status != 'ended'`, the job re-enqueues with a fresh `run_after` delay and exits (it does not consume a retry — polling is expected, not a failure).
3. **Ingest tick.** When `processing_status == 'ended'`, the worker streams the per-item results and runs the normal persistence transaction (below) for each, sets each `vision_jobs.status='done'`, and marks the parent batch job `done`.

Interactive single-item catalogs use the synchronous path (one `messages.parse()` per tick) and never touch this lifecycle. A test exercises the multi-tick submit → poll → ingest path against recorded batch fixtures (see Cross-Cutting §Testing).

### People-ID refusal & worn/selfie handling

- **Prevention:** upload UI copy + system prompt steer to flat-lay/hanger and forbid describing people.
- **Detection + recovery:** the worker **checks `stop_reason` before reading `content`** (a refusal is HTTP 200, not an exception; reading `content[0]` blindly throws). On `stop_reason: "refusal"`: set BOTH `vision_jobs.status='failed'` AND mark the `jobs` row `failed` with no requeue (set `attempts = max_attempts` so the queue cannot retry it — a refusal is content-driven, not transient), surface a non-blocking reshoot banner, do **not** discard the item, do **not** use any model fallback. (A test asserts a refusal terminates the job without consuming a retry — see Cross-Cutting §Testing.)
- **Soft case (`people_present: true`, no refusal):** job succeeds, attributes persist, job flagged (`error='people_present_warning'`, status `done`), one nudge to reshoot.

### Image preparation

Downsample to ~1092–1568px long edge **client-side** (canvas resize) before upload, so full-res phone photos never hit Blob or the API. Worker re-checks dimensions and downscales server-side as a safety net. Images are passed to Claude by **Blob URL** (`{type:"image", source:{type:"url", url: blobUrl}}`); the `source:{type:'url'}` fetch requires a publicly fetchable URL at call time, so the worker mints a short-lived signed URL per call for tag images (see Hosting §Vercel Blob) and falls back to base64 on URL-fetch failure. The high-res 2576px ceiling is deliberately unused; clothing type/color/pattern and tag OCR don't need it.

### Persistence & lifecycle transition (one transaction, the `→ owned` transition)

1. **Upsert `item_attributes`** (UNIQUE `(item_id, attr_name)`), each carrying `value`, `confidence`, `source`, `vision_model`, trimmed `raw_json`, `needs_confirmation`. **Never overwrite a `source='user_edited'` row** (skip those in `ON CONFLICT`).
2. **Set `needs_confirmation`** = `(confidence IN ('medium','low') AND source <> 'user_edited')` — the single rule driving auto-settle-vs-chip.
3. **Mirror resolved values into `items.*`** for fast query + cohesion — only HIGH-confidence (auto-settled) or `user_edited` immediately; med/low mirrored on user confirmation.
4. **Brand resolution:** resolve/create a `brands` row by case-insensitive name, `discovery_source='owned_inventory'`; allowlisting stays a user/discovery decision.
5. **Climate/formality defaults:** `climate_zone` defaults to `all_climate`; `formality_rank` left NULL for vision (the outfit builder/preferences own formality).
6. **`vision_jobs`** → `done`, `completed_at`, token counts, `garment_processed=TRUE`, `tag_processed=(tag present)`.
7. **`items.cataloged_at = now()`** — completes the transition; the item is outfit-eligible.

### UI consequence & edge cases

Driven entirely by `needs_confirmation`: HIGH fields auto-settle; MEDIUM/LOW render as editable "confirm?" chips (a tap rewrites to `source='user_edited'`); NULL brand/size with no tag → a **"Scan the tag"** prompt (never a chip inviting a guess). Refusals, absent/unreadable tags, `max_tokens`, malformed output, bad color hex, out-of-taxonomy category, rate limits/5xx (SDK auto-retry), worker offline, and duplicate processing (atomic `pending→running` claim) all fail soft per the table in the worker section.

---

## Subsystem: Tiered Stock-Verification & Product Scraper

The **only** code path that touches a third-party **retailer product** surface. It (1) returns a **per-size `stock_status`** using the cheapest adapter tier the retailer supports, and (2) optionally hydrates `recommendations.title`, `price_cents`, `product_handle`, and the size set from the same fetch. Runs **inside the local worker**, never a Vercel function. Makes **no LLM calls** — pure HTTP + parsing. (Discovery's editorial listicle fetches and brand-homepage/PDP exists-gate fetches are *also* third-party fetches, but of editorial/homepage surfaces, not retailer product feeds; they share this subsystem's polite-fetch layer — see §Polite-fetch layer — without being part of the adapter/verification machinery.)

### Non-negotiables

- **Tiered, not universal** (capability is `retailer_adapters.tier`); **allowlist mandatory** (only `brands.is_allowlisted = TRUE`, set deliberately by the user — never auto-set by discovery).
- **Fail soft, always** — any error returns last-known cache, else `unknown`; never crashes; increments `consecutive_failures`.
- **Verify BEFORE surfacing** — no `recommendations` row reaches the deck until a fresh verification has run; cart items are periodically re-verified. Tier 4 is the documented exception (surfaces `unknown` + manual deep-link).
- **ToS hygiene** per Spine §3, enforced through the shared polite-fetch layer.

### Module map (`worker/src/scraper/`)

`registry.ts` (loads enabled adapters, maps `tier` → impl class, short-TTL cache), `adapters/tier1-shopify.ts`, `adapters/tier2-jsonld.ts`, `adapters/tier2-embedded-jcrew.ts`, `adapters/tier4-manual.ts`, `fetcher.ts` (the shared polite-fetch layer — header injection, real-UA, timeout, bounded retry, conditional GET, in-memory + DB-backed `StockCache`), `poll-guard.ts` (enforces `min_poll_interval_seconds` + robots.txt *before* any network call), `verify-queue.ts` (per-host serialization with jitter), `service.ts` (public façade: `verifyRecommendation`, `verifyForDiscovery`, `recheckCart`).

### Polite-fetch layer (shared)

`fetcher.ts` + `poll-guard.ts` are the **single shared polite-fetch primitive** for every outbound third-party fetch in the system — retailer adapters, the discovery `ListicleScraper` (editorial articles), and the discovery EXISTS-GATE (brand homepage `<title>`/`<h1>` and PDP fetches). All of them honor robots.txt, send a real browser UA, obey a low poll rate, and fail soft. The scraper subsystem owns the adapter/verification logic; discovery imports the polite-fetch primitive for its editorial and homepage/PDP fetches so those surfaces are equally compliant. ToS/robots tests cover the listicle and exists-gate fetch paths, not just the adapters (see Cross-Cutting §Testing).

### Adapter contract (TypeScript)

```ts
type StockStatus = 'in_stock' | 'sold_out' | 'unknown';
interface SizeVerdict { size: string; variant_id?: string; stock: StockStatus; }
interface ProductFacts { title?: string; price_cents?: number; currency?: string; product_handle?: string; }
interface VerifyResult {
  tier: ScraperTier; sizes: SizeVerdict[]; facts?: ProductFacts;
  manual_link?: string;            // tier4 only
  fail_soft: boolean;              // TRUE if cache/unknown returned due to error
  source: 'live' | 'cache' | 'manual';
}
interface RetailerAdapter {
  readonly tier: ScraperTier;
  /** MUST fail soft: never throws. Catches all, logs, increments consecutive_failures,
   *  returns cached-or-unknown. */
  verify(input: VerifyInput): Promise<VerifyResult>;
}
```

Failure semantics are in the return type, not exceptions; `service.ts` wraps every call in a belt-and-suspenders try/catch. Failures increment `consecutive_failures` on two paths only: network/HTTP error and structural parse miss (feed present but expected key absent). A clean 200 with a legitimately sold-out/disabled product **resets** failures to 0.

### Config format (validated by Zod at load; invalid config disables the adapter, never crashes)

`tier1_shopify_json`: `collection_path` (`/collections/all/products.json`), `page_limit` (250), `handle_js_template` (`/products/{handle}.js` fallback), `size_option_index` (1), mandatory real-browser `User-Agent`. `tier2_jsonld`: `pdp_url_template`, `jsonld_type` (`ProductGroup`), `variant_path` (`hasVariant`), `availability_path` (`offers.availability`), `instock_token`/`soldout_token` (short enum), `size_property`, UA + Accept headers. `tier2_embedded_state`: `state_marker` (`outOfStockSkus`), `sku_key_template` (`{colorcode}-{size}`), full browser header set + cookie `AKA_A2=A` (soft Akamai nudge, NOT auth). `tier4_manual`: `deep_link_template` only.

### Tier specifics

- **Tier 1:** collection feed is canonical (`available` present); `/products/{handle}.json` returns `available=null` and is explicitly NOT used for availability; `/products/{handle}.js` is the single-product path for cart re-checks. Reference brands: Aimé Leon Dore, Todd Snyder, Allbirds, Taylor Stitch, UntuckIt.
- **Tier 2 JSON-LD:** select `@type === ProductGroup` (handle `@graph`/array wrappers); match the **short** `InStock`/`OutOfStock` (accept URI form by suffix); unknown → per-size `unknown`, fail soft. Reference: Vuori.
- **Tier 2 embedded (J.Crew):** a `{color,size}` is `sold_out` iff its `COLORCODE-SIZE` key ∈ `outOfStockSkus`. Its own adapter class (exclusion set, not per-variant availability).
- **Tier 4 manual:** never fetches; returns `unknown` + deep link. Brands: Lululemon, A&F, Uniqlo, Buck Mason, Bonobos — a solo dev cannot win the anti-bot arms race.

### Data flow

1. **Verify-before-surface (discovery):** discovery has a verified candidate on an allowlisted brand with a `retailer_adapter_id` → `verifyForDiscovery` → queue → poll-guard → adapter. Service writes `recommendation_sizes` (one per verdict, `tier_used`, `checked_at`), then computes the recommendation-level rollup via a **single stored, deterministic function** `rollupStockStatus(recommendation_id) → {stock_status, tier_used, last_verify_fail_soft}`:
   - `in_stock` if any size is in stock; `sold_out` if all known sizes are sold out; else `unknown`.
   - `recommendations.tier_used` = the tier that produced the verdict (max tier consulted across sizes).
   - `recommendations.last_verify_fail_soft` = TRUE iff this verification returned cache/`unknown` because of an error (i.e. any contributing `VerifyResult.fail_soft`). This lets the UI distinguish a *real* `unknown` (Tier-4 manual, or a clean feed with no stock signal) from a *fail-soft* `unknown` (scrape failed) at the recommendation level — `recommendation_sizes.tier_used` carries the per-row detail.
   - The function is tested against fixtures including all-unknown, mixed in/out, and fail-soft cases (see Cross-Cutting §Testing).
   `facts` hydration never overwrites a user edit. **Surfacing gate:** flip `status → recommended` only if `stock_status IN ('in_stock','unknown')` and the user's known size isn't specifically `sold_out`. All-sizes-sold-out is **not** surfaced; `unknown` (incl. all Tier 4) **is** surfaced with the manual CTA.
2. **Stay-in-cart re-verification:** `recheckCart()` re-verifies cart items older than the adapter interval; on flip to `sold_out` the row stays in cart (user owns the cart) but the UI shows a "now sold out" flag.
3. **Rate-gating & robots:** poll-guard short-circuits before any socket if within interval (returns cache); stamps `last_polled_at` immediately (claim-before-fetch); robots.txt cached per host per run; a disallow → `unknown`/cache with **no** failure increment (a clean outcome).

### Error handling, allowlist seed, decisions

403/429/5xx → fail soft + backoff `min_poll_interval × 2^min(failures,4)`; at `consecutive_failures ≥ 5` auto-disable with a "retier to tier4_manual" log. Pagination cap (20 pages). Currency normalization to integer `price_cents`. The initial allowlist is the verified seed set (Resolved Open Item B). **Decisions:** Tier 1 availability = collection feed; `unknown` is surfaceable, only all-sold-out blocks; auto-disable on sustained failure; one color per recommendation row; cart never auto-removed on sold-out; no LLM calls here.

---

## Subsystem: New-Brand Discovery & Recommendation Engine

Produces the **swipe deck**: a ranked stream of `recommendations`-backed `items` (`status='recommended'`) the user has likely never seen, that fit taste anchors, pass the hard climate gate and the $40–$180 band, **provably exist and are in stock in the user's size**, and cohere with the wardrobe being built — all tracked against the ~$1000 budget. A **local worker** subsystem; the only place LLM calls, SerpApi/Serper calls, and scraping happen.

**Hard scope rules:** shoes excluded at the single surfacing chokepoint (`category != 'shoes'`; NULL category treated as non-surfaceable until categorized); **novelty must NOT come from shopping search** — candidates come only from (a) LLM proposals seeded on taste anchors and (b) scraped editorial "brands like {anchor}" listicles; SerpApi/Serper is used **only to resolve** a named candidate's URLs. No brand surfaces until it passes the anti-hallucination exists-gate. All third-party fetches in this subsystem (listicles, homepage/PDP exists-gate probes) go through the shared polite-fetch layer (Scraper §Polite-fetch layer). Prices shown here and only here.

### Staged funnel

```
PROPOSE → EXISTS-GATE → HARD GATES → STOCK VERIFY → COHESION → SURFACE
(brands)  (brands)      (recs)        (rec_sizes)    (recs)     (items.status='recommended')
```
Each stage is idempotent and persists output so a run resumes after the machine sleeps.

**PROPOSE** (`brand_discovery_source`): Sub-strategy A — one Claude structured-output call (`claude-opus-4-8`, adaptive thinking, `effort` set since this is the Opus path) returns `{name, rationale, est_price_tier, est_climate_fit}[]`, steered to lesser-known/DTC brands adjacent to anchors, excluding the known set and anchors themselves. The model **will** still hallucinate plausible fakes — expected, which is why the exists-gate is mandatory. Sub-strategy B — `ListicleScraper` fetches editorial articles (through the shared polite-fetch layer, honoring robots.txt + poll rate) and extracts brand-name candidates (proper-noun n-grams near "brands"/"labels"/"alternatives"), retaining `source_url` in `brands.notes`. **UNION then MINUS** by case-folded name against `is_known = TRUE` and anchor brands.

**EXISTS-GATE** (anti-hallucination, the load-bearing safeguard): for each candidate, the **only** sanctioned SerpApi/Serper use. All live fetches here route through the shared polite-fetch layer (robots.txt, real-UA, low rate, fail-soft). (1) Resolve a real homepage (reject marketplaces — need the DTC surface), live-fetch 200 + brand-name in `<title>`/`<h1>` → set `homepage_verified_at`. (2) Resolve + live-fetch a product PDP (200 + price/add-to-cart/JSON-LD `Product`) → set `sample_product_verified_at` and the seed `recommendations.product_url`. A brand is discovery-eligible only when both timestamps are non-NULL (the `idx_brands_discovery_eligible` predicate). Fakes fail and are dropped; parked/marketplace results rejected; retries capped then quarantined to save Serper quota; results cached on the `brands` row. It **records** a candidate `retailer_adapter_id` and a `detected_tier` (probe `/collections/all/products.json?limit=1` for Shopify → `tier1_shopify_json`) — but it **does NOT set `is_allowlisted`**. Allowlisting remains a deliberate user/settings action (Screen 5 toggle); a brand with a working feed but `is_allowlisted = FALSE` is surfaced as Tier-4 manual (`unknown` + deep link), never live-scraped. (A test asserts a freshly-resolved brand with a working Shopify feed but `is_allowlisted=FALSE` is surfaced as `unknown`/manual, never live-scraped — see Cross-Cutting §Testing.)

**HARD GATES** (`PriceClimateGate`, per candidate product, at the single surfacing chokepoint): (1) drop `category = 'shoes'` and treat NULL category as non-surfaceable until categorized; (2) numeric price band sets `passed_price_band`; (3) hard Chicago/Miami climate gate sets `passed_climate_gate` (heavy outerwear/wool/flannel → `chicago_cold`; linen/lightweight → `miami_warm`; most tops/denim → `all_climate`; ambiguous → `all_climate` so it surfaces in both); (4) **premium quota**, defined concretely: a piece is `is_premium = TRUE` iff `price_cents > preferences.price_band_high_cents` **OR** its brand is seeded/flagged premium (`brands.is_premium = TRUE`). Premium pieces bypass only the upper price bound, never the lower. At most **1 premium per 10 standard** surfaced in a run (N=10), and **0 premium** when `BudgetTracker.remainingCents()` is below a configurable threshold (`PREMIUM_BUDGET_FLOOR_CENTS`, default 15000 ≈ one ceiling-priced item). The `targetZone` per run comes from the weather feed against the location model, or both zones run on rotation. A passing product becomes a `recommendations` row + new `items` row (staged, not yet `recommended`). (The premium quota — N=10, the budget floor, and the `is_premium` assignment rule — is in the budget-math test matrix at the boundary; see Cross-Cutting §Testing.)

**STOCK VERIFY:** invokes the shared `RetailerAdapter` tiers for per-size stock (writes `recommendation_sizes`, then the rollup function writes `recommendations.stock_status`/`stock_checked_at`/`tier_used`/`last_verify_fail_soft`). A non-allowlisted brand is never live-scraped here regardless of `detected_tier` — it is surfaced as Tier-4 manual `unknown`. **Size relevance:** a candidate whose only-known-good size is sold out is **deprioritized**, not hard-dropped (size guidance is soft). Fail-soft per Spine §3.

**COHESION** (reuses the shared engine, Spine §4): Stage-1 rule prefilter scores each candidate as a palette of `[candidate + relevant wardrobe anchors]` (color theory + fit/formality/climate hard gates), with a bonus for in-stock-confirmed candidates and those filling a wardrobe gap; Stage-2 LLM judge ranks the top ~15 (writes `cohesion_score`, `llm_judge_rank`, folds rationale into `comparative_notes`), instructed to **prioritize cohesion over variety**. Lower-ranked survivors stay unsurfaced as a backlog.

**SURFACE:** the single chokepoint that flips `items.status → recommended`. `ComparativeAnalyzer` writes `comparative_notes` (vs the other candidates in its slot, and vs the wardrobe — always showing price), `compatibility_count`/`compatibility_flag` (heads-up at threshold ~2, mirrored to `cart.compatibility_flag`, never a block). `BudgetTracker.remainingCents() = total_budget_cents − (budget_ledger + pending cart)` drives the premium quota and biases the deck toward essentials as budget shrinks (informational; debited for real only on `purchased → active`). This gate is the lone place where the shoe/NULL-category exclusion is enforced — no `recommended` shoe item is ever produced (release-blocker test, Cross-Cutting §Testing). The `items` row flips to `recommended` + `surfaced_at`. The deck is read by the UI ordered by `llm_judge_rank` then `cohesion_score DESC`.

**Edge cases:** hallucinated fakes dropped by the gate; dead/parked homepage retried→quarantined; all-out-of-band brand kept for future runs; non-allowlisted-but-resolvable brand surfaces `unknown` + deep link below confirmed peers; tier4 surfaces `unknown` + deep link below confirmed peers; marketplace resolution rejected; mid-build known-brand edits MINUS on next run and archive unswiped recs; budget exhaustion → premium quota 0; Serper quota hit → pause new resolutions; machine sleep → resume from first incomplete stage; duplicate products de-duped by `product_url`/`product_handle`.

---

## Subsystem: Daily Outfit Builder & Curation

The lowest-risk piece — pure software over the user's **own closed catalog** (no scraping, no anti-bot, no hallucination). Each day it assembles **3–5 complete, distinct head-to-toe outfits** across `gym` / `hangout` / `nice_dinner` with **no schedule input**, prioritizing cohesion over variety, gating hard on climate, rotating by wear frequency. Pulls only from the usable closet (`status IN ('owned','active')`). Prices never read or shown here. A pure consumer of the canonical tables + Spine §4/§5/§6.

### Where it runs

Two contexts, same Neon: **local worker** (primary, daily AM batch, makes the one Stage-2 LLM call + weather fetch off the request path; writes `decision='pending'` for the day's `(suggested_for_date, climate_zone)`) and **Next.js route handler** (reads the batch, renders accept/reject, and a "regenerate / give me more" button that triggers fast on-demand generation). If the machine was off in the AM, the screen lazily triggers generation on first load (idempotent).

### Per-climate batch + idempotency

The daily batch is curated **for the toggled/target climate only**, and the idempotency key is `(suggested_for_date, climate_zone)` (matching `outfits`'s `UNIQUE (suggested_for_date, climate_zone, activity)`). Switching the Screen 5 location toggle to a climate that has **no** batch for the date triggers a fresh generation for that climate; switching back reuses the already-curated batch. The Screen 5 toggle is therefore **not** a pure read filter across pre-curated climates — it selects (and, on first use of a climate that day, generates) the per-climate batch. ClimateResolver, the idempotency key, and the Screen 5 copy are aligned on this: one batch per `(date, climate_zone)`; the toggle reveals or generates the batch for the chosen climate.

### Data flow

```
1. ClimateResolver  → free weather API → target climate_zone + outerwear_required (fail-soft to prefs default)
2. WardrobeLoader   → SELECT items WHERE status IN ('owned','active'); bucket by slot; rotation weights
3. per activity {gym, hangout, nice_dinner}:
     a. SlotPlanner       → which slots this activity needs
     b. CandidateFilter   → HARD gates (climate, formality, fit) per slot
     c. CombinationBuilder→ beam search (seed on neutrals), bounded
     d. CohesionScorer    → Stage-1 rule score (REUSED engine, full slot-map as palette)
     e. RotationAdjuster  → blend cohesion with wear-frequency penalty
4. BatchAssembler   → best distinct outfit per activity, 3–5 total
5. LLMJudgeRanker   → one batched call: order + rationale (REUSED Stage-2 engine)
6. Persist          → outfits + outfit_items (decision='pending', suggested_for_date, climate_zone)
```

**ClimateResolver:** a single-user location toggle ("I'm in Chicago / Miami") selects the target zone; the live temp *refines within reason* (`outerwear_required`) but the toggle is authoritative (an unseasonably warm Chicago day never flips to `miami_warm`). The selected zone is the `climate_zone` half of the batch idempotency key. Fail-soft (5s timeout) to the toggled `preferences` zone with a non-blocking banner.

**SlotPlanner:** `top`, `bottom`, `shoes` always required; `outerwear` required iff `outerwear_required` and forbidden for `miami_warm` heavy outerwear; `hat`/`accessory` optional, only filled when a cohesive candidate exists. `nice_dinner` requires a fitted/relaxed (never boxy) top and encourages an elevating accessory.

**CandidateFilter (HARD gates):** climate (`item.climate_zone = target OR all_climate`), formality (`gym`→1–2, `hangout`→2–4, `nice_dinner`→4–5; NULL `formality_rank` admitted but penalized, never auto-rejected), fit (≤1 relaxed/boxy piece; NULL `fit` admitted with a small penalty).

**CombinationBuilder:** beam search seeded on the strongest neutral-anchored `bottom`, greedily adding highest-pairwise-cohesion pieces, beam K=12. Hard de-dup: an item fills ≤1 slot, no two outfits share the exact slot-map, any item appears in ≤2 of the day's outfits. Empty required-slot pool → skip the activity with a structured reason; never emit an incomplete outfit.

**CohesionScorer** reuses Spine §4 Stage 1 verbatim, scoring the whole slot-map as a palette (not just pairwise); writes the pure value to `outfits.cohesion_score`.

**RotationAdjuster:** wear-frequency is a tie-breaker, not a hard constraint. Definitions:
```
recency_term   = clamp(days_since_last_worn / 7, 0..1)         # NULL/never → ~999 → clamps to 1 (max "due")
frequency_term = 1 - (wear_count / (max_wear_count + 1))       # higher = less worn = "due"
rotation_weight = 0.5*recency_term + 0.5*frequency_term         # per-item; higher = "due" (under-worn)

avg_rotation_weight_of_outfit = mean(rotation_weight over the outfit's FILLED slots)

final_rank_score = cohesion_score - ROTATION_PENALTY * (1 - avg_rotation_weight_of_outfit)
```
`ROTATION_PENALTY` = 0.10 — the **cap on how much rotation can subtract from cohesion**. Sign intent: when the outfit's average `rotation_weight` is HIGH (its items are under-worn / due), `(1 - avg_rotation_weight)` is LOW, so the subtraction is small and the due outfit is favored; when its items are OVER-worn, `avg_rotation_weight` is LOW, `(1 - avg_rotation_weight)` is HIGH, and up to 0.10 is subtracted — penalizing over-worn outfits. The penalty is small by design (cohesion dominates; a more cohesive staple still wins).

**Degenerate fresh-closet case** (`max_wear_count = 0`, every `wear_count = 0`, all `last_worn_at` NULL): every `frequency_term = 1` and every `recency_term = 1`, so every `rotation_weight = 1`, `avg_rotation_weight_of_outfit = 1`, and the rotation term contributes a uniform `0` to every outfit — cohesion fully dominates. This is the intended behavior and is pinned in the test matrix (see Cross-Cutting §Testing).

Because `wear_count`/`last_worn_at` change only on **accept**, rotation reflects what was actually worn.

**LLMJudgeRanker:** default `claude-haiku-4-5` (tiny structured input; Stage 1 did the heavy lifting) — adaptive thinking, **no `effort` field** (unsupported on Haiku); escalation to `claude-opus-4-8` is a config flag (the only path that sets `output_config.effort`). One batched structured-output call, `max_tokens` ~2000, stable cached prefix (instructions + anchors) + volatile candidate list last. The LLM **only ranks and explains** — it cannot add/remove items, so it cannot produce an out-of-catalog or gate-violating outfit. On error/refusal (check `stop_reason` before reading content), fall back to deterministic `final_rank_score` order with empty `llm_judge_notes`.

### Accept / Reject (interface contract)

- **Accept** (one transaction): `outfits.decision='accepted'`, `decided_at`; insert `wear_log` + `wear_log_items`; `items.wear_count++`, `last_worn_at=now()`; feed `learned_signals` positive. Double-accept is a no-op (guarded by `decision <> 'pending'`).
- **Reject:** `decision='rejected'`, `decided_at`; no wear writes; feed `learned_signals` negative, dampened. Optionally triggers one replacement generation for the same activity+date+climate.

### Idempotency, edge cases

Generation keyed on `(suggested_for_date, climate_zone)` (skip/return existing batch; `regenerate` clears that climate's *pending* outfits for the date and rebuilds). A transactional advisory lock guards the lazy-trigger path. Edge cases handled: empty required slot (skip + reason), no outerwear on a cold day (emit complete outfit + note — outerwear is optional), sparse closet (emit what exists, never pad below `MIN_COHESION`=0.35), NULL attributes (penalize + nudge, color-theory term neutralized not crashed), just-purchased `active` item (eligible next generation), archived-mid-pending item (drop that outfit from "today", block its accept).

---

## Subsystem: Frontend & UX (Next.js Dashboard)

Next.js App Router (Next 15+, RSC by default), TypeScript, Tailwind + shadcn/ui. **Read-mostly + lightweight writes** — all heavy lifting is in the worker; the dashboard reads worker results from Neon and performs small lifecycle mutations. **Prices appear only on the recommendation/buy side** (owned/active screens select no price column). Images are Blob URLs rendered via `next/image`. **The user makes the final call on every transition**, except the one agreed exception: right-swipe adds straight to cart with no confirm.

### Reads vs writes vs API routes (decisive split)

- **All initial reads → Server Components** querying Neon directly via `_lib/queries.ts` (no client fetch waterfall, no over-fetch; prices simply not selected for owned items).
- **All user mutations → Server Actions** (`_actions/*`): swipe, delete-from-cart, buy-click, purchase confirm, outfit accept/reject, attribute confirm, save preferences. Each calls `revalidateTag()` against the tags below.
- **Only two API routes:** `POST /api/blob/upload-token` (mints a path-scoped Vercel Blob client-upload token so photo bytes stream browser→Blob, bypassing the 4.5MB body limit; on completion a Server Action inserts the `items` row + enqueues a `vision_catalog` job); `POST /api/swipe` (optional snappier transport for the rapid swipe deck — Server Action is the default). There is **no** `/api/revalidate` worker-callback route and no `WORKER_SECRET` — see Caching model below.

### Caching model (resolved)

Read queries that the worker mutates (wardrobe, deck, cart, purchases, outfits) wrap their Neon reads in `unstable_cache` keyed by tags (`tag:wardrobe`, `tag:deck`, `tag:cart`, `tag:purchases`, `tag:outfits`). Pages are **not** blanket `force-dynamic`. Server Actions that mutate call `revalidateTag()` for the affected tag(s), so UI writes invalidate the cached reads. The worker, which writes domain tables directly and has no inbound path to the Next.js app, does **not** push freshness; instead the UI picks up worker results via:
- `router.refresh()` on window focus, and
- a **10–15s client poll** (or `GET /api/jobs/status?ids=…`) **only while a job is pending** (a "Cataloging…/Finding…" state is showing).

This avoids shipping a no-op revalidate path: there is no force-dynamic + `revalidateTag` contradiction (tagged `unstable_cache` entries actually exist to invalidate), and there is no worker→app callback that would be dead weight against uncached pages. Worker-driven freshness is pull-based (poll + focus refresh), exactly matching the pull-based queue architecture.

Driver: `@neondatabase/serverless` over HTTP, **pooled** Neon URL (auto-injected by the Marketplace integration).

### Five screens (+ settings)

- **SCREEN 1 — Wardrobe (`/wardrobe`):** owned/active closet grouped by category, re-grouped by style or HSV-sorted by color (client UI state, no round-trip). Cards show thumbnail, color swatch, style/fit/pattern chips, wear-frequency — **no price element exists**. Detail route renders attribute "confirm?" chips (med/low `needs_confirmation` rows) and a "Scan the tag" prompt when brand/size/material are null/low with no `tag_image_url`. Upload page downsamples client-side then client-uploads to Blob; item shows "Cataloging…" until the worker flips it visible (polled every 10–15s while pending).
- **SCREEN 2 — Discover (`/discover`):** Tinder-style deck (RSC fetches first batch ordered by `llm_judge_rank` then `cohesion_score`; shoes excluded upstream at the surfacing chokepoint). Client island `SwipeDeck.tsx` with Framer Motion drag + keyboard ←/→ + on-screen buttons. Right = **straight to cart, no confirm** (writes `swipes`+`cart`+status, positive `learned_signals`); left = `passed` (negative). Optimistic UI; `swipes` UNIQUE makes double-fire idempotent. Cards show **price** + splurge badge + `comparative_notes` + compatibility heads-up (non-blocking) + stock chip (in-stock / sold-out / unknown / "check on site"; the chip reads `recommendations.last_verify_fail_soft` so a fail-soft `unknown` is shown honestly as "check on site," never a fake live claim). Batch refill below ~5 cards.
- **SCREEN 3 — Cart (`/cart`):** right-swiped items still in the cart. Two lanes: an **active cart** lane (`status='cart'`) and a **pending purchase** lane (`status='purchased'` with `confirmed_purchased IS NULL`) — a buy-clicked item stays visible here, it does NOT vanish. Running subtotal + budget-remaining is shown as **potential vs spent**, clearly labeled: *potential* = `Σ price_cents of items in BOTH the cart lane and the pending-purchase lane` (a clicked-but-unconfirmed item is counted exactly once, in potential, never dropped and never double-counted); *spent* = `Σ budget_ledger`. Delete from the active-cart lane → soft-archive with undo. **Buy** (from the active-cart lane) → opens `product_url` in a new tab AND fires `logBuyClick` (writes `purchase_clicks` NULL, flips `status='purchased'`, moves the item into the pending-purchase lane) — for Tier-4 this is the entire stock-check UX. Per-size availability chips where `recommendation_sizes` exist.
- **SCREEN 4 — Purchases (`/purchases`):** the manual "did you buy it?" step, listing every `purchased`-pending item (the same rows as Screen 3's pending-purchase lane, viewed for resolution). "I bought it" → `confirmPurchase(TRUE, amountCents)` (flips `active`, writes `budget_ledger`, item becomes outfit-eligible; amount-paid input prefilled from `price_cents_at_click`; leaves the pending lane, so it stops counting toward *potential* and starts counting toward *spent*); "Didn't buy it" → `archived` (leaves the pending lane, counts toward neither); "Still deciding" → leave pending (stays in the pending lane and in *potential*). Sibling pending clicks for the same item resolve to FALSE on a TRUE confirm to avoid double-counting.
- **SCREEN 5 — Outfits (`/outfits`, also Home):** the day's 3–5 outfits for the **currently toggled climate**, grouped by activity, each a head-to-toe slot stack with color swatches + `llm_judge_notes`. **No prices.** A **climate toggle** selects the per-climate batch for the date: switching to a climate with an existing batch reveals it; switching to a climate with none yet (e.g. a travel day) triggers a fresh per-climate generation (idempotency key `(suggested_for_date, climate_zone)`). It is not a filter across pre-curated climates. Accept → `wear_log` + `wear_log_items` + `wear_count++` + positive signals; Reject → negative signals, no wear log. Honest empty states when the worker hasn't run for the toggled climate.
- **Settings (`/settings`):** the `preferences` form + known-brands (`is_known`) + **allowlist (`is_allowlisted`) toggles** (the deliberate user action that authorizes live scraping of a brand — discovery never sets this) + budget/band + climate + learning-rate slider. Writes only change config the worker reads next run ("changes apply on the next discovery run").

### Cross-cutting UI, state, errors, gate

`<BudgetHeader/>` (RSC): spent (`Σ budget_ledger`) vs `total_budget_cents` progress bar + faint in-potential overlay (cart lane + pending-purchase lane) — the only price outside discover/cart/purchases. Bottom-tab/sidebar nav with cart + pending-purchase count badges. **State:** server state in Postgres, read via tagged `unstable_cache` (invalidated by mutation Server Actions via `revalidateTag`); client state ephemeral (`useState`/`useOptimistic`/`useTransition`); worker→UI freshness is pull-based (`router.refresh()` on focus + the 10–15s pending-job poll) — there is no worker push/revalidate path. **Errors:** per-segment `error.tsx` boundaries + `Suspense` skeletons (Neon cold start tolerated); Server Actions return `{ok}|{ok:false,error}`, revert optimistic + toast on failure; idempotent, status-guarded actions so `chk_rec_linkage` can never be violated from the client; broken images → category-tinted placeholder. **Gate:** `middleware.ts` checks a signed HttpOnly `wardrobe_unlock` cookie set after a single passphrase at `/unlock` (`UNLOCK_HASH` env); Server Actions re-check (defense in depth).

---

## Subsystem: Worker, Infrastructure, Hosting & Ops

### Runtime topology

A stateless Next.js app on Vercel Hobby + a **single local Node worker** on the user's Windows machine, rendezvousing through one shared Neon DB via a `jobs` queue. Diagram in High-Level Architecture above. Guiding constraints: **$0/mo recurring**, strictly personal/non-commercial, and **Vercel cannot run the worker** (Hobby cron ≤1/day, functions cap 60s).

### Hosting components

- **Next.js / Vercel Hobby:** no cron used; functions only do DB reads/writes + enqueue (well under 60s). Pooled Neon string (serverless = short/numerous invocations). Any path >~10s **must** become a `jobs` row.
- **Neon Postgres (free):** provisioned via the Vercel Marketplace integration (auto-injects `DATABASE_URL` + unpooled variant). The worker uses the **same** URL, **direct/unpooled** endpoint (one long-lived connection / tiny pool). Scale-to-zero cold start (few hundred ms–couple s) treated as normal; connect timeout 10s. 0.5GB ample (images live in Blob, not Postgres; only `*.raw_json` is sizable JSONB — trim to the structured block).
- **Vercel Blob (free):** owned-item images only (`primary_image_url`/`back_image_url`/`tag_image_url`); recommendation/retailer images are NEVER copied (legal hygiene). Client-direct upload via a path-scoped token; client-side downsample to 1092–1568px keeps usage in ~50–150MB for 40 items. **Access model (resolved):** the interior **tag image is the most sensitive artifact** — by design it contains brand/size and frequently the user's name/monogram or care-label PII. Tag images are therefore stored with **scoped, non-permanent access** (not permanent public-read): the worker mints a **short-lived signed URL per Claude vision call** and passes that to `source:{type:'url'}` (which needs a publicly fetchable URL only for the duration of the call); on signed-URL failure the worker falls back to base64. Garment/back images (no PII, no payment/credential data) may remain public-but-unguessable, an explicitly accepted risk for a single-user closet. Either way the `source:{type:'url'}` fetch is confirmed to work against the chosen access model because a fresh signed URL is minted per call.

### The worker (local Node 22 process)

A non-git working dir under the user profile (`C:\Users\chiov\.wardrobe-worker\`), mirroring the heartbeat/organizer convention. **One-shot, not a daemon:** each invocation connects to Neon, acquires a single-instance lock, drains a bounded number of due `jobs`, then exits 0. Chosen over a resident daemon because it matches the proven Task Scheduler + VBS pattern, tolerates sleep/reboot (next tick resumes from the queue), and bounds memory/CPU.

**Scheduling** — Task Scheduler → wscript VBS (no-popup), `Run(cmd, 0, True)` (hidden + wait so `LastResult` stays meaningful), per the user's authoritative rule (never point a task at a console exe directly). Task `ClaudeWardrobeWorker`: trigger **every 5 minutes**, `StartWhenAvailable=true`, interactive logon. **One task, one queue, many job types** — internal cadences are enforced inside the sweep against `jobs.run_after` and `retailer_adapters.min_poll_interval_seconds`, not by multiple tasks. **Verify by side effect** (a fresh `run_log.txt` line + `jobs.finished_at`/heartbeat row), never just task `LastResult=0` (a sandbox-registered task can report success without running).

**Job types:** `vision_catalog` (on-demand on upload, drained next tick ≤5 min; interactive single items use the synchronous path, bulk import uses the async Batches lifecycle — multi-tick submit → poll → ingest, see Vision §Async batch lifecycle), `stock_verify` (polite re-verification of cart + recommended items whose `recommendation_sizes.checked_at` is older than the adapter interval; Tier-4 skipped), `discovery_run` (on-demand "find more" / empty-deck self-enqueue).

**Concurrency:** session advisory lock (`pg_try_advisory_lock`) so overlapping ticks don't double-run; atomic job claim with `FOR UPDATE SKIP LOCKED` ordered by `priority DESC, created_at ASC`; bounded sweep (≤25 jobs, ≤4 min wall clock under the 5-min tick). Long-running async work (the vision Batches API) never blocks the tick — a batch job submits and exits, then re-enqueues itself with `run_after` for the next poll tick. **Resilience:** fail-soft scraping; job retry with backoff (`run_after = now() + 2^attempts min`, `max_attempts=5` → `failed` + `last_error`); vision refusals → `failed` with no requeue (`attempts` forced to `max_attempts`) + reshoot, never fabricate; idempotent natural keys + upserts; stale-`running` reaper (>15 min → requeue exactly once); Neon cold start one-retry; offline → queue accumulates, no data loss. **Observability:** append-only `data\run_log.txt` + a DB heartbeat so the UI can show "worker last seen 3 min ago" + an ops panel of failed jobs / disabled adapters.

### The `jobs` queue (sole frontend↔worker seam — operational, not domain)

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

`enqueueJob(type, payload, {priority, dedupeKey})` does one INSERT, swallowing the unique-violation when a matching pending job exists (double-taps are no-ops). Async-batch jobs re-enqueue themselves with a fresh `run_after` between polls (this is normal scheduling, not a retry, and does not increment `attempts`). Result delivery is **pull-based**: the worker only writes to domain tables; the UI shows optimistic "Cataloging…/Finding…" states and re-fetches (Server Component re-render on nav, or a 10–15s client poll / `GET /api/jobs/status?ids=…` while a job is pending). No websockets, no inbound networking to the home machine.

### Secrets, cost, escape hatch

**Secrets** (env only, never committed/logged/in `raw_json`/OneDrive): `DATABASE_URL` (+ unpooled) and `BLOB_READ_WRITE_TOKEN` in both Vercel (auto-injected) and the worker `.env` (copied via `vercel env pull`); **`ANTHROPIC_API_KEY` and `SERPAPI_KEY`/`SERPER_KEY` live ONLY on the worker** (Vercel functions do zero AI/resolve work). Weather (Open-Meteo) is keyless. The worker refuses to run (logs + exits non-zero) if `DATABASE_URL` or `ANTHROPIC_API_KEY` is missing.

**Cost:** recurring **$0/mo** (Vercel Hobby + Neon free + Blob free + keyless weather; worker on owned hardware). One-time/pay-as-you-go (billed to `ANTHROPIC_API_KEY`): ~$0.15–$1.30 to vision-catalog the initial ~40 items (Haiku default + Batches 50% off keeps it at the low end), plus cents–low-dollars per user-triggered discovery run; SerpApi/Serper free tier covers a single user. Realistic lifetime: a sub-$1.50 catalog + a few dollars of discovery over months.

**Escape hatch ($5–7/mo always-on host):** the accepted tradeoff is that work runs only while the machine is on and a tick fires (fine for personal use). To run while the machine is off, the **same `worker.js` lifts with zero code change** to a tiny VPS / Fly.io / Railway / Render / Raspberry Pi — run via cron/systemd timer or flip `WORKER_MODE=daemon`. The advisory-lock + `SKIP LOCKED` claim already make laptop+host coexistence safe. Same three secrets; frontend and DB untouched. Opt-in upgrade, not the default.

---

## Cross-Cutting: Testing, Error Handling, Security/ToS, Learning

Governing scale: one user, $0/mo, worker runs only when the machine is on, exactly one `preferences` row. So the testing bar is "fast, deterministic, offline, regression-proof"; the error bar is "degrade visibly, fail soft, never fabricate, never lose catalog/money state"; the learning bar is "nudge, never lurch."

### Testing (TDD)

Red-green-refactor. The low-risk pure functions (outfit builder, stack glue) are tested exhaustively; the high-risk surfaces (scrapers, vision parsing, hallucination gate) are tested against **recorded fixtures only — zero live network in the suite** (a global `fetch`/`undici` interceptor throws on any unregistered URL; a `pretest` hook asserts API/DB env are absent or throwaway). Runner: `vitest` for both frontend/shared and worker; `npm test` runs everything offline in seconds.

**DB tiering (resolved — no in-memory fake for constraints).** Two clean tiers:
- **Pure-function tests** (cohesion Stage 1, rotation math, learning math, parsers, stock rollup function) run with **no DB** at all.
- **Schema-touching tests** (state transitions, `chk_rec_linkage`, FK/partial-unique constraints, ENUMs, `pgcrypto`/`gen_random_uuid()`, `FOR UPDATE SKIP LOCKED`, advisory locks, the reaper, `idx_jobs_dedupe`) run against a **real, containerized Postgres** (Testcontainers / a Neon throwaway branch) inside a rolled-back transaction so the actual CHECK/FK/partial-unique constraints fire. There is **no in-memory-fake option** for these — pg-mem/sqlite would not enforce the constraints the doc requires tested.

Highest-priority test areas:
- **cohesion Stage 1** — HSV table tests incl. 0/360 wrap and malformed hex; fit/formality/climate gates run *before* scoring; deterministic clamped `[0,1]` snapshots; the **shared palette input contract** (a SET of items) exercised with both the discovery shape (`[candidate + anchors]`) and the outfit shape (full slot-map) so Phase 2 reuses the Phase-0 engine without signature change.
- **rotation math** — the `max_wear_count = 0` degenerate (uniform rotation, cohesion fully dominates), plus normal due/over-worn cases, with `avg_rotation_weight_of_outfit` computed as the mean over filled slots.
- **vision parsing** — the dedicated regression that a garment-only photo NEVER materializes a non-null brand/size (a hallucinated `"M"` is coerced to null); confidence routing; tag override; malformed/refusal handling; **request-builder test that `effort` is omitted whenever `model == 'claude-haiku-4-5'`** and set only when `model == 'claude-opus-4-8'`.
- **async batch lifecycle** — multi-tick submit → poll (`processing_status != 'ended'` re-enqueues without consuming a retry) → ingest, against recorded batch fixtures.
- **vision refusal** — a refusal sets `vision_jobs.status='failed'` AND marks the `jobs` row failed with no requeue, terminating the job **without consuming a retry**.
- **scraper adapters** — per-tier fixtures incl. the `available=null` and short-vs-URI traps; tier4 makes zero network registrations; fail-soft increments `consecutive_failures` only on network/structural-drift; a new config row runs with zero code change. **Stock rollup function** tested against fixtures: all-unknown, mixed in/out, and fail-soft (asserting `recommendations.last_verify_fail_soft` and `tier_used` are set correctly).
- **allowlist boundary** — a freshly-resolved brand with a working Shopify feed but `is_allowlisted=FALSE` is surfaced as `unknown`/manual, never live-scraped; the exists-gate records `detected_tier`/`retailer_adapter_id` but leaves `is_allowlisted=FALSE`.
- **polite-fetch / ToS** — robots.txt + poll-rate honored on the ListicleScraper and exists-gate fetch paths (not just adapters).
- **shoe / NULL-category exclusion (release-blocker)** — feed a shoe-category candidate and a NULL-category candidate through PROPOSE→SURFACE; assert no `recommended` shoe item is ever produced and NULL-category is treated as non-surfaceable.
- **state machine** — every transition + illegal-transition rejection + idempotency; **inserting an `owned` + `active` row is rejected** by `chk_rec_linkage` (real Postgres).
- **queue concurrency primitives (real Postgres, required group)** — (1) two concurrent claimers never get the same job (`FOR UPDATE SKIP LOCKED`); (2) `pg_try_advisory_lock` prevents overlapping ticks; (3) the stale-`running` reaper requeues a row stuck past the 15-min threshold **exactly once**; (4) `enqueueJob` with a duplicate `(type, dedupe_key)` is a no-op while one is queued/running (`idx_jobs_dedupe`); (5) the Neon cold-start one-retry path.
- **budget math** — integer cents only, boundary inclusivity at 4000/18000, no-price-leak snapshot for owned items, and the **premium quota at the boundary** (`is_premium` set when `price_cents > price_band_high_cents` OR brand premium-flagged; ≤1 premium per 10 standard; 0 premium when remaining budget < `PREMIUM_BUDGET_FLOOR_CENTS`); the cart/pending-purchase **potential-vs-spent** math (a `purchased`-pending item counted exactly once in *potential*, never double-counted, never dropped).
- **learning** — the like-then-return sequence (right-swipe then cart-delete) feeds `learned_signals` directly and at least neutralizes the prior positive; the exact composed update magnitude (below).

LLM-dependent stages are tested at the **deterministic seams** (prompt assembly + response parser against recorded JSON/batch fixtures); the models are never invoked.

### Error handling

Scrapers fail soft (cache→`unknown`, `consecutive_failures++`, auto-flag at N, Tier-4 never auto-polls). Vision low-confidence → "confirm?" chips; garment-only brand/size → null + "scan the tag," never fabricated; job failures → explicit "needs review / re-shoot," never partial garbage; vision refusals terminate the job with no requeue. Discovery hallucination gate is non-optional (verified homepage + product URL before surfacing; verification fetches themselves fail soft through the polite-fetch layer). Stale stock shown honestly with `checked_at` and the fail-soft flag (a fail-soft `unknown` reads "check on site," not a live claim); since there's no automated checkout, a wrong verdict is never catastrophic. **Neon cold-start one-retry:** the worker treats a scale-to-zero cold start as normal — connect timeout 10s plus exactly one first-query retry (covered by the queue test group). Money-state integrity: the `purchased → active` ledger write (and the not-bought path) is one transaction; pending clicks are durable and never auto-resolved.

### Security / ToS hygiene

Public price/stock scraping is low CFAA risk post-*Van Buren*/*hiQ*, but ToS is an enforceable contract — so the system stays clearly inside personal-use bounds (which is also the Vercel/Neon free-tier condition): personal/non-commercial only (no selling/sharing), honor `robots.txt`, low poll rate, **no auth-bypass and no anti-bot arms race** (Tier-4 never automated; no residential proxies/stealth browsers/CAPTCHA evasion; a real browser UA is sent because the public feed requires it, not to impersonate a session), **no redistribution** (link out to live product URLs; show retailer image URLs, never rehost; owned images in the user's own Blob). **The allowlist is curated and deliberate** — discovery never auto-expands the set of brands the scraper touches; a brand is live-scraped only after the user toggles `is_allowlisted` in Settings, so the user vets every brand the worker fetches. **All third-party fetches** — retailer product feeds, editorial listicles, and brand homepage/PDP exists-gate probes — route through the same polite-fetch layer (robots.txt, real-UA, low rate, fail-soft); none bypass it. **Tag-image privacy:** the most sensitive artifact (interior tag, with brand/size + possible name/monogram/PII) uses short-lived signed Blob access, not permanent public-read. Dropped surfaces: affiliate feeds, Google Content/Merchant API, Google Programmable Search. Secrets in env only, never in DB rows/logs/OneDrive; tests assert no secret-shaped string is persisted.

### Learning — conservative by default

**Nudge, never lurch.** Two mechanisms: (1) **wear-frequency rotation** — the dominant, non-ML, fully deterministic driver from `wear_count`/`last_worn_at` (mild recency penalty, never bans a favorite, can't overfit); (2) **low-learning-rate reweighting** of `learned_signals` over `brand`/`style`/`color`/`fit`/`category`.

**Update rule (fully specified).** For each affected signal dimension/key in an event:
```
target        = +1 for an accept-like positive event,  -1 for a reject-like negative event
effective_rate = learning_rate                 for accepts
               = learning_rate * REJECT_DAMP    for rejects   (REJECT_DAMP = 0.5)
weight        += (1 / itemCount) * effective_rate * (target − weight)
```
- `learning_rate` = `preferences.learning_rate` (default 0.200).
- `target` is the per-event target value: **accept ⇒ +1, reject ⇒ −1** (the previously undefined term, now pinned).
- The **responsibility-split** `(1 / itemCount)` divides a multi-item outfit's update across its items, so one decision can't overweight a coincidentally-present attribute (`itemCount` = number of filled slots in the outfit for outfit accept/reject; `1` for a single-candidate swipe).
- **Rejects move half as fast as accepts** via `REJECT_DAMP = 0.5`.

**Worked example.** A single-candidate right-swipe (`itemCount=1`, accept ⇒ target=+1) on a brand whose current weight is `0.10`, with `learning_rate=0.200`:
`weight += (1/1) * 0.200 * (1 − 0.10) = 0.180` → new weight `0.280`. A subsequent cart-delete on that same item is a reject-like reversal (`itemCount=1`, target=−1, `effective_rate = 0.200 * 0.5 = 0.10`): `weight += 1 * 0.10 * (−1 − 0.280) = −0.128` → `0.152`, neutralizing most of the prior positive (the like-then-return test pins exactly these post-update values).

**Post-swipe reversals feed `learned_signals` directly, not `swipes`.** `swipes` records only the initial deck decision (UNIQUE per item). A cart-delete after a right-swipe and a not-bought after a buy-click are negative-ish reversals applied straight to `learned_signals` with the reject path above (a cart-delete after a right-swipe at minimum neutralizes the prior positive); they never write a second, contradicting `swipes` row.

**Guards:** weights clamped to `[−1,+1]`; a dimension below `MIN_EVENTS`=3 has zero reading influence (kills first-swipe steering); total learned influence on any score is capped at `LEARN_INFLUENCE_CAP`=0.15 and **can never flip a hard gate** (climate/fit/formality/price) — learning shades ordering, it never redefines taste, which stays pinned by the upfront form. The user can view/hand-edit affinities and the known/allowlist sets; the user is always the final call. All six constants (`learning_rate`, `REJECT_DAMP`, `LEARN_INFLUENCE_CAP`, `MIN_EVENTS`, `ROTATION_PENALTY`, `PREMIUM_BUDGET_FLOOR_CENTS`) are config.

---

## Resolved Open Decisions

### A — Brand/Style Preference Form Fields (final field set)

Stored as the single `preferences` row + seed `brands` rows; interpreted as **taste anchors, not hard filters** (except climate and price, which back the hard gates).

- **`preferred_styles[]`** (multi-select): `minimal`, `sleek`, `athletic-preppy`, `clean-lines`, `streetwear-lite`, `smart-casual`, `relaxed-casual` (pre-checked: minimal, sleek, athletic-preppy, clean-lines).
- **`preferred_colors[]`:** `black`, `white`, `grey`, `navy`, `olive`, `tan/khaki`, `cream`, `earth-tones` + an allowed-accents sub-line (`burgundy`, `forest-green`, `rust`). Neutral-anchored.
- **`preferred_fits[]`:** `fitted-within-reason` (pre-checked), `tapered`, `straight`, `relaxed`, with an explicit **avoid** sub-line (`boxy`, `oversized`, `baggy`) feeding the fit gate's reject side, calibrated for the athletic / recently-lost-weight build.
- **Free text:** `aesthetic_notes` (placeholder: "minimal/sleek, gym-involved lifestyle, clean lines, not overdressed vs friends"); `build_notes` (placeholder: "athletic/burly build, recently lost weight, standard sizing reads boxy — want form-fitting-within-reason; avoid boxy/oversized"). `build_notes` steers the fit gate.
- **Taste-anchor brands:** a free brand-entry field → seed `brands` rows (`discovery_source='seed'`, referenced by `anchor_brand_ids[]`); each becomes a novelty seed and doubles as the known-brands exclusion (`is_known`) so anchors aren't re-surfaced.
- **Budget + climate (hard gates):** `total_budget_cents`=$1000; `price_band_low_cents`=$40 / `price_band_high_cents`=$180 + a "premium accents OK but rare" checkbox (sets the `is_premium` allowance); an optional category budget split (soft pacing signal in discovery, tracked against `budget_ledger`; shoes excluded); `home_climate`=`chicago_cold` / `school_climate`=`miami_warm`; `learning_rate` (see C).

### B — Initial Retailer Allowlist (seeded `retailer_adapters` + `is_allowlisted` brands)

Empirically-verified feasibility matched to the minimal/sleek/athletic-preppy aesthetic + $40–$180 band. These brands have `is_allowlisted = TRUE` set as part of the seed (a deliberate, vetted decision — not auto-set by discovery):

| Tier | Brands |
|---|---|
| `tier1_shopify_json` | Aimé Leon Dore (premium — seeded `brands.is_premium = TRUE`, surfaced sparingly via the premium quota), Todd Snyder, Taylor Stitch, Allbirds, UntuckIt |
| `tier2_jsonld` | Vuori, plus headless-Shopify-on-Netlify storefronts found via the novelty engine that expose JSON-LD |
| `tier2_embedded_state` | J.Crew (the verified reference impl) |
| `tier4_manual` (deep-link only, `unknown`, never automated) | Lululemon, Buck Mason, Bonobos, Abercrombie & Fitch, Uniqlo |

The novelty engine surfaces additional brands over time, but only as Tier-4 manual `unknown` until the user explicitly allowlists them in Settings; adding a brand to the live-scraped set is a `retailer_adapters` + `brands` row **plus** a deliberate `is_allowlisted` toggle, not code. No shoe-only retailer is allowlisted for buying yet (scope flips later by config).

### C — Learning Aggressiveness Setting

**Final value: `preferences.learning_rate = 0.200` (schema default), CONSERVATIVE.** Rationale: one user, sparse/noisy signals, and an aesthetic already pinned by the upfront form — the learner shades ordering, it doesn't discover taste from scratch. Exposed as a single plain-language control ("How fast should the app adapt to your likes/dislikes?") with three presets: **Gentle (0.10)**, **Balanced (0.20, default)**, **Responsive (0.35)** — nothing above ~0.35. Feeds the §Learning update rule (`weight += (1/itemCount) * effective_rate * (target − weight)`, with `target = ±1` and `effective_rate = learning_rate` for accepts / `learning_rate * REJECT_DAMP` for rejects), clamped, confidence-weighted by event count, never able to flip a hard gate. Changing the preset takes effect on the next signal — no retraining, no history rewrite.

---

## Phased Build Plan

The work is sequenced so the GREEN / low-risk, value-delivering pieces ship first, and the riskier surfaces (anti-bot scraping, brand hallucination) are de-risked incrementally with a concrete first probe.

### Phase 0 — Foundation (GREEN)

1. Stand up Neon (Vercel Marketplace integration), run the canonical schema top-to-bottom, add the `jobs` queue.
2. Scaffold the Next.js app shell (App Router, Tailwind/shadcn, trivial passphrase gate, `_lib/db.ts` + `ztypes.ts` mirroring the enums; tagged `unstable_cache` read-query wrappers + `revalidateTag` on mutations).
3. Stand up the local worker skeleton: wscript-VBS `run-hidden.vbs` + `ClaudeWardrobeWorker` 5-min task, advisory lock, `FOR UPDATE SKIP LOCKED` claim, stale-`running` reaper, `idx_jobs_dedupe`, `run_log.txt` heartbeat. **Verify by side effect and confirm zero popup windows.** Bring up the **queue concurrency test group against a containerized Postgres** here (claim race, advisory lock, reaper-exactly-once, dedupe no-op, Neon cold-start retry).
4. Implement the **shared Cohesion engine Stage 1** (the most-reused unit) test-first, with its input contract scoring a **SET of items as a palette** so both call shapes — discovery's `[candidate + anchors]` and the outfit builder's full slot-map — are covered up front (pinned in the Phase-0 unit tests; no Phase-2 signature change).

### Phase 1 — Vision + Outfit Builder (GREEN, deliver value first)

5. **Vision cataloging pipeline:** Blob client-upload + enqueue + the single Claude call (Haiku default, **no `effort`**; Opus escalation sets `effort`) + structured-output parser (with the never-fabricate hard-rule regression tests and the `effort`-omitted-on-Haiku request-builder test) + persistence transaction + the async Batches multi-tick lifecycle for bulk import. The user can now catalog the closet (one-time ~$0.15–$1.30, Batches for the bulk import).
6. **Wardrobe screen** (Screen 1) + attribute "confirm?" chips + "scan the tag" flow. No prices.
7. **Daily outfit builder** (the lowest-risk subsystem — pure software over the closed catalog): ClimateResolver + per-`(date, climate_zone)` batch keying, gates, beam search, RotationAdjuster (with the `max_wear_count=0` degenerate test), Haiku LLM-judge (**no `effort`**), accept/reject + wear log + conservative learning (with the like-then-return test). **Outfits screen** (Screen 5 / Home) with the per-climate toggle.

At the end of Phase 1 the app is already useful end-to-end on the user's own closet with **zero scraping risk**.

### Phase 2 — Discovery + Scraper (riskier; layered after)

8. **First concrete step — the one-evening stock-verifier pilot:** build the shared **`fetcher.ts` polite-fetch layer + `poll-guard.ts`** + `registry.ts` + the **Tier 1 Shopify adapter** against one allowlisted brand (e.g. Aimé Leon Dore / Todd Snyder), driven by committed fixtures, then a single opt-in `--smoke` live check at the polite rate. This proves the per-size verdict, the deterministic rollup function, the fail-soft contract, the polite-fetch primitive (later reused by listicle + exists-gate), and the "config row, not code" extensibility before any LLM/novelty work — the highest-uncertainty mechanism, validated cheaply first.
9. Add the remaining adapter tiers (Tier 2 JSON-LD, Tier 2 embedded J.Crew, Tier 4 manual) + seed the full allowlist (Resolved Open Item B, including the deliberate `is_allowlisted = TRUE` seeds). Add the stock-rollup-function fixture tests (all-unknown / mixed / fail-soft).
10. **Discovery engine:** PROPOSE (LLM `claude-opus-4-8` with `effort` + listicle via the shared polite-fetch layer), then the **anti-hallucination EXISTS-GATE** (the load-bearing safeguard, built and tested before anything surfaces; records `detected_tier` but never sets `is_allowlisted`), then HARD GATES (shoe/NULL-category drop at the single chokepoint + concrete premium quota), wiring in the Phase-2 scraper for STOCK VERIFY (non-allowlisted → Tier-4 `unknown`), then COHESION (reusing the Phase-0 palette engine) and SURFACE. Land the allowlist-boundary, polite-fetch/ToS, and shoe/NULL-category release-blocker tests here.
11. **Discover / Cart / Purchases screens** (Screens 2–4) + budget header + the manual buy-click → confirm → `active` → outfit-eligible loop, with the cart **pending-purchase lane** and the potential-vs-spent math (clicked-but-unconfirmed counted once in *potential*).

### Phase 3 — Polish & ops

12. Settings screen (preferences form, known/allowlist toggles, learning-rate presets). Ops panel ("worker last seen", failed jobs, disabled adapters). E2E happy-path + Tier-4 path. Confirm $0/mo quotas hold after a full catalog.

**Escape hatch** (defer until wanted): lift the same `worker.js` to a $5–7/mo always-on host for overnight sweeps / autonomous discovery — no code change.

---

## Risks & Mitigations

| Risk | Likelihood / impact | Mitigation |
|---|---|---|
| **LLM hallucinates plausible-but-fake brands** | High / would poison the deck | Non-optional EXISTS-GATE: a brand surfaces only when a live fetch resolves BOTH a real homepage AND a real product URL (`idx_brands_discovery_eligible` predicate). Built and tested before anything can surface. |
| **Discovery silently auto-expands the scraped allowlist** | Medium / ToS/safety drift | The exists-gate records `detected_tier`/`retailer_adapter_id` but NEVER sets `is_allowlisted`; live-scraping requires a deliberate Settings toggle. Non-allowlisted-but-resolvable brands surface as Tier-4 `unknown`. Boundary test asserts a working-feed-but-not-allowlisted brand is never live-scraped. |
| **Vision fabricates brand/size from a garment photo** | High / a fabricated `M` is worse than useless | Hard rule in prompt + schema; parser coerces garment-only brand/size to `null` + "scan the tag"; dedicated release-blocker regression test. Tag OCR is the only authoritative source. |
| **`effort` sent to Haiku 4.5 (latent 400)** | Medium / breaks the default vision + outfit-judge path | `effort` is set ONLY on `claude-opus-4-8` calls; Haiku calls omit it. Request-builder test asserts no `effort` field whenever `model == 'claude-haiku-4-5'`. |
| **Retailer adds anti-bot / changes page shape** | Medium / a brand silently goes stale | Fail-soft to cache→`unknown` (never crash; `last_verify_fail_soft` shows "check on site"); `consecutive_failures` backoff; auto-disable at N with a "retier to tier4_manual" log; Tier-4 deep-link is always a graceful floor. Opt-in `--smoke` catches drift off-CI. |
| **ToS / legal exposure from scraping** | Low (post-*Van Buren*/*hiQ*) but contractual | Personal/non-commercial only; honor robots.txt; low poll rate; real UA (not auth-bypass); no proxies/stealth/CAPTCHA evasion; no redistribution; Tier-4 never automated; curated allowlist never auto-expanded; ALL third-party fetches (adapters + listicle + exists-gate) route through the one polite-fetch layer. Same posture keeps the free tiers compliant. |
| **Bulk vision import needs async Batches but the worker tick is ≤4 min** | Medium / a one-shot tick can't block on a 1–24h batch | Async-batch job lifecycle: submit-and-exit recording `batch_id` + `status='batch_awaiting'`, delayed self-re-enqueue to poll (no retry consumed), ingest when `processing_status=='ended'`. Interactive single items use the synchronous path. Multi-tick poll/ingest tested. |
| **Worker only runs while the machine is on** | Certain / latency, not data loss | Accepted for personal use; pull-based queue accumulates jobs offline and drains on next tick; `StartWhenAvailable=true`; documented $5–7/mo always-on host as a no-rewrite upgrade. |
| **Scheduled task pops an empty terminal window** | Medium / known prior failure mode | wscript-VBS `Run(cmd,0,True)` wrapper (never a bare console-app task); verified with an EnumWindows monitor — zero visible windows. |
| **Learning overfits to a few noisy rejects** | Medium / mis-curation | Conservative by design: `learning_rate`=0.2, rejects dampened 0.5×, ¼-style responsibility-split `(1/itemCount)`, `MIN_EVENTS`=3 before any influence, influence capped 0.15, can never flip a hard gate. Like-then-return reversal neutralizes the prior positive. Rotation (the dominant driver) is deterministic and can't overfit. |
| **Illegal lifecycle transition from a stale/double-clicked client** | Low / could corrupt state | Idempotent, status-guarded Server Actions + DB `chk_rec_linkage` CHECK (owned+active rejected) + UNIQUE constraints (`swipes`, `cart`); a mismatch returns `{ok:false}` and `router.refresh()`, never writes. Tested against real Postgres so constraints fire. |
| **Money-state inconsistency (confirmed buy with no ledger row)** | Low / budget integrity | `purchased → active` ledger write is one transaction; pending clicks durable + visible in the cart pending-purchase lane (counted once in *potential*); sibling pending clicks resolved on confirm to avoid double-counting; `amount_paid_cents` over snapshot when present; integer cents only. |
| **Tag-image PII exposed at a permanent public URL** | Medium / interior tags carry name/monogram/PII | Tag images use short-lived signed Blob access (not permanent public-read); worker mints a per-call signed URL for the Claude vision fetch, base64 fallback. Garment/back images (no PII) remain public-but-unguessable as an accepted single-user risk. |
| **Neon scale-to-zero cold start mistaken for an outage** | Medium / spurious failures | Treated as normal: connect timeout 10s + one first-query retry in the worker (tested in the queue group); RSC awaits + `Suspense` skeleton in the UI. |
| **Serper/SerpApi free-tier quota exhaustion** | Low / discovery stalls | Resolution results cached on the `brands` row (never re-resolve a verified brand); batched lookups; on quota hit, pause new resolutions for the run and process already-verified brands; never crash. |
| **Wrong stock verdict at buy time** | Low / never catastrophic (no auto-checkout) | Honest stale/`unknown` chips with `checked_at` + `last_verify_fail_soft` ("check on site"); Tier-4 says "check on site"; the buy link always works; worst case is a sold-out page the UI already frames as "verify on the site." |
| **Daily batch can't serve two climates on a travel day** | Low / wrong-climate outfits | Batch keyed on `(suggested_for_date, climate_zone)`; the Screen 5 toggle selects/generates the per-climate batch (not a cross-climate read filter); idempotency key, ClimateResolver, and Screen 5 copy aligned. |