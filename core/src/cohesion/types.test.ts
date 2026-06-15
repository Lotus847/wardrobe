import { describe, it, expect } from 'vitest';
import type { CohesionItem, CohesionInput, Stage1Result } from './types.js';
import type { ClimateZone, ItemCategory } from '@wardrobe/db/ztypes';

const mk = (over: Partial<CohesionItem>): CohesionItem => ({
  dominant_color_hex: '#000000',
  secondary_color_hex: null,
  formality_rank: 3,
  fit: 'fitted-within-reason',
  climate_zone: 'all_climate' as ClimateZone,
  category: 'tops' as ItemCategory,
  ...over,
});

describe('CohesionInput contract', () => {
  it('accepts the discovery shape [candidate, ...anchors]', () => {
    const input: CohesionInput = {
      items: [mk({ category: 'tops' as ItemCategory }), mk({ category: 'bottoms' as ItemCategory })],
      targetClimate: 'chicago_cold' as ClimateZone,
    };
    expect(input.items).toHaveLength(2);
  });

  it('accepts the outfit full slot-map shape', () => {
    const input: CohesionInput = {
      items: [
        mk({ category: 'tops' as ItemCategory }),
        mk({ category: 'bottoms' as ItemCategory }),
        mk({ category: 'outerwear' as ItemCategory }),
        mk({ category: 'shoes' as ItemCategory }),
      ],
      targetClimate: 'miami_warm' as ClimateZone,
    };
    expect(input.items).toHaveLength(4);
  });

  it('Stage1Result has passedGates/cohesionScore/gateFailures', () => {
    const r: Stage1Result = { passedGates: true, cohesionScore: 0.5, gateFailures: [] };
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBe(0.5);
    expect(r.gateFailures).toEqual([]);
  });
});
