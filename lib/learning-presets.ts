// Learning-rate presets (spec §C). Plain module (NOT a 'use server' file, so it
// may export sync helpers + constants) shared by the preferences Server Action,
// the settings page, and the LearningPreset client island.
//
// A single plain-language control with three presets — nothing above ~0.35:
//   Gentle 0.10 / Balanced 0.20 (default) / Responsive 0.35.
// Persisting a PRESET KEY (not a free numeric) is what keeps the stored
// learning_rate inside this safe set.

export const LEARNING_PRESETS = {
  gentle: 0.1,
  balanced: 0.2,
  responsive: 0.35,
} as const;

export type LearningPreset = keyof typeof LEARNING_PRESETS;

/** Map a numeric learning_rate back to its nearest preset key (for the form). */
export function rateToPreset(rate: number): LearningPreset {
  let best: LearningPreset = 'balanced';
  let bestDist = Infinity;
  for (const key of Object.keys(LEARNING_PRESETS) as LearningPreset[]) {
    const d = Math.abs(LEARNING_PRESETS[key] - rate);
    if (d < bestDist) {
      bestDist = d;
      best = key;
    }
  }
  return best;
}
