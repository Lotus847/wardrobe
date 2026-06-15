// RotationAdjuster (spec §833). Wear-frequency is a TIE-BREAKER, never a hard
// constraint: a per-item "due" weight in [0,1] (higher = under-worn) is averaged
// over an outfit's filled slots and used to nudge the cohesion score by at most
// ROTATION_PENALTY. Pure + deterministic; `now` is injectable for tests.
//
// Because wear_count / last_worn_at change ONLY on accept, rotation reflects what
// was actually worn (see §847).

/** The fields rotation needs from an item; mirrors items.* columns verbatim. */
export interface RotationItem {
  wear_count: number;
  last_worn_at: string | Date | null; // ISO string, Date, or NULL/never-worn
}

const DAY_MS = 86_400_000;
/** Days-since window over which recency saturates (worn 7+ days ago = max "due"). */
const RECENCY_WINDOW_DAYS = 7;
/**
 * Cap on how much rotation can SUBTRACT from cohesion. Small by design: cohesion
 * dominates, so a more cohesive staple still wins (§843).
 */
export const ROTATION_PENALTY = 0.1;

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/**
 * Per-item rotation weight in [0,1]; HIGHER = more "due" (under-worn / not worn
 * recently). NULL/never-worn -> recency_term clamps to 1 (max due).
 *
 *   recency_term   = clamp(days_since_last_worn / 7, 0..1)   # NULL/never -> 1
 *   frequency_term = 1 - wear_count / (max_wear_count + 1)   # higher = less worn
 *   rotation_weight = 0.5 * recency_term + 0.5 * frequency_term
 *
 * Degenerate fresh-closet case (max_wear_count=0, all wear_count=0, all NULL):
 * every recency_term=1 and frequency_term=1, so every weight is exactly 1 — the
 * rotation term then contributes a uniform 0 and cohesion fully dominates (§845).
 */
export function rotationWeight(
  item: RotationItem,
  maxWearCount: number,
  now: Date = new Date(),
): number {
  // recency
  let recencyTerm: number;
  if (item.last_worn_at == null) {
    recencyTerm = 1; // never worn -> maximally due
  } else {
    const last =
      item.last_worn_at instanceof Date
        ? item.last_worn_at
        : new Date(item.last_worn_at);
    const days = (now.getTime() - last.getTime()) / DAY_MS;
    recencyTerm = clamp01(days / RECENCY_WINDOW_DAYS);
  }

  // frequency — guard the +1 denominator (never zero).
  const denom = Math.max(0, maxWearCount) + 1;
  const frequencyTerm = 1 - Math.max(0, item.wear_count) / denom;

  return 0.5 * recencyTerm + 0.5 * clamp01(frequencyTerm);
}

/**
 * Blend cohesion with the outfit's average rotation weight (§841):
 *
 *   final_rank_score = cohesion - ROTATION_PENALTY * (1 - avg_rotation_weight)
 *
 * When the outfit's items are under-worn (avg weight HIGH), (1 - avg) is LOW and
 * little is subtracted (the due outfit is favored); when over-worn (avg LOW),
 * up to ROTATION_PENALTY is subtracted. Rotation can only ever subtract, so the
 * result is <= cohesion.
 */
export function finalRankScore(
  cohesionScore: number,
  avgRotationWeight: number,
): number {
  return cohesionScore - ROTATION_PENALTY * (1 - clamp01(avgRotationWeight));
}

/** Mean rotation weight over a set of filled-slot items (the outfit's pieces). */
export function avgRotationWeight(
  items: RotationItem[],
  maxWearCount: number,
  now: Date = new Date(),
): number {
  if (items.length === 0) return 1; // no items -> neutral (contributes 0 penalty)
  let sum = 0;
  for (const it of items) sum += rotationWeight(it, maxWearCount, now);
  return sum / items.length;
}
