import type { ClimateZone, ItemCategory } from '@wardrobe/db/ztypes.js';

/** One garment as a palette member. Fields mirror items.* columns (snake_case verbatim). */
export interface CohesionItem {
  dominant_color_hex: string | null;
  secondary_color_hex: string | null;
  formality_rank: number | null; // 1=gym .. 5=nice_dinner
  fit: string | null;
  climate_zone: ClimateZone;
  category: ItemCategory;
}

/**
 * The ONE input shape for both call sites:
 *  - discovery: items = [candidate, ...relevant wardrobe anchors]
 *  - outfit builder: items = the full slot-map of filled slots
 * There is no separate single-candidate entry point.
 */
export interface CohesionInput {
  items: CohesionItem[];
  targetClimate: ClimateZone;
}

export interface Stage1Result {
  passedGates: boolean;   // fit + formality + climate hard gates, run BEFORE scoring
  cohesionScore: number;  // [0,1], clamped, deterministic; 0 when gates fail
  gateFailures: string[]; // names of failed gates, e.g. ['fit','climate']
}
