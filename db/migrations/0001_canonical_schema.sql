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
