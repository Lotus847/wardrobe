import type { CohesionInput, Stage1Result } from './types.js';
import { hexToHsv, hueDistanceDeg, isNeutral, type Hsv } from './color.js';
import { fitGate, formalityGate, climateGate } from './gates.js';

/** Score one unordered hue pair. Higher = more cohesive. */
function pairScore(a: number, b: number): number {
  const d = hueDistanceDeg(a, b);
  if (Math.abs(d - 0) <= 15) return 1.0;   // same / tight-analogous
  if (Math.abs(d - 30) <= 15) return 0.9;  // analogous (~30deg)
  if (Math.abs(d - 180) <= 20) return 0.8; // complementary (~180deg)
  return Math.max(0, 1 - d / 180);         // linear falloff for clashing pairs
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

  const raw = 0.5 * neutralReward + 0.5 * hueHarmony;
  return { passedGates: true, cohesionScore: clamp4(raw), gateFailures: [] };
}
