// Budget money math. Pure, dependency-free, USD-cents in / formatted-string or
// cents out. Used by the budget header (Part 4) and the budget/purchases screens
// (Part 8). Owned-wardrobe items have NO price; price only ever appears on the
// buy side (recommendations / ledger), which is why these live separate from the
// wardrobe read queries.

const USD = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Format integer USD cents as a `$1,234.56` string. NULL/undefined -> `$0.00`. */
export function formatCents(cents: number | null | undefined): string {
  const n = typeof cents === 'number' && Number.isFinite(cents) ? cents : 0;
  return USD.format(n / 100);
}

/** A priced line item carrying a stable id so cart/pending can be de-duplicated. */
export interface PricedLine {
  itemId: string;
  cents: number | null | undefined;
}

/** Either a bare cents array (no dedupe possible) or keyed PricedLine[]. */
type PotentialBucket = number[] | PricedLine[];

function isPricedLines(b: PotentialBucket): b is PricedLine[] {
  return b.length > 0 && typeof b[0] === 'object';
}

function toCents(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * Potential (not-yet-spent) spend = cart + pending, with NO double counting.
 *
 * A "clicked-but-unconfirmed" item conceptually leaves the cart and sits in
 * pending; if the caller passes the same item in both buckets, it must be
 * counted ONCE (in pending). When PricedLine[] (with `itemId`) is supplied we
 * dedupe by id: pending wins, and any cart line sharing that id is dropped.
 * Bare number[] arrays have no key, so they are summed as-is (caller's
 * responsibility to not pass the same dollar twice).
 */
export function potentialCents(input: {
  cart: PotentialBucket;
  pending: PotentialBucket;
}): number {
  const { cart, pending } = input;

  const cartIsKeyed = isPricedLines(cart);
  const pendingIsKeyed = isPricedLines(pending);

  if (cartIsKeyed || pendingIsKeyed) {
    // Dedupe by itemId across both buckets; pending takes precedence.
    const byId = new Map<string, number>();
    if (pendingIsKeyed) {
      for (const line of pending) byId.set(line.itemId, toCents(line.cents));
    }
    if (cartIsKeyed) {
      for (const line of cart) {
        if (!byId.has(line.itemId)) byId.set(line.itemId, toCents(line.cents));
      }
    }
    // Add any non-keyed side (bare numbers) straight through.
    let total = 0;
    for (const v of byId.values()) total += v;
    if (!pendingIsKeyed) for (const v of pending as number[]) total += toCents(v);
    if (!cartIsKeyed) for (const v of cart as number[]) total += toCents(v);
    return total;
  }

  // Both bare number arrays: no dedupe key, sum everything.
  let total = 0;
  for (const v of cart as number[]) total += toCents(v);
  for (const v of pending as number[]) total += toCents(v);
  return total;
}

/** Sum confirmed spend from budget_ledger rows (amount_cents). */
export function spentCents(rows: ReadonlyArray<{ amount_cents: number }>): number {
  let total = 0;
  for (const r of rows) total += toCents(r.amount_cents);
  return total;
}
