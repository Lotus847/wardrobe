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

  it('reports BOTH failing gates when fit AND climate both fail', () => {
    // Two boxy pieces -> fit gate fails (>1 avoid-fit piece). One of them is tagged
    // chicago_cold while the target is miami_warm -> climate gate ALSO fails.
    const r = scoreCohesionStage1(input(
      [
        item({ fit: 'boxy', climate_zone: 'chicago_cold' as ClimateZone }),
        item({ fit: 'oversized' }),
      ],
      'miami_warm' as ClimateZone,
    ));
    expect(r.passedGates).toBe(false);
    expect(r.cohesionScore).toBe(0);
    expect(r.gateFailures).toContain('fit');
    expect(r.gateFailures).toContain('climate');
  });

  it('empty items: [] is the degenerate gates-pass, score-0 case', () => {
    // No items -> every gate vacuously passes, no color signal -> score 0.
    const r = scoreCohesionStage1(input([]));
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBe(0);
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

  it('mixed palette (2 neutral + 2 non-neutral analogous) reflects neutralReward≈0.5', () => {
    // hsvs: #808080 (grey, neutral), #1B2A4A (navy, neutral) + #E11212 (red h≈0°,
    // non-neutral) + #E16A12 (orange h≈25.5°, non-neutral). neutralReward = 2/4 = 0.5.
    // The two non-neutrals are ~25.5° apart -> analogous -> pairScore 0.9 -> hueHarmony 0.9.
    // raw = 0.5*0.5 + 0.5*0.9 = 0.25 + 0.45 = 0.70.
    const r = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#808080' }), // grey (neutral)
      item({ dominant_color_hex: '#1B2A4A' }), // navy (neutral)
      item({ dominant_color_hex: '#E11212' }), // saturated red (non-neutral)
      item({ dominant_color_hex: '#E16A12' }), // saturated orange (non-neutral, analogous)
    ]));
    expect(r.passedGates).toBe(true);
    expect(r.cohesionScore).toBe(0.7);
  });

  it('true 180° complementary pair scores on the plateau, above a linear-falloff clash', () => {
    // Both palettes are TWO non-neutral items, so neutralReward = 0 in each and the only
    // signal is pairScore. This locks the COMPLEMENTARY plateau (the ±20° window around
    // 180°), distinct from the falloff branch the prior ~173° test actually still hit.
    //   complementary: #FF0000 (h=0°) + #00FFFF (h=180°)  -> hueDist EXACTLY 180° ->
    //                  pairScore 0.8 -> raw = 0.5*0 + 0.5*0.8 = 0.40
    //   linear clash:  #FF0000 (h=0°) + #00FF00 (h=120°)  -> 120° is outside all three
    //                  windows -> pairScore 1-120/180 = 0.3333 -> raw 0.1667
    //   analogous:     #E11212 (h≈0°) + #E16A12 (h≈25.5°) -> pairScore 0.9 -> raw 0.45
    const complementary = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#FF0000' }), // pure red (non-neutral)
      item({ dominant_color_hex: '#00FFFF' }), // pure cyan, exactly complementary (non-neutral)
    ]));
    const linearClash = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#FF0000' }), // pure red (non-neutral)
      item({ dominant_color_hex: '#00FF00' }), // pure green, 120° away (non-neutral, falloff)
    ]));
    const analogous = scoreCohesionStage1(input([
      item({ dominant_color_hex: '#E11212' }), // saturated red (non-neutral)
      item({ dominant_color_hex: '#E16A12' }), // saturated orange (non-neutral, analogous)
    ]));
    // Pin the plateau value and the policy ordering.
    expect(complementary.cohesionScore).toBe(0.4);
    expect(complementary.cohesionScore).toBeGreaterThan(linearClash.cohesionScore); // 0.40 > 0.1667
    // Complementary plateau sits at/above the linear clash, just below the analogous reward.
    expect(complementary.cohesionScore).toBeLessThan(analogous.cohesionScore); // 0.40 < 0.45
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
