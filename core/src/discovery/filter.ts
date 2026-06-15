// Discovery hard gates + comparative heuristic (spec §783 / §789). Pure, no DB, no
// network, NO LLM — the seeded allowlist IS the candidate set, so `comparativeNote`
// is a deterministic local heuristic string (price vs band, cohesion rank, stock),
// not an LLM rationale. The shoe / NULL-category exclusion is enforced HERE, at the
// single `surfaceable()` chokepoint (release-blocker).
import type { ClimateZone, ItemCategory, StockStatus } from '@wardrobe/db/ztypes.js';

/** A candidate product as the discovery run sees it (pre-surfacing). */
export interface DiscoveryProduct {
  /** NULL = vision could not categorize → non-surfaceable until categorized. */
  category: ItemCategory | null;
  price_cents: number;
  climate_zone: ClimateZone;
  /** brands.is_premium — the brand-level premium flag. */
  brand_is_premium: boolean;
  stock_status: StockStatus;
}

/** The slice of preferences the gates read. */
export interface DiscoveryPrefs {
  price_band_low_cents: number;
  price_band_high_cents: number;
}

/** N=10: at most one premium per ten standard pieces surfaced in a run (spec §783). */
export const PREMIUM_PER_STANDARD = 10;
/** 0 premium when remaining budget is below this floor (≈ one ceiling-priced item). */
export const PREMIUM_BUDGET_FLOOR_CENTS = 15000;
/** Compatibility heads-up threshold (~2): below this raise the "works with only N" flag. */
export const COMPAT_FLAG_THRESHOLD = 2;

export interface PriceClimateGateResult {
  passed_price_band: boolean;
  passed_climate_gate: boolean;
  is_premium: boolean;
}

/**
 * priceClimateGate (spec §783). `is_premium` iff price > ceiling OR the brand is
 * flagged premium. Premium pieces bypass ONLY the upper price bound — never the
 * lower floor. The climate gate accepts the product iff its zone equals the target
 * OR is `all_climate` (heavy outerwear tagged chicago_cold won't surface in miami).
 * When no target is given the climate gate is a pass (both-zone rotation handles it).
 */
export function priceClimateGate(
  product: DiscoveryProduct,
  prefs: DiscoveryPrefs,
  targetClimate?: ClimateZone,
): PriceClimateGateResult {
  const isPremium =
    product.brand_is_premium || product.price_cents > prefs.price_band_high_cents;

  const aboveFloor = product.price_cents >= prefs.price_band_low_cents;
  const withinCeiling = product.price_cents <= prefs.price_band_high_cents;
  // Premium bypasses the ceiling only; the floor is always enforced.
  const passedPriceBand = aboveFloor && (withinCeiling || isPremium);

  const passedClimateGate =
    targetClimate == null ||
    product.climate_zone === targetClimate ||
    product.climate_zone === 'all_climate';

  return {
    passed_price_band: passedPriceBand,
    passed_climate_gate: passedClimateGate,
    is_premium: isPremium,
  };
}

/**
 * surfaceable — the SINGLE surfacing chokepoint (release-blocker, spec §789). A
 * product surfaces only if it is NOT a shoe, NOT NULL-category, AND its stock is
 * in_stock or unknown (all-sold-out is never surfaced). No `recommended` shoe item
 * is ever produced — this is the lone place that rule is enforced.
 */
export function surfaceable(product: DiscoveryProduct): boolean {
  if (product.category === null) return false; // not yet categorized
  if (product.category === 'shoes') return false; // shoes excluded, hard
  return product.stock_status === 'in_stock' || product.stock_status === 'unknown';
}

/** True iff this product counts against / fills the premium quota. */
function isPremiumProduct(p: DiscoveryProduct, ceiling = Infinity): boolean {
  return p.brand_is_premium || p.price_cents > ceiling;
}

export interface QuotaContext {
  /** BudgetTracker.remainingCents() — biases the deck and gates the premium quota. */
  remainingCents: number;
  /** Optional ceiling so a price-only premium counts; defaults to brand flag only. */
  priceBandHighCents?: number;
}

/**
 * applyPremiumQuota (spec §783). Keeps every standard piece, in order, and admits
 * at most ONE premium per `PREMIUM_PER_STANDARD` standards already kept — and ZERO
 * premium when `remainingCents < PREMIUM_BUDGET_FLOOR_CENTS`. Pure + order-stable.
 */
export function applyPremiumQuota(
  candidates: DiscoveryProduct[],
  ctx: QuotaContext,
): DiscoveryProduct[] {
  const ceiling = ctx.priceBandHighCents ?? Infinity;
  const budgetAllowsPremium = ctx.remainingCents >= PREMIUM_BUDGET_FLOOR_CENTS;

  const kept: DiscoveryProduct[] = [];
  let standards = 0;
  let premiumsKept = 0;

  for (const c of candidates) {
    if (isPremiumProduct(c, ceiling)) {
      if (!budgetAllowsPremium) continue; // budget floor → 0 premium
      // At most 1 premium per PREMIUM_PER_STANDARD standards seen — but the cap is
      // a ceiling, not a requirement of a full 10 first: a short run still admits up
      // to one premium (so a lone premium with budget headroom surfaces).
      const allowance = Math.max(1, Math.floor(standards / PREMIUM_PER_STANDARD));
      if (premiumsKept < allowance) {
        kept.push(c);
        premiumsKept++;
      }
      // else: over quota for the standards seen so far → drop
    } else {
      kept.push(c);
      standards++;
    }
  }
  return kept;
}

export interface ComparativeContext {
  /** Number of peer candidates in the same slot this run. */
  peers: number;
  /** 1-based cohesion rank among this run's surfaced candidates (1 = best). */
  rank: number;
  prefs: DiscoveryPrefs;
  /** # owned items this candidate is compatible with. */
  compatibilityCount: number;
}

export interface ComparativeResult {
  note: string;
  compatibility_count: number;
  compatibility_flag: boolean;
}

/** Format integer cents as a `$NN` / `$NN.NN` dollar string. */
function dollars(cents: number): string {
  const whole = cents / 100;
  return Number.isInteger(whole) ? `$${whole}` : `$${whole.toFixed(2)}`;
}

/**
 * comparativeNote (spec §789) — a DETERMINISTIC local heuristic string (NO LLM):
 * price vs the band, the cohesion rank vs peers, and the stock posture; plus
 * compatibility_count / compatibility_flag (flag when below COMPAT_FLAG_THRESHOLD).
 */
export function comparativeNote(
  product: DiscoveryProduct,
  ctx: ComparativeContext,
): ComparativeResult {
  const parts: string[] = [];

  // 1) Price vs band.
  const isPremium =
    product.brand_is_premium || product.price_cents > ctx.prefs.price_band_high_cents;
  if (isPremium) {
    parts.push(
      `${dollars(product.price_cents)} — a premium splurge above your ${dollars(ctx.prefs.price_band_high_cents)} band ceiling`,
    );
  } else {
    parts.push(
      `${dollars(product.price_cents)}, within your ${dollars(ctx.prefs.price_band_low_cents)}–${dollars(ctx.prefs.price_band_high_cents)} band`,
    );
  }

  // 2) Cohesion rank vs peers.
  if (ctx.rank === 1) {
    parts.push(`the top cohesion pick of ${ctx.peers} this round`);
  } else {
    parts.push(`cohesion rank #${ctx.rank} of ${ctx.peers}`);
  }

  // 3) Stock posture.
  if (product.stock_status === 'in_stock') {
    parts.push('confirmed in stock');
  } else if (product.stock_status === 'unknown') {
    parts.push('stock unconfirmed — manual check at the retailer');
  } else {
    parts.push('currently sold out');
  }

  // 4) Compatibility heads-up.
  const flag = ctx.compatibilityCount < COMPAT_FLAG_THRESHOLD;
  if (flag) {
    parts.push(
      `works with only ${ctx.compatibilityCount} ${ctx.compatibilityCount === 1 ? 'piece' : 'pieces'} you own`,
    );
  } else {
    parts.push(`pairs with ${ctx.compatibilityCount} pieces you own`);
  }

  return {
    note: parts.join('; ') + '.',
    compatibility_count: ctx.compatibilityCount,
    compatibility_flag: flag,
  };
}
