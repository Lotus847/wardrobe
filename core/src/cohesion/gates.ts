import type { CohesionItem } from './types.js';
import type { ClimateZone } from '@wardrobe/db/ztypes.js';

export interface GateResult {
  passed: boolean;
  failures: string[]; // [] or ['<gate-name>']
}

/**
 * HARD climate gate (spec §5/§827). An item passes only if its climate_zone equals
 * the target OR is 'all_climate'. Heavy outerwear tagged for the wrong zone is rejected.
 */
export function climateGate(items: CohesionItem[], targetClimate: ClimateZone): GateResult {
  const ok = items.every(
    (it) => it.climate_zone === targetClimate || it.climate_zone === 'all_climate',
  );
  return ok ? { passed: true, failures: [] } : { passed: false, failures: ['climate'] };
}

const FORMALITY_MAX_SPREAD = 2;

/**
 * HARD formality gate. Among items with a non-null formality_rank (valid 1..5),
 * the spread (max-min) must be <= 2. NULL ranks are admitted and excluded. Out-of-range fails.
 *
 * Phase-0 spread heuristic; full §827 activity bands
 * (gym 1-2 / hangout 2-4 / nice_dinner 4-5) + targetActivity deferred to Phase 2.
 */
export function formalityGate(items: CohesionItem[]): GateResult {
  const ranks = items
    .map((it) => it.formality_rank)
    .filter((r): r is number => r !== null && r !== undefined);
  if (ranks.some((r) => r < 1 || r > 5 || !Number.isInteger(r))) {
    return { passed: false, failures: ['formality'] };
  }
  if (ranks.length === 0) return { passed: true, failures: [] };
  const spread = Math.max(...ranks) - Math.min(...ranks);
  return spread <= FORMALITY_MAX_SPREAD
    ? { passed: true, failures: [] }
    : { passed: false, failures: ['formality'] };
}

const AVOID_FITS = ['boxy', 'oversized', 'baggy', 'relaxed'];
const MAX_RELAXED_PIECES = 1;

/**
 * HARD fit gate (spec §827, build-calibrated). Tolerates at most ONE relaxed/boxy/
 * oversized/baggy piece; two or more fail. NULL fit is admitted. Substring + case-insensitive.
 */
export function fitGate(items: CohesionItem[]): GateResult {
  let avoidCount = 0;
  for (const it of items) {
    if (!it.fit) continue;
    const f = it.fit.toLowerCase();
    if (AVOID_FITS.some((kw) => f.includes(kw))) avoidCount++;
  }
  return avoidCount <= MAX_RELAXED_PIECES
    ? { passed: true, failures: [] }
    : { passed: false, failures: ['fit'] };
}
