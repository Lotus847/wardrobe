import { describe, it, expect } from 'vitest';
import {
  rotationWeight,
  finalRankScore,
  ROTATION_PENALTY,
  type RotationItem,
} from './rotation.js';

// A fixed "now" so days_since_last_worn is deterministic in tests.
const NOW = new Date('2026-06-15T12:00:00.000Z');

const ritem = (over: Partial<RotationItem>): RotationItem => ({
  wear_count: 0,
  last_worn_at: null,
  ...over,
});

describe('rotationWeight', () => {
  it('NULL/never-worn item clamps to the max "due" weight (1)', () => {
    // recency_term: never -> clamps to 1; frequency_term: 1 - 0/(max+1) = 1 -> weight 1.
    const w = rotationWeight(ritem({ wear_count: 0, last_worn_at: null }), 0, NOW);
    expect(w).toBeCloseTo(1, 6);
  });

  it('degenerate fresh-closet case: max_wear_count=0 -> EVERY weight is exactly 1', () => {
    // All wear_count=0, all last_worn_at NULL: every recency_term=1, frequency_term=1.
    const a = rotationWeight(ritem({ wear_count: 0, last_worn_at: null }), 0, NOW);
    const b = rotationWeight(ritem({ wear_count: 0, last_worn_at: null }), 0, NOW);
    expect(a).toBe(1);
    expect(b).toBe(1);
  });

  it('recency_term clamps at 7+ days (worn 8 days ago = max recency)', () => {
    const eightDaysAgo = new Date(NOW.getTime() - 8 * 86_400_000).toISOString();
    // max_wear_count=10, this item wear_count=10 -> frequency_term = 1 - 10/11 = 1/11.
    // recency_term clamps to 1. weight = 0.5*1 + 0.5*(1/11).
    const w = rotationWeight(
      ritem({ wear_count: 10, last_worn_at: eightDaysAgo }),
      10,
      NOW,
    );
    expect(w).toBeCloseTo(0.5 * 1 + 0.5 * (1 / 11), 6);
  });

  it('recency_term scales linearly within the 7-day window', () => {
    const threeAndHalfAgo = new Date(NOW.getTime() - 3.5 * 86_400_000).toISOString();
    // recency_term = 3.5/7 = 0.5; max_wear_count=0 -> frequency_term=1.
    const w = rotationWeight(
      ritem({ wear_count: 0, last_worn_at: threeAndHalfAgo }),
      0,
      NOW,
    );
    expect(w).toBeCloseTo(0.5 * 0.5 + 0.5 * 1, 6);
  });

  it('an OVER-worn, freshly-worn item has a LOW weight (not due)', () => {
    const justNow = new Date(NOW.getTime() - 1 * 3_600_000).toISOString(); // 1h ago
    // recency_term = (1/24)/7 ~ 0.00595; frequency_term = 1 - 20/21 = 1/21.
    const w = rotationWeight(
      ritem({ wear_count: 20, last_worn_at: justNow }),
      20,
      NOW,
    );
    const recency = (1 / 24) / 7;
    expect(w).toBeCloseTo(0.5 * recency + 0.5 * (1 / 21), 5);
    expect(w).toBeLessThan(0.1);
  });
});

describe('finalRankScore', () => {
  it('ROTATION_PENALTY is the 0.10 cap on what rotation can subtract', () => {
    expect(ROTATION_PENALTY).toBe(0.1);
  });

  it('degenerate case: avg_rotation_weight=1 -> rotation term contributes 0; cohesion is returned verbatim', () => {
    expect(finalRankScore(0.82, 1)).toBeCloseTo(0.82, 6);
    expect(finalRankScore(0.5, 1)).toBeCloseTo(0.5, 6);
  });

  it('a fully OVER-worn outfit (avg_rotation_weight=0) subtracts the full ROTATION_PENALTY (0.10)', () => {
    // cohesion - 0.10 * (1 - 0) = cohesion - 0.10.
    expect(finalRankScore(0.8, 0)).toBeCloseTo(0.7, 6);
  });

  it('a due outfit (high avg_rotation_weight) is favored over an over-worn one at equal cohesion', () => {
    const due = finalRankScore(0.8, 0.9); // under-worn
    const overWorn = finalRankScore(0.8, 0.1); // over-worn
    expect(due).toBeGreaterThan(overWorn);
    // The gap is bounded by the penalty cap.
    expect(due - overWorn).toBeLessThanOrEqual(ROTATION_PENALTY + 1e-9);
  });

  it('cohesion dominates: a more cohesive over-worn staple still beats a less cohesive due outfit', () => {
    const cohesiveStaple = finalRankScore(0.95, 0.0); // 0.95 - 0.10 = 0.85
    const dueButMeh = finalRankScore(0.7, 1.0); // 0.70 - 0 = 0.70
    expect(cohesiveStaple).toBeGreaterThan(dueButMeh);
  });
});
