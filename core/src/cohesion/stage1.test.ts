import { describe, it, expect } from 'vitest';
import { scoreCohesionStage1 } from './stage1.js';
import type { CohesionItem, CohesionInput } from './types.js';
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
const input = (items: CohesionItem[], targetClimate: ClimateZone = 'chicago_cold' as ClimateZone): CohesionInput =>
  ({ items, targetClimate });

describe('scoreCohesionStage1 — gates run BEFORE scoring', () => {
  it('a boxy-heavy set fails the fit gate with score 0', () => {
    const r = scoreCohesionStage1(input([
      item({ fit: 'boxy', dominant_color_hex: '#000000' }),
      item({ fit: 'oversized', dominant_color_hex: '#FFFFFF' }),
    ]));
    expect(r.passedGates).toBe(false);
    expect(r.cohesionScore).toBe(0);
    expect(r.gateFailures).toContain('fit');
  });

  it('heavy chicago_cold outerwear fails the climate gate for miami_warm', () => {
    const r = scoreCohesionStage1(input(
      [item({ category: 'outerwear' as ItemCategory, climate_zone: 'chicago_cold' as ClimateZone })],
      'miami_warm' as ClimateZone,
    ));
    expect(r.passedGates).toBe(false);
    expect(r.cohesionScore).toBe(0);
    expect(r.gateFailures).toContain('climate');
  });

  it('a formality clash (1 vs 5) fails before scoring', () => {
    const r = scoreCohesionStage1(input([
      item({ formality_rank: 1 }),
      item({ formality_rank: 5 }),
    ]));
    expect(r.passedGates).toBe(false);
    expect(r.gateFailures).toContain('formality');
  });
});

describe('scoreCohesionStage1 — scoring', () => {
  it('an all-neutral palette scores high (>= 0.9)', () => {
    const r = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#000000' }), // black
      item({ dominant_color_hex: '#FFFFFF' }), // white
      item({ dominant_color_hex: '#808080' }), // grey
      item({ dominant_color_hex: '#1B2A4A' }), // navy
    ]));
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBeGreaterThanOrEqual(0.9);
    expect(r.cohesionScore).toBeLessThanOrEqual(1);
  });

  it('analogous navy + denim outscores a clashing navy + bright-orange pair', () => {
    const analogous = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#1B2A4A' }), // navy
      item({ dominant_color_hex: '#3A5A8C' }), // denim blue (close hue, non-neutral)
    ]));
    const clashing = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#3A5A8C' }), // denim blue
      item({ dominant_color_hex: '#FF7A00' }), // bright orange (far hue)
    ]));
    expect(analogous.passedGates).toBe(true);
    expect(clashing.passedGates).toBe(true);
    expect(analogous.cohesionScore).toBeGreaterThan(clashing.cohesionScore);
  });

  it('non-neutral pairScore falloff: close hues outscore far hues with neutralReward held equal', () => {
    // Both palettes contain TWO genuinely NON-neutral items (s≈0.92, v≈0.88, so
    // s>0.65 and v>0.55 → isNeutral=false for all four). neutralReward is therefore
    // 0 in BOTH palettes, so the ONLY signal is the non-neutral pairScore hue-distance
    // falloff inside pairScore — the path C8 left untested.
    //   A: #E11212 (red, h≈0°) + #E16A12 (orange, h≈25.5°)  → hueDist≈25.5° (analogous)
    //   B: #E11212 (red, h≈0°) + #12C9E1 (cyan,   h≈187°)   → hueDist≈173°  (clashing)
    // Real scorer: A=0.45 > B=0.40. If pairScore were hue-insensitive (flat constant),
    // both would tie (e.g. 0.25 == 0.25) and this strict `>` assertion would fail —
    // proving the test exercises the falloff, not just the neutral fraction.
    const close = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#E11212' }), // saturated red (non-neutral)
      item({ dominant_color_hex: '#E16A12' }), // saturated orange (non-neutral, close hue)
    ]));
    const far = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#E11212' }), // saturated red (non-neutral)
      item({ dominant_color_hex: '#12C9E1' }), // saturated cyan (non-neutral, far hue)
    ]));
    expect(close.passedGates).toBe(true);
    expect(far.passedGates).toBe(true);
    expect(close.cohesionScore).toBeGreaterThan(far.cohesionScore);
  });

  it('is deterministic — same input yields the same score twice', () => {
    const inp = input([
      item({ dominant_color_hex: '#1B2A4A' }),
      item({ dominant_color_hex: '#3A5A8C' }),
    ]);
    expect(scoreCohesionStage1(inp).cohesionScore).toBe(scoreCohesionStage1(inp).cohesionScore);
  });

  it('clamps to [0,1] and rounds to 4 decimals', () => {
    const r = scoreCohesionStage1(input([item({ dominant_color_hex: '#1B2A4A' })]));
    expect(r.cohesionScore).toBeGreaterThanOrEqual(0);
    expect(r.cohesionScore).toBeLessThanOrEqual(1);
    expect(Number(r.cohesionScore.toFixed(4))).toBe(r.cohesionScore);
  });

  it('all-malformed-hex set passes gates but scores 0 (no color signal)', () => {
    const r = scoreCohesionStage1(input([
      item({ dominant_color_hex: 'not-a-hex' }),
      item({ dominant_color_hex: null }),
    ]));
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBe(0);
  });
});

describe('scoreCohesionStage1 — ONE contract, BOTH call shapes', () => {
  it('accepts the discovery shape [candidate, ...anchors] unchanged', () => {
    const r = scoreCohesionStage1(input([
      item({ category: 'tops' as ItemCategory, dominant_color_hex: '#1B2A4A' }),       // candidate
      item({ category: 'bottoms' as ItemCategory, dominant_color_hex: '#3A5A8C' }),    // anchor
    ]));
    expect(r.passedGates).toBe(true);
    expect(typeof r.cohesionScore).toBe('number');
  });

  it('accepts the outfit full slot-map unchanged, same signature', () => {
    const r = scoreCohesionStage1(input([
      item({ category: 'tops' as ItemCategory, dominant_color_hex: '#000000' }),
      item({ category: 'bottoms' as ItemCategory, dominant_color_hex: '#1B2A4A' }),
      item({ category: 'outerwear' as ItemCategory, dominant_color_hex: '#808080', climate_zone: 'all_climate' as ClimateZone }),
      item({ category: 'shoes' as ItemCategory, dominant_color_hex: '#FFFFFF' }),
    ]));
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBeGreaterThanOrEqual(0.9);
  });
});
