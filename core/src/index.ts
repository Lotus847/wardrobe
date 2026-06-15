export type { CohesionItem, CohesionInput, Stage1Result } from './cohesion/types.js';
export type { Hsv } from './cohesion/color.js';
export type { GateResult } from './cohesion/gates.js';
export { hexToHsv, hueDistanceDeg, isNeutral } from './cohesion/color.js';
export { fitGate, formalityGate, climateGate } from './cohesion/gates.js';
export { scoreCohesionStage1 } from './cohesion/stage1.js';

// Outfit builder (Part 6 / O1).
export type {
  RotationItem,
} from './outfit/rotation.js';
export {
  rotationWeight,
  finalRankScore,
  avgRotationWeight,
  ROTATION_PENALTY,
} from './outfit/rotation.js';
export type {
  BuilderItem,
  SlotPlan,
  BuiltOutfit,
  AssembleResult,
} from './outfit/builder.js';
export {
  slotPlanner,
  candidateFilter,
  combinationBuilder,
  assembleOutfits,
  MIN_COHESION,
  DEFAULT_BEAM_K,
} from './outfit/builder.js';

// Discovery gates + comparative heuristic (Part 7 / D2). No LLM — deterministic.
export type {
  DiscoveryProduct,
  DiscoveryPrefs,
  PriceClimateGateResult,
  QuotaContext,
  ComparativeContext,
  ComparativeResult,
} from './discovery/filter.js';
export {
  priceClimateGate,
  surfaceable,
  applyPremiumQuota,
  comparativeNote,
  PREMIUM_PER_STANDARD,
  PREMIUM_BUDGET_FLOOR_CENTS,
  COMPAT_FLAG_THRESHOLD,
} from './discovery/filter.js';
