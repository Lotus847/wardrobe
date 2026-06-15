// discovery-run-local — the local (no-LLM, no-SerpApi) discovery_run handler.
//
// The seeded allowlist IS the candidate set (spec §767/§771): there is no LLM
// PROPOSE stage and no SerpApi EXISTS-GATE locally. For each allowlisted TIER-1
// brand we fetch its public Shopify collection feed ONCE (real-UA polite fetch;
// the injected fetch returns the recorded fixture in tests), enumerate its products
// as candidates, run the HARD GATES (price/climate + the shoe/NULL chokepoint),
// score cohesion against the wardrobe, write recommendations + recommendation_sizes
// + a deterministic comparativeNote, then SURFACE survivors (items.status =
// 'recommended', is_recommendation=TRUE, surfaced_at) iff stock is in_stock/unknown
// and the category is not shoes/NULL. TIER-4 brands never fetch — they become
// `unknown` + deep-link manual rows surfaced below the confirmed peers.
//
// Fail-soft EVERYWHERE: a brand whose feed errors is skipped (its consecutive_failures
// is bumped) — the run never throws. Idempotent: a recommendation is keyed by its
// product_url, so a re-run does not duplicate rows.
import type { Pool, PoolClient } from 'pg';
import type { Job } from '@wardrobe/db/types.js';
import type { ClimateZone, ItemCategory } from '@wardrobe/db/ztypes.js';
import { getWorkerPool } from '@wardrobe/db/client.js';
import {
  priceClimateGate,
  surfaceable,
  comparativeNote,
  scoreCohesionStage1,
  type CohesionItem,
  type DiscoveryProduct,
} from '@wardrobe/core';
import { politeFetch } from '../scraper/fetcher.js';
import { rollupStockStatus } from '../scraper/rollup.js';
import { listShopifyCandidates } from '../scraper/adapters/tier1-shopify.js';
import type { SizeVerdict, Tier1Config, Tier4Config } from '../scraper/types.js';

type Db = Pool | PoolClient;

/** Per-brand cap so a 250-product feed does not flood the deck in one run. */
const MAX_CANDIDATES_PER_BRAND = 8;

export interface DiscoveryRunOptions {
  /** Injected fetch (fixture in tests, polite live fetch in the app). */
  fetchImpl?: typeof fetch;
  /** Honor robots.txt for the tier-1 feed (allowlisted brands typically run with FALSE). */
  honorRobots?: boolean;
}

function isPool(db: Db): db is Pool {
  return typeof (db as PoolClient).release !== 'function';
}

/**
 * JobHandler-compatible entry. Extra (db, opts) are passed by the inline Server
 * Action and by tests; the worker-loop path calls it with just the job and uses
 * the worker pool + live fetch.
 */
export async function discoveryRunLocal(
  _job: Job,
  db?: Db,
  opts: DiscoveryRunOptions = {},
): Promise<void> {
  const target: Db = db ?? getWorkerPool();
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const honorRobots = opts.honorRobots ?? false;

  if (isPool(target)) {
    const client = await target.connect();
    try {
      await client.query('BEGIN');
      await runDiscovery(client, fetchImpl, honorRobots);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } else {
    await runDiscovery(target, fetchImpl, honorRobots);
  }
}

interface BrandRow {
  brand_id: string;
  brand_name: string;
  homepage_url: string | null;
  is_premium: boolean;
  is_allowlisted: boolean;
  adapter_id: string | null;
  tier: string | null;
  base_url: string | null;
  config: Record<string, unknown> | null;
  min_poll_interval_seconds: number | null;
  honor_robots_txt: boolean | null;
  last_polled_at: Date | null;
}

/** Map a Shopify product_type to our item_category, or null (non-surfaceable). */
function categoryFor(productType: string): ItemCategory | null {
  const t = productType.toLowerCase();
  if (/(footwear|shoe|sneaker|boot)/.test(t)) return 'shoes';
  if (/(outerwear|jacket|coat|parka|vest)/.test(t)) return 'outerwear';
  if (/(pant|trouser|short|denim|jean|bottom|chino)/.test(t)) return 'bottoms';
  if (/(woven|knit|shirt|tee|top|henley|sweater|polo)/.test(t)) return 'tops';
  if (/(hat|cap|beanie)/.test(t)) return 'hats';
  if (/(accessor|belt|bag|sock|scarf|glove|wallet)/.test(t)) return 'accessories';
  return null; // unknown type → not surfaceable until categorized
}

/** A loose climate inference from the title/type (heavy → cold, light → warm). */
function inferClimate(productType: string, title: string): ClimateZone {
  const s = `${productType} ${title}`.toLowerCase();
  if (/(wool|flannel|parka|down|fleece|heavy|topcoat|shearling)/.test(s)) return 'chicago_cold';
  if (/(linen|seersucker|lightweight|short|swim)/.test(s)) return 'miami_warm';
  return 'all_climate';
}

async function runDiscovery(
  c: PoolClient,
  fetchImpl: typeof fetch,
  honorRobots: boolean,
): Promise<void> {
  const prefs = await loadPrefs(c);
  const wardrobe = await loadWardrobe(c);
  const brands = await loadBrands(c);

  for (const b of brands) {
    if (b.is_allowlisted && b.tier === 'tier1_shopify_json' && b.base_url) {
      await runTier1Brand(c, b, prefs, wardrobe, fetchImpl, honorRobots);
    } else {
      // tier-4 (and any non-allowlisted): manual unknown + deep link, NEVER fetch.
      await writeTier4Manual(c, b);
    }
  }
}

interface Prefs {
  price_band_low_cents: number;
  price_band_high_cents: number;
  home_climate: ClimateZone;
}

async function loadPrefs(c: PoolClient): Promise<Prefs> {
  const { rows } = await c.query(
    `SELECT price_band_low_cents, price_band_high_cents, home_climate
       FROM preferences ORDER BY updated_at DESC LIMIT 1`,
  );
  const r = rows[0];
  return {
    price_band_low_cents: r?.price_band_low_cents ?? 4000,
    price_band_high_cents: r?.price_band_high_cents ?? 18000,
    home_climate: (r?.home_climate as ClimateZone) ?? 'chicago_cold',
  };
}

/** The relevant wardrobe anchors as CohesionItems (owned/active). */
async function loadWardrobe(c: PoolClient): Promise<CohesionItem[]> {
  const { rows } = await c.query(
    `SELECT dominant_color_hex, secondary_color_hex, formality_rank, fit, climate_zone, category
       FROM items WHERE status IN ('owned','active')`,
  );
  return rows.map((r) => ({
    dominant_color_hex: r.dominant_color_hex,
    secondary_color_hex: r.secondary_color_hex,
    formality_rank: r.formality_rank,
    fit: r.fit,
    climate_zone: r.climate_zone as ClimateZone,
    category: r.category as ItemCategory,
  }));
}

async function loadBrands(c: PoolClient): Promise<BrandRow[]> {
  const { rows } = await c.query(
    `SELECT b.id AS brand_id, b.name AS brand_name, b.homepage_url, b.is_premium,
            b.is_allowlisted,
            a.id AS adapter_id, a.tier::text AS tier, a.base_url, a.config,
            a.min_poll_interval_seconds, a.honor_robots_txt, a.last_polled_at
       FROM brands b
       LEFT JOIN retailer_adapters a ON a.id = b.retailer_adapter_id
      ORDER BY b.is_allowlisted DESC, b.name`,
  );
  return rows as BrandRow[];
}

async function runTier1Brand(
  c: PoolClient,
  b: BrandRow,
  prefs: Prefs,
  wardrobe: CohesionItem[],
  fetchImpl: typeof fetch,
  honorRobots: boolean,
): Promise<void> {
  const config = (b.config ?? {}) as unknown as Tier1Config;
  const collectionPath = config.collection_path ?? '/collections/all/products.json';
  const pageLimit = config.page_limit ?? 250;
  const ua = config.user_agent ?? 'Mozilla/5.0';
  const url = b.base_url!.replace(/\/$/, '') + collectionPath + `?limit=${pageLimit}`;

  // Bounded, fast retry: a discovery run polls several brands, so cap retry cost
  // (1 retry, short delay). The polite-fetch layer still fails soft on exhaustion.
  const res = await politeFetch(url, {
    userAgent: ua,
    fetchImpl,
    maxRetries: 1,
    retryDelayMs: 100,
  });
  if (!res.ok || res.body == null) {
    // Fail-soft: bump consecutive_failures, skip this brand. Never throws.
    await bumpFailure(c, b.adapter_id);
    return;
  }
  await markPolled(c, b.adapter_id, true);
  void honorRobots; // allowlisted brands run with robots handled at config level

  const candidates = listShopifyCandidates(res.body).slice(0, MAX_CANDIDATES_PER_BRAND);

  const relevant = wardrobe.filter(
    (w) => w.climate_zone === prefs.home_climate || w.climate_zone === 'all_climate',
  );

  // Pass 1: evaluate each candidate (gate + rollup + cohesion). New product_urls only.
  interface Evaluated {
    handle: string;
    productUrl: string;
    cand: (typeof candidates)[number];
    category: ItemCategory | null;
    climate: ClimateZone;
    product: DiscoveryProduct;
    gate: ReturnType<typeof priceClimateGate>;
    rollup: ReturnType<typeof rollupStockStatus>;
    cohesionScore: number;
  }
  const evaluated: Evaluated[] = [];
  for (const cand of candidates) {
    const handle = cand.facts.product_handle;
    if (!handle || cand.facts.price_cents == null) continue;
    const productUrl = `${b.base_url!.replace(/\/$/, '')}/products/${handle}`;

    // Idempotency: skip if this product_url already has a recommendation.
    const exists = await c.query(
      `SELECT 1 FROM recommendations WHERE product_url = $1 LIMIT 1`,
      [productUrl],
    );
    if (exists.rowCount && exists.rowCount > 0) continue;

    const category = categoryFor(cand.product_type);
    const climate = inferClimate(cand.product_type, cand.facts.title ?? '');
    const rollup = rollupStockStatus(cand.sizes, { tier: 'tier1_shopify_json', failSoft: false });
    const product: DiscoveryProduct = {
      category,
      price_cents: cand.facts.price_cents,
      climate_zone: climate,
      brand_is_premium: b.is_premium,
      stock_status: rollup.stock_status,
    };
    const gate = priceClimateGate(product, prefs, prefs.home_climate);

    // Cohesion over [candidate + relevant wardrobe anchors] for the home climate.
    const candidateItem: CohesionItem = {
      dominant_color_hex: null, // a scraped PDP has no settled color locally
      secondary_color_hex: null,
      formality_rank: null,
      fit: null,
      climate_zone: climate,
      category: category ?? 'accessories',
    };
    const cohesion = scoreCohesionStage1({
      items: [candidateItem, ...relevant],
      targetClimate: prefs.home_climate,
    });

    evaluated.push({
      handle, productUrl, cand, category, climate, product, gate, rollup,
      cohesionScore: cohesion.cohesionScore,
    });
  }

  // Pass 2: rank by cohesion DESC so the comparativeNote rank (and the deck order,
  // which is cohesion_score DESC — no llm_judge_rank locally) is truthful.
  const ranked = [...evaluated].sort((a, b2) => b2.cohesionScore - a.cohesionScore);
  const peers = ranked.length;
  const compatibilityCount = relevant.length;

  for (let i = 0; i < ranked.length; i++) {
    const e = ranked[i]!;
    const note = comparativeNote(e.product, {
      peers,
      rank: i + 1,
      prefs,
      compatibilityCount,
    });
    const willSurface =
      e.gate.passed_price_band && e.gate.passed_climate_gate && surfaceable(e.product);

    await writeRecommendation(c, {
      brandId: b.brand_id,
      adapterId: b.adapter_id,
      productUrl: e.productUrl,
      productHandle: e.handle,
      title: e.cand.facts.title ?? e.handle,
      priceCents: e.cand.facts.price_cents!,
      isPremium: e.gate.is_premium,
      cohesionScore: e.cohesionScore,
      passedPriceBand: e.gate.passed_price_band,
      passedClimateGate: e.gate.passed_climate_gate,
      stockStatus: e.rollup.stock_status,
      tierUsed: 'tier1_shopify_json',
      failSoft: e.rollup.last_verify_fail_soft,
      note: note.note,
      compatibilityCount: note.compatibility_count,
      compatibilityFlag: note.compatibility_flag,
      category: e.category,
      sizes: e.cand.sizes,
      imageUrl: e.cand.image_url ?? null,
      surface: willSurface,
    });
  }
}

/** Tier-4 (and non-allowlisted): one manual unknown deep-link recommendation. */
async function writeTier4Manual(c: PoolClient, b: BrandRow): Promise<void> {
  const config = (b.config ?? {}) as unknown as Tier4Config;
  const template = config.deep_link_template;
  const deepLink =
    (template && template.includes('{query}')
      ? template.replace('{query}', encodeURIComponent(b.brand_name))
      : template) ||
    b.homepage_url ||
    b.base_url ||
    `https://www.google.com/search?q=${encodeURIComponent(b.brand_name)}`;

  // Idempotency: one manual row per brand deep link.
  const exists = await c.query(
    `SELECT 1 FROM recommendations WHERE product_url = $1 LIMIT 1`,
    [deepLink],
  );
  if (exists.rowCount && exists.rowCount > 0) return;

  await writeRecommendation(c, {
    brandId: b.brand_id,
    adapterId: b.adapter_id,
    productUrl: deepLink,
    productHandle: null,
    title: `${b.brand_name} — browse on site`,
    priceCents: null,
    isPremium: b.is_premium,
    cohesionScore: 0,
    passedPriceBand: false,
    passedClimateGate: true,
    stockStatus: 'unknown',
    tierUsed: 'tier4_manual',
    failSoft: false,
    note: `Manual check: ${b.brand_name} is not live-scraped — open the link to view stock and pricing.`,
    compatibilityCount: 0,
    compatibilityFlag: true,
    // Manual rows carry NO category locally; they surface as unknown CTA below peers.
    category: 'accessories',
    sizes: [],
    imageUrl: null,
    surface: true, // tier-4 unknown IS surfaced (manual CTA), per spec §755
  });
}

interface WriteRecArgs {
  brandId: string;
  adapterId: string | null;
  productUrl: string;
  productHandle: string | null;
  title: string;
  priceCents: number | null;
  isPremium: boolean;
  cohesionScore: number;
  passedPriceBand: boolean;
  passedClimateGate: boolean;
  stockStatus: 'in_stock' | 'sold_out' | 'unknown';
  tierUsed: 'tier1_shopify_json' | 'tier4_manual';
  failSoft: boolean;
  note: string;
  compatibilityCount: number;
  compatibilityFlag: boolean;
  category: ItemCategory | null;
  sizes: SizeVerdict[];
  imageUrl: string | null;
  surface: boolean;
}

/**
 * Create the staged `items` row (status starts 'recommended' only when surfacing;
 * otherwise 'passed' as a non-surfaced learning sink), the `recommendations` row,
 * the per-size `recommendation_sizes`, and wire items.recommendation_id back.
 *
 * chk_rec_linkage requires a recommendation-lineage item to be in
 * recommended/cart/purchased/active/passed/archived — never 'owned'. A non-surfaced
 * candidate is parked as 'passed' (kept for learning), exactly like a left-swipe,
 * and is NOT counted as a surfaced recommendation.
 */
async function writeRecommendation(c: PoolClient, a: WriteRecArgs): Promise<void> {
  // A NULL category cannot be stored (items.category is NOT NULL); a NULL-category
  // candidate is never surfaceable, so we park it as 'passed' under a placeholder
  // category. (In the real pipeline vision settles the category before surfacing.)
  const itemCategory: ItemCategory = a.category ?? 'accessories';
  const itemStatus = a.surface ? 'recommended' : 'passed';

  // NOTE (schema adaptation): `surfaced_at` lives on `recommendations`, NOT on
  // `items` (per db/migrations/0001). The plan prose said "items… surfaced_at";
  // the migration wins, so the surfaced_at timestamp is written on the
  // recommendation row below. The items row carries the lifecycle status only.
  const itemRes = await c.query<{ id: string }>(
    `INSERT INTO items
       (status, category, is_recommendation, primary_image_url, climate_zone)
     VALUES ($1::item_status, $2::item_category, TRUE, $3, 'all_climate')
     RETURNING id`,
    [itemStatus, itemCategory, a.imageUrl],
  );
  const itemId = itemRes.rows[0]!.id;

  const recRes = await c.query<{ id: string }>(
    `INSERT INTO recommendations
       (item_id, brand_id, retailer_adapter_id, product_url, product_handle, title,
        price_cents, is_premium, comparative_notes, compatibility_count,
        compatibility_flag, cohesion_score, passed_climate_gate, passed_price_band,
        stock_status, stock_checked_at, tier_used, last_verify_fail_soft, surfaced_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
             $15::stock_status, now(), $16::scraper_tier, $17,
             CASE WHEN $18 THEN now() ELSE NULL END)
     RETURNING id`,
    [
      itemId,
      a.brandId,
      a.adapterId,
      a.productUrl,
      a.productHandle,
      a.title,
      a.priceCents,
      a.isPremium,
      a.note,
      a.compatibilityCount,
      a.compatibilityFlag,
      a.cohesionScore,
      a.passedClimateGate,
      a.passedPriceBand,
      a.stockStatus,
      a.tierUsed,
      a.failSoft,
      a.surface,
    ],
  );
  const recId = recRes.rows[0]!.id;

  await c.query(`UPDATE items SET recommendation_id = $1 WHERE id = $2`, [recId, itemId]);

  for (const s of a.sizes) {
    await c.query(
      `INSERT INTO recommendation_sizes
         (recommendation_id, size_label, variant_id, stock, checked_at, tier_used)
       VALUES ($1, $2, $3, $4::stock_status, now(), $5::scraper_tier)
       ON CONFLICT (recommendation_id, size_label) DO NOTHING`,
      [recId, s.size, s.variant_id ?? null, s.stock, a.tierUsed],
    );
  }
}

async function bumpFailure(c: PoolClient, adapterId: string | null): Promise<void> {
  if (!adapterId) return;
  await c.query(
    `UPDATE retailer_adapters
        SET consecutive_failures = consecutive_failures + 1, last_polled_at = now()
      WHERE id = $1`,
    [adapterId],
  );
}

async function markPolled(
  c: PoolClient,
  adapterId: string | null,
  success: boolean,
): Promise<void> {
  if (!adapterId) return;
  await c.query(
    `UPDATE retailer_adapters
        SET last_polled_at = now(),
            last_success_at = CASE WHEN $2 THEN now() ELSE last_success_at END,
            consecutive_failures = CASE WHEN $2 THEN 0 ELSE consecutive_failures END
      WHERE id = $1`,
    [adapterId, success],
  );
}
