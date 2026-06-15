import { describe, it, expect } from 'vitest';
import { climateGate } from './gates.js';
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
