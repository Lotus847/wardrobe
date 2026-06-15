// stock-verify-local — re-verify recommended/cart tier-1 recommendations whose
// stock is older than the adapter interval (spec §756). Tier-1 brands are
// re-fetched (fixture in tests / live in app) and their per-size verdicts + the
// recommendation-level rollup are refreshed; TIER-4 rows are skipped (never
// fetched). Fail-soft: a feed error leaves the existing stock untouched (cache),
// never throws. The cart is never auto-removed on a flip to sold_out — the row
// stays and the UI flags it.
import type { Pool, PoolClient } from 'pg';
import type { Job } from '@wardrobe/db/types.js';
import { getWorkerPool } from '@wardrobe/db/client.js';
import { politeFetch } from '../scraper/fetcher.js';
import { rollupStockStatus } from '../scraper/rollup.js';
import { listShopifyCandidates } from '../scraper/adapters/tier1-shopify.js';
import type { SizeVerdict, Tier1Config } from '../scraper/types.js';

type Db = Pool | PoolClient;

export interface StockVerifyOptions {
  fetchImpl?: typeof fetch;
  honorRobots?: boolean;
  /** Re-verify rows whose stock_checked_at is older than this many seconds. */
  staleSeconds?: number;
}

const DEFAULT_STALE_SECONDS = 3600;

function isPool(db: Db): db is Pool {
  return typeof (db as PoolClient).release !== 'function';
}

export async function stockVerifyLocal(
  _job: Job,
  db?: Db,
  opts: StockVerifyOptions = {},
): Promise<void> {
  const target: Db = db ?? getWorkerPool();
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const staleSeconds = opts.staleSeconds ?? DEFAULT_STALE_SECONDS;

  if (isPool(target)) {
    const client = await target.connect();
    try {
      await client.query('BEGIN');
      await reverify(client, fetchImpl, staleSeconds);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } else {
    await reverify(target, fetchImpl, staleSeconds);
  }
}

interface StaleRec {
  rec_id: string;
  product_handle: string | null;
  base_url: string | null;
  config: Record<string, unknown> | null;
  adapter_id: string | null;
}

async function reverify(
  c: PoolClient,
  fetchImpl: typeof fetch,
  staleSeconds: number,
): Promise<void> {
  // Tier-1 recommendations that are stale and still on the active surface (recommended/cart).
  const { rows } = await c.query(
    `SELECT r.id AS rec_id, r.product_handle, a.base_url, a.config, a.id AS adapter_id
       FROM recommendations r
       JOIN items i ON i.id = r.item_id
       JOIN retailer_adapters a ON a.id = r.retailer_adapter_id
      WHERE r.tier_used = 'tier1_shopify_json'
        AND i.status IN ('recommended','cart')
        AND (r.stock_checked_at IS NULL
             OR r.stock_checked_at < now() - ($1 || ' seconds')::interval)`,
    [staleSeconds],
  );
  const stale = rows as StaleRec[];

  // Group feed fetches by base_url so we fetch each store's feed once.
  const feedCache = new Map<string, ReturnType<typeof listShopifyCandidates> | null>();

  for (const rec of stale) {
    if (!rec.base_url || !rec.product_handle) continue;
    const config = (rec.config ?? {}) as unknown as Tier1Config;
    const collectionPath = config.collection_path ?? '/collections/all/products.json';
    const ua = config.user_agent ?? 'Mozilla/5.0';
    const pageLimit = config.page_limit ?? 250;

    let candidates = feedCache.get(rec.base_url);
    if (candidates === undefined) {
      const url = rec.base_url.replace(/\/$/, '') + collectionPath + `?limit=${pageLimit}`;
      const res = await politeFetch(url, {
        userAgent: ua,
        fetchImpl,
        maxRetries: 1,
        retryDelayMs: 100,
      });
      candidates = res.ok && res.body != null ? listShopifyCandidates(res.body) : null;
      feedCache.set(rec.base_url, candidates);
    }
    if (!candidates) continue; // fail-soft: leave existing stock (cache)

    const match = candidates.find((p) => p.facts.product_handle === rec.product_handle);
    if (!match) continue; // product gone from feed → leave cache, fail soft

    await applyVerdicts(c, rec.rec_id, match.sizes);
  }
}

async function applyVerdicts(
  c: PoolClient,
  recId: string,
  sizes: SizeVerdict[],
): Promise<void> {
  for (const s of sizes) {
    await c.query(
      `INSERT INTO recommendation_sizes
         (recommendation_id, size_label, variant_id, stock, checked_at, tier_used)
       VALUES ($1, $2, $3, $4::stock_status, now(), 'tier1_shopify_json')
       ON CONFLICT (recommendation_id, size_label) DO UPDATE
         SET stock = EXCLUDED.stock, checked_at = now(),
             variant_id = COALESCE(EXCLUDED.variant_id, recommendation_sizes.variant_id),
             tier_used = 'tier1_shopify_json'`,
      [recId, s.size, s.variant_id ?? null, s.stock],
    );
  }

  const rollup = rollupStockStatus(sizes, { tier: 'tier1_shopify_json', failSoft: false });
  await c.query(
    `UPDATE recommendations
        SET stock_status = $2::stock_status, stock_checked_at = now(),
            tier_used = 'tier1_shopify_json', last_verify_fail_soft = $3, updated_at = now()
      WHERE id = $1`,
    [recId, rollup.stock_status, rollup.last_verify_fail_soft],
  );
}
