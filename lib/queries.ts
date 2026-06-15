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
 * Budget snapshot: confirmed spend = Σ budget_ledger.amount_cents; potential =
 * not-yet-spent cart + pending (deduped by item — see lib/format.potentialCents).
 * Spent is real now; potential is 0 until cart/purchase parts land.
 */
export const getBudget = unstable_cache(
  async (): Promise<Budget> => {
    const pool = getPool();
    const [ledger, prefs, potential] = await Promise.all([
      pool.query(
        `SELECT COALESCE(SUM(amount_cents), 0)::int AS spent_cents FROM budget_ledger`,
      ),
      pool.query(
        `SELECT total_budget_cents FROM preferences ORDER BY updated_at DESC LIMIT 1`,
      ),
      // Potential = open cart lines + clicked-but-unconfirmed purchase clicks,
      // deduped by item_id so a clicked cart item is counted ONCE (in pending).
      pool.query(
        `WITH pending AS (
           SELECT DISTINCT ON (pc.item_id) pc.item_id,
                  COALESCE(pc.price_cents_at_click, 0) AS cents
           FROM purchase_clicks pc
           WHERE pc.confirmed_purchased IS NULL
           ORDER BY pc.item_id, pc.clicked_at DESC
         ),
         cart_open AS (
           SELECT c.item_id, COALESCE(r.price_cents, 0) AS cents
           FROM cart c
           LEFT JOIN recommendations r ON r.item_id = c.item_id
           WHERE c.removed_at IS NULL
             AND c.item_id NOT IN (SELECT item_id FROM pending)
         )
         SELECT COALESCE(
                  (SELECT SUM(cents) FROM pending) +
                  (SELECT COALESCE(SUM(cents), 0) FROM cart_open),
                  0
                )::int AS potential_cents`,
      ),
    ]);
    return {
      total_budget_cents: prefs.rows[0]?.total_budget_cents ?? 0,
      spent_cents: ledger.rows[0]?.spent_cents ?? 0,
      potential_cents: potential.rows[0]?.potential_cents ?? 0,
    };
  },
  ['budget'],
  { tags: [TAGS.budget, TAGS.cart, TAGS.purchases, TAGS.prefs] },
);

// ----------------------------------------------------------------------------
// Discovery / cart / purchases / outfits — STUBS (filled in their own Parts).
// Signatures + TAGS are fixed now so callers and revalidation stay stable.
// ----------------------------------------------------------------------------

export const getDeck = unstable_cache(
  async (): Promise<unknown[]> => [],
  ['deck'],
  { tags: [TAGS.deck] },
);

export const getCart = unstable_cache(
  async (): Promise<unknown[]> => [],
  ['cart'],
  { tags: [TAGS.cart] },
);

export const getPurchasesPending = unstable_cache(
  async (): Promise<unknown[]> => [],
  ['purchases-pending'],
  { tags: [TAGS.purchases] },
);

/**
 * The persisted outfit batch for (suggested_for_date, climate_zone), each with its
 * head-to-toe slot stack. Selects NO price column (outfits are owned/active items).
 * Ordered by cohesion_score desc; archived items are excluded so a mid-pending
 * archive drops the outfit from "today".
 */
export const getOutfitsForClimate = (
  date: string,
  zone: 'chicago_cold' | 'miami_warm' | 'all_climate',
) =>
  unstable_cache(
    async (): Promise<OutfitView[]> => {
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
    },
    ['outfits', date, zone],
    { tags: [TAGS.outfits] },
  )();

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
