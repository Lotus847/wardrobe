import { describe, it, expect } from 'vitest';
import { climateGate, formalityGate } from './gates.js';
import type { CohesionItem } from './types.js';
import type { ClimateZone, ItemCategory } from '@wardrobe/db/ztypes';

const item = (over: Partial<CohesionItem>): CohesionItem => ({
  dominant_color_hex: '#000000',
  secondary_color_hex: null,
  formality_rank: 3,
  fit: 'fitted-within-reason',
  climate_zone: 'all_climate' as ClimateZone,
  category: 'tops' as ItemCategory,
  ...over,
});

describe('climateGate', () => {
  it('passes when all items are all_climate', () => {
    const r = climateGate([item({}), item({})], 'miami_warm' as ClimateZone);
    expect(r.passed).toBe(true);
    expect(r.failures).toEqual([]);
  });
  it('passes when item climate matches the target exactly', () => {
    const r = climateGate([item({ climate_zone: 'miami_warm' as ClimateZone })], 'miami_warm' as ClimateZone);
    expect(r.passed).toBe(true);
  });
  it('REJECTS heavy chicago_cold outerwear for a miami_warm target', () => {
    const r = climateGate(
      [item({ category: 'outerwear' as ItemCategory, climate_zone: 'chicago_cold' as ClimateZone })],
      'miami_warm' as ClimateZone,
    );
    expect(r.passed).toBe(false);
    expect(r.failures).toContain('climate');
  });
  it('REJECTS a miami_warm item for a chicago_cold target', () => {
    const r = climateGate(
      [item({ climate_zone: 'miami_warm' as ClimateZone })],
      'chicago_cold' as ClimateZone,
    );
    expect(r.passed).toBe(false);
  });
  it('one offending item in a set fails the whole gate', () => {
    const r = climateGate(
      [item({}), item({ climate_zone: 'chicago_cold' as ClimateZone })],
      'miami_warm' as ClimateZone,
    );
    expect(r.passed).toBe(false);
  });
});

describe('formalityGate', () => {
  it('passes a tight, consistent set (ranks 2,3)', () => {
    const r = formalityGate([item({ formality_rank: 2 }), item({ formality_rank: 3 })]);
    expect(r.passed).toBe(true);
    expect(r.failures).toEqual([]);
  });
  it('passes exactly at the spread limit (1 and 3 -> spread 2)', () => {
    const r = formalityGate([item({ formality_rank: 1 }), item({ formality_rank: 3 })]);
    expect(r.passed).toBe(true);
  });
  it('REJECTS gym(1) mixed with nice-dinner(5) -> spread 4', () => {
    const r = formalityGate([item({ formality_rank: 1 }), item({ formality_rank: 5 })]);
    expect(r.passed).toBe(false);
    expect(r.failures).toContain('formality');
  });
  it('admits NULL formality_rank (excluded from spread)', () => {
    const r = formalityGate([item({ formality_rank: null }), item({ formality_rank: 3 })]);
    expect(r.passed).toBe(true);
  });
  it('all-NULL set passes (no formality signal to violate)', () => {
    const r = formalityGate([item({ formality_rank: null }), item({ formality_rank: null })]);
    expect(r.passed).toBe(true);
  });
  it('REJECTS an out-of-range rank (6)', () => {
    const r = formalityGate([item({ formality_rank: 6 })]);
    expect(r.passed).toBe(false);
    expect(r.failures).toContain('formality');
  });
  it('REJECTS an out-of-range rank (0)', () => {
    const r = formalityGate([item({ formality_rank: 0 })]);
    expect(r.passed).toBe(false);
  });
});
