import { describe, it, expect } from 'vitest';
import {
  scoreCohesionStage1,
  hexToHsv,
  hueDistanceDeg,
  isNeutral,
  fitGate,
  formalityGate,
  climateGate,
  priceClimateGate,
  surfaceable,
  applyPremiumQuota,
  comparativeNote,
  PREMIUM_PER_STANDARD,
  PREMIUM_BUDGET_FLOOR_CENTS,
  COMPAT_FLAG_THRESHOLD,
} from './index.js';

describe('@wardrobe/core barrel', () => {
  it('re-exports the cohesion public surface', () => {
    expect(typeof scoreCohesionStage1).toBe('function');
    expect(typeof hexToHsv).toBe('function');
    expect(typeof hueDistanceDeg).toBe('function');
    expect(typeof isNeutral).toBe('function');
    expect(typeof fitGate).toBe('function');
    expect(typeof formalityGate).toBe('function');
    expect(typeof climateGate).toBe('function');
  });

  it('re-exports the discovery gate + comparative-heuristic surface (D2)', () => {
    expect(typeof priceClimateGate).toBe('function');
    expect(typeof surfaceable).toBe('function');
    expect(typeof applyPremiumQuota).toBe('function');
    expect(typeof comparativeNote).toBe('function');
    expect(PREMIUM_PER_STANDARD).toBe(10);
    expect(PREMIUM_BUDGET_FLOOR_CENTS).toBe(15000);
    expect(COMPAT_FLAG_THRESHOLD).toBe(2);
  });
});
