// Adapter contract (spec §715, verbatim shapes) + the local-build config shapes.
//
// Failure semantics live in the RETURN TYPE, never in exceptions: an adapter MUST
// fail soft (catch all, return cache-or-unknown). `fail_soft` distinguishes a real
// `unknown` (clean feed with no stock signal, or a tier-4 manual unknown) from a
// fail-soft `unknown` (the scrape errored).
import type { ScraperTier, StockStatus } from '@wardrobe/db/ztypes.js';

export type { StockStatus, ScraperTier };

/** One per-size availability verdict (option1 = size, available bool). */
export interface SizeVerdict {
  size: string;
  variant_id?: string;
  stock: StockStatus;
}

/** Hydrated product facts (never overwrites a user edit downstream). */
export interface ProductFacts {
  title?: string;
  price_cents?: number;
  currency?: string;
  product_handle?: string;
}

/** The single adapter return shape (spec §715). */
export interface VerifyResult {
  tier: ScraperTier;
  sizes: SizeVerdict[];
  facts?: ProductFacts;
  manual_link?: string; // tier4 only
  fail_soft: boolean; // TRUE if cache/unknown returned due to error
  source: 'live' | 'cache' | 'manual';
}

/** What an adapter needs to verify one product. `fetchImpl` is always injected. */
export interface VerifyInput {
  baseUrl: string;
  productHandle: string;
  /** Free-text query used to build a tier-4 deep link (optional). */
  query?: string;
  /** Injected fetch (tests pass the fixture; the app passes the polite fetcher). */
  fetchImpl: typeof fetch;
}

export interface RetailerAdapter {
  readonly tier: ScraperTier;
  /** MUST fail soft: never throws; returns cached-or-unknown on any error. */
  verify(input: VerifyInput): Promise<VerifyResult>;
}

// --- Config shapes (Zod-validatable; invalid config disables the adapter) ----

/** tier1_shopify_json config (spec §737). */
export interface Tier1Config {
  collection_path: string; // '/collections/all/products.json'
  page_limit: number; // 250
  size_option_index: number; // 1 (option1)
  user_agent: string; // mandatory real-browser UA
  handle_js_template?: string; // '/products/{handle}.js' fallback (cart re-checks)
}

/** tier4_manual config (spec §737): deep_link_template only. */
export interface Tier4Config {
  deep_link_template: string; // e.g. 'https://shop.x.com/search?q={query}'
  user_agent?: string;
}
