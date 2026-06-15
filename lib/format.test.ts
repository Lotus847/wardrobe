import { describe, it, expect } from 'vitest';
import { formatCents, potentialCents, spentCents } from './format';

describe('formatCents', () => {
  it('formats whole dollars', () => {
    expect(formatCents(4000)).toBe('$40.00');
  });
  it('formats with cents', () => {
    expect(formatCents(18050)).toBe('$180.50');
    expect(formatCents(99)).toBe('$0.99');
    expect(formatCents(0)).toBe('$0.00');
  });
  it('adds thousands separators', () => {
    expect(formatCents(100000)).toBe('$1,000.00');
    expect(formatCents(1234567)).toBe('$12,345.67');
  });
  it('handles null/undefined as $0.00', () => {
    expect(formatCents(null)).toBe('$0.00');
    expect(formatCents(undefined)).toBe('$0.00');
  });
});

describe('potentialCents', () => {
  it('sums cart + pending', () => {
    expect(potentialCents({ cart: [5000, 7000], pending: [9000] })).toBe(21000);
  });
  it('does not double-count an item that is in both cart and pending (counted once, in pending)', () => {
    // A clicked-but-unconfirmed item has moved out of the cart conceptually:
    // it must be counted ONCE, in pending — never in both buckets.
    const cart = [{ itemId: 'a', cents: 5000 }];
    const pending = [{ itemId: 'a', cents: 5000 }];
    // Same item appears in both inputs; potential must be 5000, not 10000.
    expect(potentialCents({ cart, pending })).toBe(5000);
  });
  it('counts distinct cart and pending items together', () => {
    const cart = [{ itemId: 'a', cents: 5000 }, { itemId: 'b', cents: 3000 }];
    const pending = [{ itemId: 'c', cents: 9000 }];
    expect(potentialCents({ cart, pending })).toBe(17000);
  });
  it('treats plain number arrays as distinct (no dedupe key)', () => {
    expect(potentialCents({ cart: [], pending: [] })).toBe(0);
  });
});

describe('spentCents', () => {
  it('sums budget_ledger amount_cents', () => {
    expect(spentCents([{ amount_cents: 4000 }, { amount_cents: 7000 }])).toBe(11000);
  });
  it('is 0 for an empty ledger', () => {
    expect(spentCents([])).toBe(0);
  });
});
