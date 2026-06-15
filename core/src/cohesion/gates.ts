import type { CohesionItem } from './types.js';
import type { ClimateZone } from '@wardrobe/db/ztypes';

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
