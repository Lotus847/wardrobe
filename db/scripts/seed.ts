// Task S1 — seed the demo wardrobe so the app is populated on first load
// (fully local, no accounts). Inserts:
//   • the single `preferences` row (spec §A taste anchors / budget / climate)
//   • seed `brands` (spec §B allowlist: 5 tier1 allowlisted + 5 tier4 manual)
//   • seed `retailer_adapters` (one tier1 per tier1 brand + one tier4 deep-link)
//   • 14 owned items spanning all six categories, each with a /placeholder swatch
//     image and per-attribute `item_attributes` rows (incl. NULL brand/size chip
//     rows for ~half the items so the "scan the tag" chip UI is demonstrable).
//
// Idempotent: returns early if owned items already exist; brands/adapters use
// ON CONFLICT DO NOTHING on their natural UNIQUE keys; the preferences row is
// only inserted when the table is empty. Safe to re-run.
//
// Callable two ways:
//   • seed(client)  — tests pass a pg.PoolClient inside a rolled-back tx.
//   • seed()        — `pnpm dev` / `pnpm seed` call it with no args; it connects
//                     via DATABASE_URL_UNPOOLED, runs, and owns the pool lifecycle.
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const { Pool } = pg;
type PoolClient = pg.PoolClient;
type Queryable = Pick<pg.Pool, 'query'> | Pick<PoolClient, 'query'>;

// --- Neutral-anchored palette (spec §A: black/white/grey/navy/olive/tan/cream) -
const HEX = {
  navy: '#2E3138',
  charcoal: '#36393B',
  white: '#F2F0EA',
  olive: '#5A5A3C',
  tan: '#C8B79E',
  black: '#1A1A1A',
  grey: '#8A8D8F',
  cream: '#E9E2D0',
} as const;

interface SeedItem {
  category: 'tops' | 'bottoms' | 'outerwear' | 'shoes' | 'hats' | 'accessories';
  label: string;          // human label, also the placeholder ?l= caption
  slug: string;           // stable natural key portion of the placeholder URL
  style: string;
  fit: string | null;
  material: string | null;
  pattern: string | null;
  dominantHex: string;
  secondaryHex: string | null;
  formalityRank: number;  // 1=gym .. 5=nice_dinner
  climate: 'chicago_cold' | 'miami_warm' | 'all_climate';
  wearCount: number;
  worn: boolean;          // last_worn_at populated when true
  chipState: boolean;     // emit NULL brand/size chip-state attribute rows
}

// 14 owned items: tops x4, bottoms x3, outerwear x2, shoes x2, hats x1, accessories x2.
const ITEMS: SeedItem[] = [
  // --- tops x4 ---
  { category: 'tops', label: 'White Crew Tee', slug: 'white-crew-tee', style: 'minimal', fit: 'fitted-within-reason', material: 'cotton', pattern: 'solid', dominantHex: HEX.white, secondaryHex: null, formalityRank: 1, climate: 'all_climate', wearCount: 22, worn: true, chipState: true },
  { category: 'tops', label: 'Navy Gym Tee', slug: 'navy-gym-tee', style: 'athletic', fit: 'fitted-within-reason', material: 'poly-blend', pattern: 'solid', dominantHex: HEX.navy, secondaryHex: null, formalityRank: 1, climate: 'all_climate', wearCount: 15, worn: true, chipState: true },
  { category: 'tops', label: 'Grey Henley', slug: 'grey-henley', style: 'clean-lines', fit: 'tapered', material: 'cotton', pattern: 'solid', dominantHex: HEX.grey, secondaryHex: null, formalityRank: 2, climate: 'all_climate', wearCount: 6, worn: true, chipState: false },
  { category: 'tops', label: 'White Oxford Shirt', slug: 'white-oxford-shirt', style: 'smart-casual', fit: 'straight', material: 'oxford-cotton', pattern: 'solid', dominantHex: HEX.white, secondaryHex: null, formalityRank: 4, climate: 'all_climate', wearCount: 0, worn: false, chipState: false },
  // --- bottoms x3 ---
  { category: 'bottoms', label: 'Charcoal Tapered Chinos', slug: 'charcoal-tapered-chinos', style: 'smart-casual', fit: 'tapered', material: 'cotton-twill', pattern: 'solid', dominantHex: HEX.charcoal, secondaryHex: null, formalityRank: 3, climate: 'all_climate', wearCount: 9, worn: true, chipState: true },
  { category: 'bottoms', label: 'Olive Slim Trousers', slug: 'olive-slim-trousers', style: 'minimal', fit: 'tapered', material: 'cotton-twill', pattern: 'solid', dominantHex: HEX.olive, secondaryHex: null, formalityRank: 3, climate: 'all_climate', wearCount: 3, worn: true, chipState: false },
  { category: 'bottoms', label: 'Tan Linen Shorts', slug: 'tan-linen-shorts', style: 'relaxed-casual', fit: 'straight', material: 'linen', pattern: 'solid', dominantHex: HEX.tan, secondaryHex: null, formalityRank: 2, climate: 'miami_warm', wearCount: 4, worn: true, chipState: true },
  // --- outerwear x2 ---
  { category: 'outerwear', label: 'Navy Wool Topcoat', slug: 'navy-wool-topcoat', style: 'clean-lines', fit: 'straight', material: 'wool', pattern: 'solid', dominantHex: HEX.navy, secondaryHex: null, formalityRank: 5, climate: 'chicago_cold', wearCount: 2, worn: true, chipState: false },
  { category: 'outerwear', label: 'Grey Zip Hoodie', slug: 'grey-zip-hoodie', style: 'athletic', fit: 'fitted-within-reason', material: 'fleece', pattern: 'solid', dominantHex: HEX.grey, secondaryHex: HEX.charcoal, formalityRank: 2, climate: 'chicago_cold', wearCount: 18, worn: true, chipState: true },
  // --- shoes x2 ---
  { category: 'shoes', label: 'White Leather Sneakers', slug: 'white-leather-sneakers', style: 'minimal', fit: null, material: 'leather', pattern: 'solid', dominantHex: HEX.white, secondaryHex: HEX.cream, formalityRank: 3, climate: 'all_climate', wearCount: 30, worn: true, chipState: false },
  { category: 'shoes', label: 'Black Wool Runners', slug: 'black-wool-runners', style: 'athletic', fit: null, material: 'wool-knit', pattern: 'solid', dominantHex: HEX.black, secondaryHex: null, formalityRank: 1, climate: 'all_climate', wearCount: 11, worn: true, chipState: true },
  // --- hats x1 ---
  { category: 'hats', label: 'Olive 5-Panel Cap', slug: 'olive-5-panel-cap', style: 'athletic-preppy', fit: null, material: 'cotton-canvas', pattern: 'solid', dominantHex: HEX.olive, secondaryHex: null, formalityRank: 1, climate: 'all_climate', wearCount: 7, worn: true, chipState: false },
  // --- accessories x2 ---
  { category: 'accessories', label: 'Tan Leather Belt', slug: 'tan-leather-belt', style: 'minimal', fit: null, material: 'leather', pattern: 'solid', dominantHex: HEX.tan, secondaryHex: null, formalityRank: 3, climate: 'all_climate', wearCount: 0, worn: false, chipState: true },
  { category: 'accessories', label: 'Charcoal Knit Beanie', slug: 'charcoal-knit-beanie', style: 'clean-lines', fit: null, material: 'wool-knit', pattern: 'solid', dominantHex: HEX.charcoal, secondaryHex: null, formalityRank: 1, climate: 'chicago_cold', wearCount: 5, worn: true, chipState: false },
];

// --- Brands (spec §B). is_premium/is_allowlisted/tier per the allowlist table. --
interface SeedBrand {
  name: string;
  store: string;        // homepage_url AND tier1 adapter base_url
  retailer: string;     // retailer_adapters.retailer_name
  tier: 'tier1_shopify_json' | 'tier4_manual';
  isPremium: boolean;
  isAllowlisted: boolean;
}

const BRANDS: SeedBrand[] = [
  // tier1 — allowlisted (deliberate, vetted seed decision)
  { name: 'Aimé Leon Dore', store: 'https://www.aimeleondore.com', retailer: 'Aimé Leon Dore', tier: 'tier1_shopify_json', isPremium: true, isAllowlisted: true },
  { name: 'Todd Snyder', store: 'https://www.toddsnyder.com', retailer: 'Todd Snyder', tier: 'tier1_shopify_json', isPremium: false, isAllowlisted: true },
  { name: 'Taylor Stitch', store: 'https://www.taylorstitch.com', retailer: 'Taylor Stitch', tier: 'tier1_shopify_json', isPremium: false, isAllowlisted: true },
  { name: 'Allbirds', store: 'https://www.allbirds.com', retailer: 'Allbirds', tier: 'tier1_shopify_json', isPremium: false, isAllowlisted: true },
  { name: 'UntuckIt', store: 'https://www.untuckit.com', retailer: 'UntuckIt', tier: 'tier1_shopify_json', isPremium: false, isAllowlisted: true },
  // tier4 — NOT allowlisted (deep-link manual only)
  { name: 'Lululemon', store: 'https://shop.lululemon.com', retailer: 'Lululemon', tier: 'tier4_manual', isPremium: false, isAllowlisted: false },
  { name: 'Buck Mason', store: 'https://www.buckmason.com', retailer: 'Buck Mason', tier: 'tier4_manual', isPremium: false, isAllowlisted: false },
  { name: 'Bonobos', store: 'https://bonobos.com', retailer: 'Bonobos', tier: 'tier4_manual', isPremium: false, isAllowlisted: false },
  { name: 'Abercrombie & Fitch', store: 'https://www.abercrombie.com', retailer: 'Abercrombie & Fitch', tier: 'tier4_manual', isPremium: false, isAllowlisted: false },
  { name: 'Uniqlo', store: 'https://www.uniqlo.com/us/en', retailer: 'Uniqlo', tier: 'tier4_manual', isPremium: false, isAllowlisted: false },
];

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** Build the local /placeholder swatch URL: solid `c` rectangle + `l` label. */
function placeholderUrl(slug: string, hex: string, label: string): string {
  const c = hex.replace('#', '');
  return `/placeholder/${slug}?c=${c}&l=${encodeURIComponent(label)}`;
}

/**
 * Insert the full demo wardrobe. Idempotent. `db` is any object with `.query`
 * (a pg.Pool or a checked-out PoolClient inside a transaction).
 */
export async function seedWith(db: Queryable): Promise<void> {
  // Idempotency guard: bail out if owned items already exist.
  const existing = await db.query<{ count: string }>(
    `SELECT count(*) FROM items WHERE status = 'owned'`,
  );
  if (Number(existing.rows[0]?.count ?? '0') > 0) {
    return;
  }

  // --- retailer_adapters (must precede brands for the FK wiring) -------------
  // One tier1 adapter per tier1 brand + one tier4 deep-link adapter. Keyed on
  // retailer_name UNIQUE so re-runs are no-ops.
  const adapterIdByRetailer = new Map<string, string>();
  for (const b of BRANDS) {
    const config =
      b.tier === 'tier1_shopify_json'
        ? {
            collection_path: '/collections/all/products.json',
            page_limit: 250,
            size_option_index: 1,
            user_agent: BROWSER_UA,
          }
        : {
            // tier4 deep-link only — never automated; user eyeballs stock.
            deep_link_template: `${b.store}/search?q={query}`,
            user_agent: BROWSER_UA,
          };

    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO retailer_adapters
         (retailer_name, base_url, tier, config, enabled, min_poll_interval_seconds)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       ON CONFLICT (retailer_name) DO NOTHING
       RETURNING id`,
      [
        b.retailer,
        b.store,
        b.tier,
        JSON.stringify(config),
        b.tier === 'tier1_shopify_json', // tier1 enabled; tier4 disabled (manual)
        3600,
      ],
    );
    let id = rows[0]?.id;
    if (!id) {
      // Already present (conflict): look up its id for the FK wiring.
      const found = await db.query<{ id: string }>(
        `SELECT id FROM retailer_adapters WHERE retailer_name = $1`,
        [b.retailer],
      );
      id = found.rows[0]?.id;
    }
    if (id) adapterIdByRetailer.set(b.retailer, id);
  }

  // --- brands ----------------------------------------------------------------
  // Keyed on name UNIQUE. Wire retailer_adapter_id; anchors collected for prefs.
  const brandIdByName = new Map<string, string>();
  const anchorBrandIds: string[] = [];
  for (const b of BRANDS) {
    const adapterId = adapterIdByRetailer.get(b.retailer) ?? null;
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO brands
         (name, homepage_url, homepage_verified_at, sample_product_verified_at,
          discovery_source, is_allowlisted, is_known, detected_tier, is_premium,
          retailer_adapter_id)
       VALUES ($1, $2, now(), now(), 'seed', $3, TRUE, $4, $5, $6)
       ON CONFLICT (name) DO NOTHING
       RETURNING id`,
      [b.name, b.store, b.isAllowlisted, b.tier, b.isPremium, adapterId],
    );
    let id = rows[0]?.id;
    if (!id) {
      const found = await db.query<{ id: string }>(
        `SELECT id FROM brands WHERE name = $1`,
        [b.name],
      );
      id = found.rows[0]?.id;
    }
    if (id) {
      brandIdByName.set(b.name, id);
      // Anchor brands = the allowlisted tier1 taste anchors (novelty seeds).
      if (b.isAllowlisted) anchorBrandIds.push(id);
    }
  }

  // --- preferences (exactly one row; spec §A) --------------------------------
  const prefsExisting = await db.query<{ count: string }>(
    `SELECT count(*) FROM preferences`,
  );
  if (Number(prefsExisting.rows[0]?.count ?? '0') === 0) {
    await db.query(
      `INSERT INTO preferences
         (preferred_styles, preferred_colors, preferred_fits, anchor_brand_ids,
          aesthetic_notes, build_notes,
          total_budget_cents, price_band_low_cents, price_band_high_cents,
          home_climate, school_climate, learning_rate)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        ['minimal', 'sleek', 'athletic-preppy', 'clean-lines'],
        ['black', 'white', 'grey', 'navy', 'olive', 'tan/khaki', 'cream', 'earth-tones'],
        ['fitted-within-reason', 'tapered', 'straight'],
        anchorBrandIds,
        'minimal/sleek, gym-involved lifestyle, clean lines, not overdressed vs friends',
        'athletic/burly build, recently lost weight, standard sizing reads boxy — want form-fitting-within-reason; avoid boxy/oversized',
        100000,
        4000,
        18000,
        'chicago_cold',
        'miami_warm',
        0.2,
      ],
    );
  }

  // --- owned items + their item_attributes -----------------------------------
  for (const it of ITEMS) {
    const imageUrl = placeholderUrl(it.slug, it.dominantHex, it.label);

    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO items
         (status, category, dominant_color_hex, secondary_color_hex, pattern,
          style, fit, material, climate_zone, formality_rank, is_recommendation,
          primary_image_url, wear_count, last_worn_at, cataloged_at)
       VALUES ('owned', $1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, $10, $11, $12, now())
       RETURNING id`,
      [
        it.category,
        it.dominantHex,
        it.secondaryHex,
        it.pattern,
        it.style,
        it.fit,
        it.material,
        it.climate,
        it.formalityRank,
        imageUrl,
        it.wearCount,
        it.worn ? new Date() : null,
      ],
    );
    const itemId = rows[0]!.id;

    // Per-attribute {value, confidence, source} provenance rows.
    type Attr = {
      name: string;
      value: string | null;
      confidence: 'high' | 'medium' | 'low';
      source: 'garment_photo' | 'tag_photo' | 'inferred' | 'user_edited' | 'retailer';
      needsConfirmation: boolean;
    };
    const attrs: Attr[] = [
      // dominant_color: inferred, high confidence, confirmed (spec)
      { name: 'dominant_color', value: it.dominantHex, confidence: 'high', source: 'inferred', needsConfirmation: false },
      // category/style mirror the resolved columns, user-confirmed
      { name: 'category', value: it.category, confidence: 'high', source: 'user_edited', needsConfirmation: false },
      { name: 'style', value: it.style, confidence: 'high', source: 'user_edited', needsConfirmation: false },
    ];
    if (it.fit) {
      attrs.push({ name: 'fit', value: it.fit, confidence: 'high', source: 'user_edited', needsConfirmation: false });
    }
    if (it.chipState) {
      // NULL brand/size chip-state rows: surfaces the "scan the tag" prompt
      // rather than a fabricated guess. NEVER fabricate brand/size.
      attrs.push({ name: 'brand', value: null, confidence: 'low', source: 'inferred', needsConfirmation: false });
      attrs.push({ name: 'size', value: null, confidence: 'low', source: 'inferred', needsConfirmation: false });
    }

    for (const a of attrs) {
      await db.query(
        `INSERT INTO item_attributes
           (item_id, attr_name, value, confidence, source, needs_confirmation)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (item_id, attr_name) DO NOTHING`,
        [itemId, a.name, a.value, a.confidence, a.source, a.needsConfirmation],
      );
    }
  }
}

/**
 * Public entrypoint. Pass a client/pool to reuse a caller-owned connection
 * (tests do this inside a rolled-back tx); pass nothing and it connects via
 * DATABASE_URL_UNPOOLED and owns the pool lifecycle (the `pnpm dev` path).
 */
export async function seed(db?: Queryable): Promise<void> {
  if (db) {
    await seedWith(db);
    return;
  }
  const url = process.env.DATABASE_URL_UNPOOLED;
  if (!url) {
    throw new Error('DATABASE_URL_UNPOOLED is required to seed.');
  }
  const pool = new Pool({ connectionString: url });
  try {
    await seedWith(pool);
  } finally {
    await pool.end();
  }
}

// CLI entry: `tsx db/scripts/seed.ts` -> loads .env.local, seeds, exits 0.
const isMain =
  !!process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  // db/scripts -> repo root is two levels up.
  const REPO_ROOT = resolve(__dirname, '..', '..');
  try {
    process.loadEnvFile?.(resolve(REPO_ROOT, '.env.local'));
  } catch {
    // .env.local may be absent; DATABASE_URL_UNPOOLED may still be set.
  }
  seed()
    .then(() => {
      console.log('[seed] demo wardrobe seeded (or already present).');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[seed] failed:', err);
      process.exit(1);
    });
}
