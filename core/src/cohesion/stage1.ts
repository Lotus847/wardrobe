import type { CohesionInput, Stage1Result } from './types.js';
import { hexToHsv, hueDistanceDeg, isNeutral, type Hsv } from './color.js';
import { fitGate, formalityGate, climateGate } from './gates.js';

// --- pairScore tuning (named for clarity; values are unchanged from the inline originals) ---
/** Half-width (deg) of each hue-harmony acceptance window, applied symmetrically. */
const HUE_TOLERANCE_DEG = 15;
/** Wider half-width (deg) for the complementary window. */
const COMPLEMENTARY_TOLERANCE_DEG = 20;
/** Target hue distance (deg) for the analogous window. */
const ANALOGOUS_DEG = 30;
/** Target hue distance (deg) for the complementary window; also the linear-falloff divisor. */
const COMPLEMENTARY_DEG = 180;
/** Reward for a same / tight-analogous pair (hue distance ~0deg). */
const SCORE_SAME = 1.0;
/** Reward for an analogous pair (hue distance ~30deg). */
const SCORE_ANALOGOUS = 0.9;
/** Reward for a complementary pair (hue distance ~180deg). */
const SCORE_COMPLEMENTARY = 0.8;

// --- final composition weights ---
/** Equal split between the neutral-fraction reward and the non-neutral hue-harmony score. */
const NEUTRAL_WEIGHT = 0.5;

/** Score one unordered hue pair. Higher = more cohesive. */
function pairScore(a: number, b: number): number {
  const d = hueDistanceDeg(a, b);
  if (Math.abs(d - 0) <= HUE_TOLERANCE_DEG) return SCORE_SAME;                            // same / tight-analogous
  if (Math.abs(d - ANALOGOUS_DEG) <= HUE_TOLERANCE_DEG) return SCORE_ANALOGOUS;           // analogous (~30deg)
  if (Math.abs(d - COMPLEMENTARY_DEG) <= COMPLEMENTARY_TOLERANCE_DEG) return SCORE_COMPLEMENTARY; // complementary (~180deg)
  return Math.max(0, 1 - d / COMPLEMENTARY_DEG);                                          // linear falloff for clashing pairs
}

function clamp4(x: number): number {
  return Math.min(1, Math.max(0, Math.round(x * 10000) / 10000));
}

/**
 * Stage-1 cohesion: hard gates first (no score if any fails), then a deterministic
 * neutral-anchored HSV palette score in [0,1]. ONE contract for discovery + outfit builder.
 */
export function scoreCohesionStage1(input: CohesionInput): Stage1Result {
  const { items, targetClimate } = input;

  // 1) HARD GATES — run BEFORE any scoring.
  const failures: string[] = [];
  for (const g of [fitGate(items), formalityGate(items), climateGate(items, targetClimate)]) {
    if (!g.passed) failures.push(...g.failures);
  }
  if (failures.length > 0) {
    return { passedGates: false, cohesionScore: 0, gateFailures: failures };
  }

  // 2) SCORE — only parseable dominant hexes contribute.
  const hsvs: Hsv[] = [];
  for (const it of items) {
    if (it.dominant_color_hex == null) continue;
    const hsv = hexToHsv(it.dominant_color_hex);
    if (hsv) hsvs.push(hsv);
  }
  if (hsvs.length === 0) {
    return { passedGates: true, cohesionScore: 0, gateFailures: [] };
  }

  const neutrals = hsvs.filter(isNeutral);
  const neutralReward = neutrals.length / hsvs.length;

  const nonNeutral = hsvs.filter((h) => !isNeutral(h));
  let hueHarmony = 1.0; // all-neutral palette is maximally harmonious
  if (nonNeutral.length >= 2) {
    let sum = 0;
    let pairs = 0;
    for (let i = 0; i < nonNeutral.length; i++) {
      const a = nonNeutral[i]!; // i is bounded by length; element is defined
      for (let j = i + 1; j < nonNeutral.length; j++) {
        const b = nonNeutral[j]!; // j is bounded by length; element is defined
        sum += pairScore(a.h, b.h);
        pairs++;
      }
    }
    hueHarmony = sum / pairs;
  }

  const raw = NEUTRAL_WEIGHT * neutralReward + (1 - NEUTRAL_WEIGHT) * hueHarmony;
  return { passedGates: true, cohesionScore: clamp4(raw), gateFailures: [] };
}
