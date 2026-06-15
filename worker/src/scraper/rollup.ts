// rollup.ts — the SINGLE deterministic stock-rollup function (spec §750).
//
// Pure: takes the per-size verdicts written to recommendation_sizes plus the tier
// consulted and whether the contributing verification was fail-soft, and computes
// the recommendation-level rollup:
//   • in_stock  if ANY size is in stock
//   • sold_out  if ALL KNOWN sizes are sold out (and none in stock)
//   • unknown   otherwise (all-unknown, mixed sold/unknown, or empty)
import type { ScraperTier, SizeVerdict, StockStatus } from './types.js';

export interface RollupResult {
  stock_status: StockStatus;
  tier_used: ScraperTier;
  last_verify_fail_soft: boolean;
}

export interface RollupMeta {
  /** The tier that produced the verdicts (max tier consulted across sizes). */
  tier: ScraperTier;
  /** TRUE iff any contributing VerifyResult was fail-soft. */
  failSoft: boolean;
}

export function rollupStockStatus(
  sizes: SizeVerdict[],
  meta: RollupMeta,
): RollupResult {
  const anyInStock = sizes.some((s) => s.stock === 'in_stock');
  const anyUnknown = sizes.some((s) => s.stock === 'unknown');
  const hasAny = sizes.length > 0;

  let stock_status: StockStatus;
  if (anyInStock) {
    stock_status = 'in_stock';
  } else if (hasAny && !anyUnknown) {
    // Non-empty and every known size is sold_out (no in_stock, no unknown).
    stock_status = 'sold_out';
  } else {
    // Empty, all-unknown, or mixed sold/unknown.
    stock_status = 'unknown';
  }

  return {
    stock_status,
    tier_used: meta.tier,
    last_verify_fail_soft: meta.failSoft,
  };
}
