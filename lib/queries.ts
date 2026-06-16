// Tagged read layer. Every query is wrapped in `unstable_cache` keyed by a stable
// cache key + a revalidation TAG, so a Server Action can `revalidateTag('wardrobe')`
// (etc.) to bust exactly the reads it invalidated. Reads go through the POOLED
// endpoint via getPool() (Node runtime only).
//
// Wardrobe reads (W1) are real here. The discovery/cart/purchases/outfits reads
// are stubs returning [] until their respective Parts (5/6/8/9) fill them in;
// their TAGS + signatures are fixed now so callers and revalidation are stable.
import { unstable_cache, revalidateTag } from 'next/cache';
import { getPool } from './db';
import { potentialCentsTx } from './buy-flow';

export const TAGS = {
  // Phase-0 legacy tags (kept so existing stubs/routes stay valid).
  items: 'items',
  jobs: 'jobs',
  // Part 4+ feature tags.
  wardrobe: 'wardrobe',
  deck: 'deck',
  cart: 'cart',
  purchases: 'purchases',
  outfits: 'outfits',
  prefs: 'prefs',
  budget: 'budget',
} as const;

// ----------------------------------------------------------------------------
// Row shapes (what the app consumes). These mirror the real schema columns from
// db/migrations/0001_canonical_schema.sql — NOT plan prose where they differ.
// ----------------------------------------------------------------------------

export type ItemCategory =
  | 'tops'
  | 'bottoms'
  | 'outerwear'
  | 'shoes'
  | 'hats'
  | 'accessories';

/** climate_zone enum (db/migrations/0001_canonical_schema.sql). */
export type ClimateZone = 'chicago_cold' | 'miami_warm' | 'all_climate';

export type AttrConfidence = 'high' | 'medium' | 'low';
export type AttrSource =
  | 'garment_photo'
  | 'tag_photo'
  | 'inferred'
  | 'user_edited'
  | 'retailer';

/** One {value, confidence, source} provenance row from item_attributes. */
export interface ItemAttribute {
  id: string;
  attr_name: string;
  value: string | null;
  confidence: AttrConfidence;
  source: AttrSource;
  needs_confirmation: boolean;
}

/**
 * A wardrobe card row. Deliberately NO price column — owned items carry no price;
 * price lives only on the buy side (recommendations / budget ledger).
 */
export interface WardrobeItem {
  id: string;
  status: 'owned' | 'active';
  category: ItemCategory;
  brand_id: string | null;
  brand_name: string | null;
  size: string | null;
  dominant_color_hex: string | null;
  secondary_color_hex: string | null;
  pattern: string | null;
  style: string | null;
  fit: string | null;
  material: string | null;
  climate_zone: 'chicago_cold' | 'miami_warm' | 'all_climate';
  formality_rank: number | null;
  primary_image_url: string | null;
  back_image_url: string | null;
  tag_image_url: string | null;
  wear_count: number;
  last_worn_at: string | null;
  /** Aggregated provenance rows (for the chip / scan-the-tag UI). */
  attributes: ItemAttribute[];
}

export interface Preferences {
  id: string;
  preferred_styles: string[];
  preferred_colors: string[];
  preferred_fits: string[];
  anchor_brand_ids: string[];
  aesthetic_notes: string | null;
  build_notes: string | null;
  total_budget_cents: number;
  price_band_low_cents: number;
  price_band_high_cents: number;
  home_climate: 'chicago_cold' | 'miami_warm' | 'all_climate';
  school_climate: 'chicago_cold' | 'miami_warm' | 'all_climate';
  learning_rate: number;
}

export interface Budget {
  total_budget_cents: number;
  spent_cents: number;
  potential_cents: number;
}

export type ScraperTier =
  | 'tier1_shopify_json'
  | 'tier2_jsonld'
  | 'tier2_embedded_state'
  | 'tier4_manual';

/**
 * A brand row as the settings screen consumes it for the known/allowlist toggle
 * list. `is_allowlisted` is the deliberate live-scrape authorization (NEVER set by
 * discovery); `is_known` MINUSes the brand from novelty discovery. `detected_tier`
 * is the exists-gate's advisory probe result (informational; a tier4 brand cannot be
 * live-scraped even if allowlisted).
 */
export interface SettingsBrand {
  id: string;
  name: string;
  is_allowlisted: boolean;
  is_known: boolean;
  is_premium: boolean;
  detected_tier: ScraperTier | null;
}

export type OutfitSlot =
  | 'top'
  | 'bottom'
  | 'outerwear'
  | 'shoes'
  | 'hat'
  | 'accessory';

export type ActivityContext = 'gym' | 'hangout' | 'nice_dinner';
export type OutfitDecision = 'accepted' | 'rejected' | 'pending';

/** One item as it appears inside an outfit's slot stack. Deliberately NO price. */
export interface OutfitSlotItem {
  slot: OutfitSlot;
  item_id: string;
  category: ItemCategory;
  dominant_color_hex: string | null;
  secondary_color_hex: string | null;
  style: string | null;
  fit: string | null;
  primary_image_url: string | null;
}

/** A persisted outfit + its head-to-toe slot stack (outfits screen read shape). */
export interface OutfitView {
  id: string;
  activity: ActivityContext;
  climate_zone: 'chicago_cold' | 'miami_warm' | 'all_climate';
  cohesion_score: number | null;
  llm_judge_notes: string | null;
  decision: OutfitDecision;
  suggested_for_date: string | null;
  items: OutfitSlotItem[];
}

// ----------------------------------------------------------------------------
// Wardrobe reads (W1) — REAL.
// ----------------------------------------------------------------------------

/**
 * All wardrobe-eligible items (owned + active), ordered by category then label,
 * each with its aggregated item_attributes rows and resolved brand name.
 * Selects NO price column.
 */
export const getWardrobeItems = unstable_cache(
  async (): Promise<WardrobeItem[]> => {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT
         i.id,
         i.status,
         i.category,
         i.brand_id,
         b.name AS brand_name,
         i.size,
         i.dominant_color_hex,
         i.secondary_color_hex,
         i.pattern,
         i.style,
         i.fit,
         i.material,
         i.climate_zone,
         i.formality_rank,
         i.primary_image_url,
         i.back_image_url,
         i.tag_image_url,
         i.wear_count,
         i.last_worn_at,
         COALESCE(
           (
             SELECT json_agg(
               json_build_object(
                 'id', a.id,
                 'attr_name', a.attr_name,
                 'value', a.value,
                 'confidence', a.confidence,
                 'source', a.source,
                 'needs_confirmation', a.needs_confirmation
               )
               ORDER BY a.attr_name
             )
             FROM item_attributes a
             WHERE a.item_id = i.id
           ),
           '[]'::json
         ) AS attributes
       FROM items i
       LEFT JOIN brands b ON b.id = i.brand_id
       WHERE i.status IN ('owned', 'active')
       ORDER BY i.category, i.created_at`,
    );
    return rows as WardrobeItem[];
  },
  ['wardrobe-items'],
  { tags: [TAGS.wardrobe] },
);

/** A single item + ALL its item_attributes (detail / chip view). */
export const getItem = (id: string) =>
  unstable_cache(
    async (): Promise<WardrobeItem | null> => {
      const pool = getPool();
      const { rows } = await pool.query(
        `SELECT
           i.id,
           i.status,
           i.category,
           i.brand_id,
           b.name AS brand_name,
           i.size,
           i.dominant_color_hex,
           i.secondary_color_hex,
           i.pattern,
           i.style,
           i.fit,
           i.material,
           i.climate_zone,
           i.formality_rank,
           i.primary_image_url,
           i.back_image_url,
           i.tag_image_url,
           i.wear_count,
           i.last_worn_at,
           COALESCE(
             (
               SELECT json_agg(
                 json_build_object(
                   'id', a.id,
                   'attr_name', a.attr_name,
                   'value', a.value,
                   'confidence', a.confidence,
                   'source', a.source,
                   'needs_confirmation', a.needs_confirmation
                 )
                 ORDER BY a.attr_name
               )
               FROM item_attributes a
               WHERE a.item_id = i.id
             ),
             '[]'::json
           ) AS attributes
         FROM items i
         LEFT JOIN brands b ON b.id = i.brand_id
         WHERE i.id = $1`,
        [id],
      );
      return (rows[0] as WardrobeItem) ?? null;
    },
    ['wardrobe-item', id],
    { tags: [TAGS.wardrobe] },
  )();

/** The single preferences row (taste anchors / budget / climate). */
export const getPreferences = unstable_cache(
  async (): Promise<Preferences | null> => {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT
         id, preferred_styles, preferred_colors, preferred_fits, anchor_brand_ids,
         aesthetic_notes, build_notes,
         total_budget_cents, price_band_low_cents, price_band_high_cents,
         home_climate, school_climate, learning_rate
       FROM preferences
       ORDER BY updated_at DESC
       LIMIT 1`,
    );
    const row = rows[0];
    if (!row) return null;
    return {
      ...row,
      learning_rate: Number(row.learning_rate),
    } as Preferences;
  },
  ['preferences'],
  { tags: [TAGS.prefs] },
);

/**
 * All brands for the settings toggle list, ordered by name. Surfaces the two
 * user-controlled flags (is_allowlisted, is_known) plus the advisory premium flag
 * and detected scraper tier. Tagged on prefs so a toggle re-reads the list.
 */
export const getSettingsBrands = unstable_cache(
  async (): Promise<SettingsBrand[]> => {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT id, name, is_allowlisted, is_known, is_premium, detected_tier
         FROM brands
        ORDER BY name`,
    );
    return rows as SettingsBrand[];
  },
  ['settings-brands'],
  { tags: [TAGS.prefs] },
);

/**
 * Budget snapshot: confirmed spend = Σ budget_ledger.amount_cents; potential =
 * not-yet-spent cart + pending (deduped by item — see lib/format.potentialCents).
 * Spent is real now; potential is 0 until cart/purchase parts land.
 */
export const getBudget = unstable_cache(
  async (): Promise<Budget> => {
    const pool = getPool();
    // Potential (open cart + pending clicks, deduped per item) is shared with the
    // X1 buy-flow tests via potentialCentsTx — single source of truth for the
    // count-once rule.
    const [ledger, prefs, potential] = await Promise.all([
      pool.query(
        `SELECT COALESCE(SUM(amount_cents), 0)::int AS spent_cents FROM budget_ledger`,
      ),
      pool.query(
        `SELECT total_budget_cents FROM preferences ORDER BY updated_at DESC LIMIT 1`,
      ),
      potentialCentsTx(pool),
    ]);
    return {
      total_budget_cents: prefs.rows[0]?.total_budget_cents ?? 0,
      spent_cents: ledger.rows[0]?.spent_cents ?? 0,
      potential_cents: potential,
    };
  },
  ['budget'],
  { tags: [TAGS.budget, TAGS.cart, TAGS.purchases, TAGS.prefs] },
);

// ----------------------------------------------------------------------------
// Discovery deck / cart / pending purchases (X1) — REAL.
// ----------------------------------------------------------------------------

export type StockStatus = 'in_stock' | 'sold_out' | 'unknown';

/** A discovery-deck candidate: the recommended item + its recommendation fields.
 *  Price IS shown here (the buy side). Shoes are excluded upstream at surfacing. */
export interface DeckItem {
  id: string;
  category: ItemCategory;
  dominant_color_hex: string | null;
  secondary_color_hex: string | null;
  style: string | null;
  fit: string | null;
  climate_zone: 'chicago_cold' | 'miami_warm' | 'all_climate';
  primary_image_url: string | null;
  recommendation_id: string;
  brand_name: string | null;
  product_url: string;
  title: string;
  price_cents: number | null;
  currency: string;
  is_premium: boolean;
  comparative_notes: string | null;
  compatibility_count: number | null;
  compatibility_flag: boolean;
  cohesion_score: number | null;
  stock_status: StockStatus;
  last_verify_fail_soft: boolean;
}

/** One per-size availability verdict (recommendation_sizes), for cart chips. */
export interface CartSize {
  size_label: string;
  stock: StockStatus;
}

/** An open cart line (status='cart', removed_at IS NULL) + its recommendation. */
export interface CartItem {
  id: string;
  category: ItemCategory;
  dominant_color_hex: string | null;
  secondary_color_hex: string | null;
  style: string | null;
  fit: string | null;
  primary_image_url: string | null;
  added_at: string;
  compatibility_flag: boolean;
  recommendation_id: string | null;
  brand_name: string | null;
  product_url: string | null;
  title: string | null;
  price_cents: number | null;
  currency: string | null;
  is_premium: boolean | null;
  stock_status: StockStatus | null;
  last_verify_fail_soft: boolean | null;
  /** Per-size availability verdicts (recommendation_sizes), ordered by label. */
  sizes: CartSize[];
}

/** A pending purchase (status='purchased' + its latest unconfirmed click). */
export interface PendingPurchase {
  id: string;
  category: ItemCategory;
  dominant_color_hex: string | null;
  style: string | null;
  fit: string | null;
  primary_image_url: string | null;
  brand_name: string | null;
  title: string | null;
  purchase_click_id: string;
  product_url: string;
  price_cents_at_click: number | null;
  clicked_at: string;
}

/** Recommended-lineage deck, ordered cohesion_score DESC (shoes excluded upstream). */
// NOT cached: discovery can populate recommendations out-of-band (worker/inline)
// and unstable_cache persists to .next/cache across restarts — a stale empty deck
// would stick. A per-request read is cheap for one user and always current.
export const getDeck = async (): Promise<DeckItem[]> => {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT
         i.id, i.category, i.dominant_color_hex, i.secondary_color_hex,
         i.style, i.fit, i.climate_zone, i.primary_image_url,
         r.id AS recommendation_id, b.name AS brand_name,
         r.product_url, r.title, r.price_cents, r.currency, r.is_premium,
         r.comparative_notes, r.compatibility_count, r.compatibility_flag,
         r.cohesion_score, r.stock_status, r.last_verify_fail_soft
       FROM items i
       JOIN recommendations r ON r.item_id = i.id
       LEFT JOIN brands b ON b.id = r.brand_id
       WHERE i.status = 'recommended'
       ORDER BY r.cohesion_score DESC NULLS LAST, i.created_at`,
    );
    return rows.map((r) => ({
      ...r,
      cohesion_score: r.cohesion_score == null ? null : Number(r.cohesion_score),
    })) as DeckItem[];
};

/** Open cart lane (status='cart'), newest first. */
export const getCart = unstable_cache(
  async (): Promise<CartItem[]> => {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT
         i.id, i.category, i.dominant_color_hex, i.secondary_color_hex,
         i.style, i.fit, i.primary_image_url,
         c.added_at, c.compatibility_flag,
         r.id AS recommendation_id, b.name AS brand_name,
         r.product_url, r.title, r.price_cents, r.currency, r.is_premium,
         r.stock_status, r.last_verify_fail_soft,
         COALESCE(
           (
             SELECT json_agg(
               json_build_object('size_label', rs.size_label, 'stock', rs.stock)
               ORDER BY rs.size_label
             )
             FROM recommendation_sizes rs
             WHERE rs.recommendation_id = r.id
           ),
           '[]'::json
         ) AS sizes
       FROM items i
       JOIN cart c ON c.item_id = i.id
       LEFT JOIN recommendations r ON r.item_id = i.id
       LEFT JOIN brands b ON b.id = r.brand_id
       WHERE i.status = 'cart' AND c.removed_at IS NULL
       ORDER BY c.added_at DESC`,
    );
    return rows as CartItem[];
  },
  ['cart'],
  { tags: [TAGS.cart] },
);

/** Pending-purchase lane: status='purchased' AND a still-unconfirmed buy click. */
export const getPurchasesPending = unstable_cache(
  async (): Promise<PendingPurchase[]> => {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT
         i.id, i.category, i.dominant_color_hex, i.style, i.fit, i.primary_image_url,
         b.name AS brand_name, r.title,
         pc.id AS purchase_click_id, pc.product_url,
         pc.price_cents_at_click, pc.clicked_at
       FROM items i
       JOIN LATERAL (
         SELECT id, product_url, price_cents_at_click, clicked_at
           FROM purchase_clicks
          WHERE item_id = i.id AND confirmed_purchased IS NULL
          ORDER BY clicked_at DESC
          LIMIT 1
       ) pc ON TRUE
       LEFT JOIN recommendations r ON r.item_id = i.id
       LEFT JOIN brands b ON b.id = r.brand_id
       WHERE i.status = 'purchased'
       ORDER BY pc.clicked_at DESC`,
    );
    return rows as PendingPurchase[];
  },
  ['purchases-pending'],
  { tags: [TAGS.purchases] },
);

/**
 * The persisted outfit batch for (suggested_for_date, climate_zone), each with its
 * head-to-toe slot stack. Selects NO price column (outfits are owned/active items).
 * Ordered by cohesion_score desc; archived items are excluded so a mid-pending
 * archive drops the outfit from "today".
 */
// NOT cached: /outfits lazy-generates during render then immediately re-reads.
// A cached read would return the stale pre-generation [] (revalidateTag is illegal
// mid-render, and the render-safe ensureOutfits deliberately does not revalidate).
// A per-request read is cheap for a single user and always reflects fresh rows.
export const getOutfitsForClimate = async (
  date: string,
  zone: 'chicago_cold' | 'miami_warm' | 'all_climate',
): Promise<OutfitView[]> => {
      const pool = getPool();
      const { rows } = await pool.query(
        `SELECT
           o.id,
           o.activity,
           o.climate_zone,
           o.cohesion_score,
           o.llm_judge_notes,
           o.decision,
           o.suggested_for_date,
           COALESCE(
             (
               SELECT json_agg(
                 json_build_object(
                   'slot', oi.slot,
                   'item_id', it.id,
                   'category', it.category,
                   'dominant_color_hex', it.dominant_color_hex,
                   'secondary_color_hex', it.secondary_color_hex,
                   'style', it.style,
                   'fit', it.fit,
                   'primary_image_url', it.primary_image_url
                 )
                 ORDER BY
                   CASE oi.slot
                     WHEN 'hat' THEN 0
                     WHEN 'top' THEN 1
                     WHEN 'outerwear' THEN 2
                     WHEN 'bottom' THEN 3
                     WHEN 'shoes' THEN 4
                     WHEN 'accessory' THEN 5
                     ELSE 6
                   END
               )
               FROM outfit_items oi
               JOIN items it ON it.id = oi.item_id
               WHERE oi.outfit_id = o.id
                 AND it.status <> 'archived'
             ),
             '[]'::json
           ) AS items
         FROM outfits o
         WHERE o.suggested_for_date = $1 AND o.climate_zone = $2
         ORDER BY o.cohesion_score DESC NULLS LAST, o.activity`,
        [date, zone],
      );
      return (rows as Array<Omit<OutfitView, 'cohesion_score'> & { cohesion_score: string | number | null }>).map(
        (r) => ({
          ...r,
          cohesion_score:
            r.cohesion_score == null ? null : Number(r.cohesion_score),
        }),
      ) as OutfitView[];
};

// ----------------------------------------------------------------------------
// Phase-0 legacy helpers (kept for the worker-status route; harmless).
// ----------------------------------------------------------------------------

/** Phase-0 stub: tagged read-wrapper for worker liveness. */
export const getWorkerLastSeen = unstable_cache(
  async (): Promise<string | null> => null,
  ['worker-last-seen'],
  { tags: [TAGS.jobs] },
);

export function bustItems(): void {
  revalidateTag(TAGS.items);
}
