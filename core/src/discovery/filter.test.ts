// D2 — discovery hard gates + comparative heuristic (pure, no DB, no LLM, no network).
//
// priceClimateGate / surfaceable (shoe-exclusion RELEASE-BLOCKER) / premium quota /
// comparativeNote. All deterministic local heuristics — the seeded allowlist IS the
// candidate set; there is no LLM judge locally.
import { describe, it, expect } from 'vitest';
import {
  priceClimateGate,
  surfaceable,
  applyPremiumQuota,
  comparativeNote,
  PREMIUM_BUDGET_FLOOR_CENTS,
  PREMIUM_PER_STANDARD,
  COMPAT_FLAG_THRESHOLD,
  type DiscoveryProduct,
  type DiscoveryPrefs,
} from './filter.js';

const PREFS: DiscoveryPrefs = {
  price_band_low_cents: 4000,
  price_band_high_cents: 18000,
};

const product = (over: Partial<DiscoveryProduct> = {}): DiscoveryProduct => ({
  category: 'tops',
  price_cents: 12800,
  climate_zone: 'all_climate',
  brand_is_premium: false,
  stock_status: 'in_stock',
  ...over,
});

// ---------------------------------------------------------------------------
// priceClimateGate
// ---------------------------------------------------------------------------
describe('priceClimateGate', () => {
  it('passes the price band when price is within [low, high]', () => {
    const g = priceClimateGate(product({ price_cents: 12800 }), PREFS);
    expect(g.passed_price_band).toBe(true);
  });

  it('fails the price band below the floor (premium NEVER bypasses the lower bound)', () => {
    const g = priceClimateGate(
      product({ price_cents: 3000, brand_is_premium: true }),
      PREFS,
    );
    expect(g.passed_price_band).toBe(false);
  });

  it('any price above the ceiling is itself premium (spec §783), so it bypasses the upper bound', () => {
    // spec §783: is_premium iff price > ceiling OR brand premium. There is no such
    // thing as a "non-premium item above the ceiling" — price > ceiling makes it
    // premium by definition, and premium bypasses only the upper bound.
    const g = priceClimateGate(product({ price_cents: 20000, brand_is_premium: false }), PREFS);
    expect(g.is_premium).toBe(true); // price > ceiling => premium
    expect(g.passed_price_band).toBe(true); // premium bypasses the upper bound
  });

  it('is_premium when price > ceiling OR brand premium flag set', () => {
    expect(priceClimateGate(product({ price_cents: 22000 }), PREFS).is_premium).toBe(true);
    expect(
      priceClimateGate(product({ price_cents: 10000, brand_is_premium: true }), PREFS)
        .is_premium,
    ).toBe(true);
    expect(priceClimateGate(product({ price_cents: 10000 }), PREFS).is_premium).toBe(false);
  });

  it('a premium item ABOVE the ceiling still passes the price band (bypasses only the upper bound)', () => {
    const g = priceClimateGate(
      product({ price_cents: 25000, brand_is_premium: true }),
      PREFS,
    );
    expect(g.is_premium).toBe(true);
    expect(g.passed_price_band).toBe(true); // upper bypass for premium
  });

  it('climate gate: chicago_cold target accepts chicago_cold + all_climate, rejects miami_warm', () => {
    expect(
      priceClimateGate(product({ climate_zone: 'chicago_cold' }), PREFS, 'chicago_cold')
        .passed_climate_gate,
    ).toBe(true);
    expect(
      priceClimateGate(product({ climate_zone: 'all_climate' }), PREFS, 'chicago_cold')
        .passed_climate_gate,
    ).toBe(true);
    expect(
      priceClimateGate(product({ climate_zone: 'miami_warm' }), PREFS, 'chicago_cold')
        .passed_climate_gate,
    ).toBe(false);
  });

  it('climate gate: miami_warm target accepts miami_warm + all_climate, rejects chicago_cold', () => {
    expect(
      priceClimateGate(product({ climate_zone: 'miami_warm' }), PREFS, 'miami_warm')
        .passed_climate_gate,
    ).toBe(true);
    expect(
      priceClimateGate(product({ climate_zone: 'chicago_cold' }), PREFS, 'miami_warm')
        .passed_climate_gate,
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// surfaceable — the single shoe/NULL-category exclusion chokepoint (RELEASE-BLOCKER)
// ---------------------------------------------------------------------------
describe('surfaceable (shoe-exclusion RELEASE-BLOCKER)', () => {
  it('NEVER surfaces a shoe — no category="shoes" product passes', () => {
    expect(surfaceable(product({ category: 'shoes', stock_status: 'in_stock' }))).toBe(false);
    expect(surfaceable(product({ category: 'shoes', stock_status: 'unknown' }))).toBe(false);
  });

  it('NEVER surfaces a NULL-category product (non-surfaceable until categorized)', () => {
    expect(surfaceable(product({ category: null, stock_status: 'in_stock' }))).toBe(false);
  });

  it('surfaces a non-shoe with in_stock or unknown stock', () => {
    expect(surfaceable(product({ category: 'tops', stock_status: 'in_stock' }))).toBe(true);
    expect(surfaceable(product({ category: 'bottoms', stock_status: 'unknown' }))).toBe(true);
  });

  it('does NOT surface an all-sold-out product (sold_out blocks)', () => {
    expect(surfaceable(product({ category: 'tops', stock_status: 'sold_out' }))).toBe(false);
  });

  it('property: across EVERY category + stock combination, a shoe is never surfaceable', () => {
    const stocks = ['in_stock', 'sold_out', 'unknown'] as const;
    for (const stock_status of stocks) {
      expect(surfaceable(product({ category: 'shoes', stock_status }))).toBe(false);
      expect(surfaceable(product({ category: null, stock_status }))).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// premium quota — at most 1 premium per 10 standard; 0 below the budget floor
// ---------------------------------------------------------------------------
describe('applyPremiumQuota', () => {
  const std = (i: number): DiscoveryProduct => product({ price_cents: 10000, _id: `s${i}` } as Partial<DiscoveryProduct>);
  const prem = (i: number): DiscoveryProduct =>
    product({ price_cents: 22000, brand_is_premium: true, _id: `p${i}` } as Partial<DiscoveryProduct>);

  it('allows at most 1 premium per 10 standard (N=10)', () => {
    expect(PREMIUM_PER_STANDARD).toBe(10);
    const candidates = [
      ...Array.from({ length: 10 }, (_, i) => std(i)),
      prem(0),
      prem(1), // a second premium exceeds the 1-per-10 quota
    ];
    const kept = applyPremiumQuota(candidates, { remainingCents: 100000 });
    const premiumsKept = kept.filter((c) => c.brand_is_premium || c.price_cents > PREFS.price_band_high_cents);
    expect(premiumsKept.length).toBe(1); // exactly one premium admitted
    // all 10 standards survive
    expect(kept.filter((c) => !(c.brand_is_premium || c.price_cents > PREFS.price_band_high_cents)).length).toBe(10);
  });

  it('admits 0 premium when remaining budget is below PREMIUM_BUDGET_FLOOR_CENTS', () => {
    expect(PREMIUM_BUDGET_FLOOR_CENTS).toBe(15000);
    const candidates = [std(0), std(1), prem(0)];
    const kept = applyPremiumQuota(candidates, { remainingCents: 14999 });
    expect(kept.some((c) => c.brand_is_premium || c.price_cents > PREFS.price_band_high_cents)).toBe(false);
    expect(kept.length).toBe(2); // both standards survive
  });

  it('admits premium when remaining budget is exactly at the floor', () => {
    const kept = applyPremiumQuota([prem(0)], { remainingCents: 15000 });
    expect(kept.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// comparativeNote — deterministic local heuristic (price vs band, rank, stock)
// ---------------------------------------------------------------------------
describe('comparativeNote (local heuristic, NO LLM)', () => {
  it('mentions price vs band, the cohesion rank, and stock', () => {
    const out = comparativeNote(
      product({ price_cents: 12800, stock_status: 'in_stock' }),
      { peers: 5, rank: 1, prefs: PREFS, compatibilityCount: 4 },
    );
    expect(out.note).toMatch(/\$128/); // price formatted in dollars
    expect(out.note.toLowerCase()).toContain('stock');
    expect(out.note).toMatch(/cohesi|rank|top|pick/i);
    expect(out.compatibility_count).toBe(4);
    expect(out.compatibility_flag).toBe(false); // 4 >= threshold (2) => no warning
  });

  it('raises compatibility_flag when it works with fewer than the threshold owned items', () => {
    const out = comparativeNote(product(), {
      peers: 3,
      rank: 2,
      prefs: PREFS,
      compatibilityCount: 1,
    });
    expect(COMPAT_FLAG_THRESHOLD).toBe(2);
    expect(out.compatibility_flag).toBe(true); // 1 < 2 => "works with only N you own"
    expect(out.note.toLowerCase()).toMatch(/only|few|1 /);
  });

  it('notes a premium splurge above the band ceiling', () => {
    const out = comparativeNote(
      product({ price_cents: 22000, brand_is_premium: true }),
      { peers: 4, rank: 3, prefs: PREFS, compatibilityCount: 3 },
    );
    expect(out.note.toLowerCase()).toMatch(/premium|splurge|above/);
  });

  it('notes an unknown-stock (manual-check) candidate distinctly from confirmed in stock', () => {
    const out = comparativeNote(
      product({ stock_status: 'unknown' }),
      { peers: 2, rank: 1, prefs: PREFS, compatibilityCount: 5 },
    );
    expect(out.note.toLowerCase()).toMatch(/manual|check|unconfirmed|unknown/);
  });

  it('is deterministic — same input yields the same note', () => {
    const ctx = { peers: 3, rank: 1, prefs: PREFS, compatibilityCount: 3 };
    const a = comparativeNote(product(), ctx);
    const b = comparativeNote(product(), ctx);
    expect(a.note).toBe(b.note);
  });
});
