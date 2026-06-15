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
