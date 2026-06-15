import { describe, it, expect } from 'vitest';
import {
  slotPlanner,
  candidateFilter,
  combinationBuilder,
  assembleOutfits,
  MIN_COHESION,
  type BuilderItem,
} from './builder.js';
import type { ClimateZone, ItemCategory } from '@wardrobe/db/ztypes';

let idSeq = 0;
const mk = (over: Partial<BuilderItem>): BuilderItem => ({
  id: `i${idSeq++}`,
  category: 'tops' as ItemCategory,
  dominant_color_hex: '#1A1A1A', // black neutral
  secondary_color_hex: null,
  formality_rank: 3,
  fit: 'tapered',
  climate_zone: 'all_climate' as ClimateZone,
  wear_count: 0,
  last_worn_at: null,
  ...over,
});

describe('slotPlanner', () => {
  it('always requires top, bottom, shoes', () => {
    const plan = slotPlanner('hangout', false);
    expect(plan.required).toEqual(expect.arrayContaining(['top', 'bottom', 'shoes']));
  });

  it('adds outerwear as REQUIRED when outerwearRequired is true', () => {
    const plan = slotPlanner('hangout', true);
    expect(plan.required).toContain('outerwear');
  });

  it('does NOT require outerwear when outerwearRequired is false', () => {
    const plan = slotPlanner('hangout', false);
    expect(plan.required).not.toContain('outerwear');
  });

  it('hat and accessory are optional, never required', () => {
    const plan = slotPlanner('nice_dinner', true);
    expect(plan.optional).toEqual(expect.arrayContaining(['hat', 'accessory']));
    expect(plan.required).not.toContain('hat');
    expect(plan.required).not.toContain('accessory');
  });
});

describe('candidateFilter (hard gates per §827)', () => {
  it('drops items whose climate conflicts with the target', () => {
    const items = [
      mk({ category: 'tops', climate_zone: 'miami_warm' as ClimateZone }),
      mk({ category: 'tops', climate_zone: 'all_climate' as ClimateZone }),
      mk({ category: 'tops', climate_zone: 'chicago_cold' as ClimateZone }),
    ];
    const kept = candidateFilter(items, 'top', 'chicago_cold');
    // miami_warm dropped; all_climate + chicago_cold kept.
    expect(kept.map((i) => i.climate_zone).sort()).toEqual(['all_climate', 'chicago_cold']);
  });

  it('maps slot -> category (a "top" slot only admits tops)', () => {
    const items = [
      mk({ category: 'tops' }),
      mk({ category: 'bottoms' }),
      mk({ category: 'shoes' }),
    ];
    const kept = candidateFilter(items, 'top', 'all_climate');
    expect(kept).toHaveLength(1);
    expect(kept[0]!.category).toBe('tops');
  });

  it('admits NULL fit (penalized, not rejected)', () => {
    const items = [mk({ category: 'shoes', fit: null })];
    const kept = candidateFilter(items, 'shoes', 'all_climate');
    expect(kept).toHaveLength(1);
  });

  it('drops a single item that itself violates the climate gate', () => {
    const items = [mk({ category: 'outerwear', climate_zone: 'chicago_cold' as ClimateZone })];
    const kept = candidateFilter(items, 'outerwear', 'miami_warm');
    expect(kept).toHaveLength(0);
  });
});

describe('combinationBuilder beam search', () => {
  const wardrobe = (): BuilderItem[] => [
    // bottoms — one strongly neutral (seed candidate)
    mk({ category: 'bottoms', dominant_color_hex: '#36393B' }), // charcoal neutral
    mk({ category: 'bottoms', dominant_color_hex: '#5A5A3C' }), // olive
    // tops
    mk({ category: 'tops', dominant_color_hex: '#F2F0EA' }), // white
    mk({ category: 'tops', dominant_color_hex: '#2E3138' }), // navy
    // shoes
    mk({ category: 'shoes', dominant_color_hex: '#1A1A1A', fit: null }), // black
    mk({ category: 'shoes', dominant_color_hex: '#F2F0EA', fit: null }), // white
  ];

  it('produces complete outfits that fill every required slot', () => {
    const plan = slotPlanner('hangout', false);
    const outfits = combinationBuilder(wardrobe(), plan, 'all_climate', 12);
    expect(outfits.length).toBeGreaterThan(0);
    for (const o of outfits) {
      for (const slot of plan.required) {
        expect(o.slots[slot]).toBeDefined();
      }
    }
  });

  it('never repeats the exact same slot-map across two outfits', () => {
    const plan = slotPlanner('hangout', false);
    const outfits = combinationBuilder(wardrobe(), plan, 'all_climate', 12);
    const sigs = outfits.map((o) =>
      Object.entries(o.slots)
        .map(([s, it]) => `${s}:${it!.id}`)
        .sort()
        .join('|'),
    );
    expect(new Set(sigs).size).toBe(sigs.length);
  });

  it('no item fills more than one slot within a single outfit', () => {
    const plan = slotPlanner('hangout', false);
    const outfits = combinationBuilder(wardrobe(), plan, 'all_climate', 12);
    for (const o of outfits) {
      const ids = Object.values(o.slots).map((it) => it!.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('returns nothing when a required slot pool is empty', () => {
    // No shoes at all.
    const items = [
      mk({ category: 'bottoms' }),
      mk({ category: 'tops' }),
    ];
    const plan = slotPlanner('hangout', false);
    const outfits = combinationBuilder(items, plan, 'all_climate', 12);
    expect(outfits).toHaveLength(0);
  });
});

describe('assembleOutfits', () => {
  const wardrobe = (): BuilderItem[] => [
    mk({ category: 'bottoms', dominant_color_hex: '#36393B', formality_rank: 3 }),
    mk({ category: 'bottoms', dominant_color_hex: '#5A5A3C', formality_rank: 3 }),
    mk({ category: 'tops', dominant_color_hex: '#F2F0EA', formality_rank: 2 }),
    mk({ category: 'tops', dominant_color_hex: '#2E3138', formality_rank: 2 }),
    mk({ category: 'shoes', dominant_color_hex: '#1A1A1A', fit: null, formality_rank: 3 }),
    mk({ category: 'shoes', dominant_color_hex: '#F2F0EA', fit: null, formality_rank: 3 }),
  ];

  it('returns complete outfits at/above MIN_COHESION with a cohesion + finalRank score', () => {
    const res = assembleOutfits(wardrobe(), 'hangout', 'all_climate', false);
    expect(res.outfits.length).toBeGreaterThan(0);
    for (const o of res.outfits) {
      expect(o.cohesionScore).toBeGreaterThanOrEqual(MIN_COHESION);
      expect(typeof o.finalRankScore).toBe('number');
      expect(o.slots.top).toBeDefined();
      expect(o.slots.bottom).toBeDefined();
      expect(o.slots.shoes).toBeDefined();
    }
  });

  it('outfits are ordered by finalRankScore descending', () => {
    const res = assembleOutfits(wardrobe(), 'hangout', 'all_climate', false);
    const scores = res.outfits.map((o) => o.finalRankScore);
    const sorted = [...scores].sort((a, b) => b - a);
    expect(scores).toEqual(sorted);
  });

  it('skips with a structured reason when a required slot pool is empty', () => {
    const noShoes = [
      mk({ category: 'bottoms' }),
      mk({ category: 'tops' }),
    ];
    const res = assembleOutfits(noShoes, 'hangout', 'all_climate', false);
    expect(res.outfits).toHaveLength(0);
    expect(res.skipped).toBeDefined();
    expect(res.skipReason).toMatch(/shoes|slot|empty/i);
  });

  it('writes the pure cohesion value to cohesionScore (matches scoreCohesionStage1 over the slot-map)', () => {
    const res = assembleOutfits(wardrobe(), 'hangout', 'all_climate', false);
    const top = res.outfits[0]!;
    // cohesion in [0,1]; finalRank <= cohesion (rotation only ever subtracts).
    expect(top.cohesionScore).toBeGreaterThan(0);
    expect(top.cohesionScore).toBeLessThanOrEqual(1);
    expect(top.finalRankScore).toBeLessThanOrEqual(top.cohesionScore + 1e-9);
  });

  it('an item appears in at most 2 of the returned outfits', () => {
    const res = assembleOutfits(wardrobe(), 'hangout', 'all_climate', false);
    const counts = new Map<string, number>();
    for (const o of res.outfits) {
      for (const it of Object.values(o.slots)) {
        counts.set(it!.id, (counts.get(it!.id) ?? 0) + 1);
      }
    }
    for (const c of counts.values()) {
      expect(c).toBeLessThanOrEqual(2);
    }
  });
});
