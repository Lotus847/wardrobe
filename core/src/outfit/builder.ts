// Outfit builder (spec §SlotPlanner/§CandidateFilter/§CombinationBuilder/
// §CohesionScorer/§RotationAdjuster). Pure + deterministic; NO DB, NO I/O.
//
// Pipeline per activity:
//   1. slotPlanner      -> which slots to fill (required + optional) for the activity
//   2. candidateFilter  -> per-slot candidate pools after the §827 HARD gates
//   3. combinationBuilder -> beam search (K=12) seeded on the strongest neutral
//                            bottom; greedily adds highest-pairwise-cohesion pieces;
//                            distinct slot-maps, item in <=1 slot per outfit
//   4. score each full slot-map via scoreCohesionStage1 (REUSED engine, whole
//      slot-map as the palette) -> cohesion_score; blend with rotation -> finalRank
//   5. de-dup so any item appears in <=2 of the day's returned outfits; drop below
//      MIN_COHESION; order by finalRank desc.
//
// The HARD gates (climate/formality/fit) are reused from @wardrobe/core (cohesion/
// gates), and the cohesion score reuses scoreCohesionStage1 — there is NO second
// cohesion entry point.
import type { ClimateZone, ItemCategory, ActivityContext, OutfitSlot } from '@wardrobe/db/ztypes.js';
import type { CohesionItem } from '../cohesion/types.js';
import { hexToHsv, isNeutral } from '../cohesion/color.js';
import { climateGate, formalityGate, fitGate } from '../cohesion/gates.js';
import { scoreCohesionStage1 } from '../cohesion/stage1.js';
import { rotationWeight, finalRankScore, type RotationItem } from './rotation.js';

/** Minimum cohesion for a complete outfit to be emitted (§858). */
export const MIN_COHESION = 0.35;
/** Beam width for the combination search (§829). */
export const DEFAULT_BEAM_K = 12;
/** An item may appear in at most this many of a day's outfits (§829 hard de-dup). */
const MAX_OUTFITS_PER_ITEM = 2;

/** A garment as the builder sees it — cohesion fields + rotation fields + identity. */
export interface BuilderItem extends CohesionItem, RotationItem {
  id: string;
}

/** A planned slot layout for one activity. */
export interface SlotPlan {
  activity: ActivityContext;
  required: OutfitSlot[];
  optional: OutfitSlot[];
}

/** A built outfit: one item per filled slot, plus its scores. */
export interface BuiltOutfit {
  slots: Partial<Record<OutfitSlot, BuilderItem>>;
  cohesionScore: number;
  finalRankScore: number;
}

/** assembleOutfits result for ONE activity. */
export interface AssembleResult {
  activity: ActivityContext;
  outfits: BuiltOutfit[];
  skipped: boolean;
  skipReason?: string;
}

// slot <-> category mapping (the schema's outfit_slot enum vs item_category enum).
const SLOT_CATEGORY: Record<OutfitSlot, ItemCategory> = {
  top: 'tops',
  bottom: 'bottoms',
  outerwear: 'outerwear',
  shoes: 'shoes',
  hat: 'hats',
  accessory: 'accessories',
};

// ----------------------------------------------------------------------------
// 1) SlotPlanner (§825)
// ----------------------------------------------------------------------------

/**
 * top/bottom/shoes always required; outerwear required iff outerwearRequired AND
 * the zone is not miami_warm (heavy outerwear forbidden for miami_warm); hat +
 * accessory always optional (only ever filled when a cohesive candidate exists).
 */
export function slotPlanner(
  activity: ActivityContext,
  outerwearRequired: boolean,
  targetClimate: ClimateZone = 'all_climate',
): SlotPlan {
  const required: OutfitSlot[] = ['top', 'bottom', 'shoes'];
  // miami_warm never takes heavy outerwear even on a (relatively) cool day.
  if (outerwearRequired && targetClimate !== 'miami_warm') {
    required.push('outerwear');
  }
  return { activity, required, optional: ['hat', 'accessory'] };
}

// ----------------------------------------------------------------------------
// 2) CandidateFilter (§827 HARD gates)
// ----------------------------------------------------------------------------

/**
 * The per-slot candidate pool: items in the slot's category that individually pass
 * the climate gate (item.climate_zone = target OR all_climate). The formality and
 * fit gates are SET gates (they constrain a whole slot-map), so they are not used
 * to pre-drop single items here — combinationBuilder enforces them on each assembled
 * slot-map via scoreCohesionStage1's gate pass. NULL fit / NULL formality are
 * admitted (penalized downstream, never auto-rejected).
 */
export function candidateFilter(
  items: BuilderItem[],
  slot: OutfitSlot,
  targetClimate: ClimateZone,
): BuilderItem[] {
  const category = SLOT_CATEGORY[slot];
  return items.filter((it) => {
    if (it.category !== category) return false;
    // single-item climate gate — reuse the canonical gate so the rule lives once.
    return climateGate([it], targetClimate).passed;
  });
}

// ----------------------------------------------------------------------------
// 3) CombinationBuilder — beam search (§829)
// ----------------------------------------------------------------------------

/** Strongest-neutral sort key for the seed bottom: neutrals first, then by chroma. */
function neutralRank(it: BuilderItem): number {
  if (!it.dominant_color_hex) return 2; // unknown color sorts after real neutrals
  const hsv = hexToHsv(it.dominant_color_hex);
  if (!hsv) return 2;
  if (isNeutral(hsv)) return hsv.s; // among neutrals, the LEAST saturated is "strongest"
  return 1 + hsv.s; // non-neutrals after all neutrals
}

/** Pairwise cohesion of a candidate against the already-chosen items (gates ignored here). */
function pairwiseGain(chosen: BuilderItem[], cand: BuilderItem, targetClimate: ClimateZone): number {
  const palette: CohesionItem[] = [...chosen, cand];
  const r = scoreCohesionStage1({ items: palette, targetClimate });
  // If the partial set trips a gate, treat as worst (it can't lead anywhere valid).
  return r.passedGates ? r.cohesionScore : -1;
}

interface PartialOutfit {
  slots: Partial<Record<OutfitSlot, BuilderItem>>;
  usedIds: Set<string>;
}

/** A stable signature for a filled slot-map (for distinct-outfit de-dup). */
function slotMapSignature(slots: Partial<Record<OutfitSlot, BuilderItem>>): string {
  return Object.entries(slots)
    .map(([s, it]) => `${s}:${it!.id}`)
    .sort()
    .join('|');
}

/**
 * Beam search over the required slots (then optional, only when they improve
 * cohesion). Seeds the beam on the strongest neutral-anchored bottom; greedily adds
 * the highest-pairwise-cohesion piece per slot, keeping the top-K partials. Returns
 * COMPLETE outfits (all required slots filled), each a distinct slot-map. Empty
 * required pool -> [].
 */
export function combinationBuilder(
  items: BuilderItem[],
  plan: SlotPlan,
  targetClimate: ClimateZone,
  beamK: number = DEFAULT_BEAM_K,
): BuiltOutfit[] {
  // Per-slot pools.
  const pools = new Map<OutfitSlot, BuilderItem[]>();
  for (const slot of [...plan.required, ...plan.optional]) {
    pools.set(slot, candidateFilter(items, slot, targetClimate));
  }
  // Any REQUIRED slot with an empty pool -> cannot build anything.
  for (const slot of plan.required) {
    if ((pools.get(slot)?.length ?? 0) === 0) return [];
  }

  // Seed the beam on the strongest-neutral bottoms (§829), bounded to beamK seeds.
  const bottoms = [...(pools.get('bottom') ?? [])].sort(
    (a, b) => neutralRank(a) - neutralRank(b),
  );
  let beam: PartialOutfit[] = bottoms.slice(0, beamK).map((b) => ({
    slots: { bottom: b },
    usedIds: new Set([b.id]),
  }));
  if (beam.length === 0) return [];

  // Fill the remaining REQUIRED slots, then any optional slots that improve cohesion.
  const remainingRequired = plan.required.filter((s) => s !== 'bottom');

  const expand = (slot: OutfitSlot, requireImprovement: boolean): void => {
    const pool = pools.get(slot) ?? [];
    const next: { partial: PartialOutfit; score: number }[] = [];
    for (const partial of beam) {
      const chosen = Object.values(partial.slots) as BuilderItem[];
      let bestForThis = requireImprovement
        ? { partial, score: scoreSlotMap(partial.slots, targetClimate) }
        : null;
      for (const cand of pool) {
        if (partial.usedIds.has(cand.id)) continue;
        const gain = pairwiseGain(chosen, cand, targetClimate);
        if (gain < 0) continue; // gate-violating partial
        const slots = { ...partial.slots, [slot]: cand };
        const score = scoreSlotMap(slots, targetClimate);
        if (score < 0) continue; // gate-violating full partial
        const cont: PartialOutfit = {
          slots,
          usedIds: new Set([...partial.usedIds, cand.id]),
        };
        if (requireImprovement) {
          // only keep an optional add when it strictly helps the current best.
          if (!bestForThis || score > bestForThis.score) {
            bestForThis = { partial: cont, score };
          }
        } else {
          next.push({ partial: cont, score });
        }
      }
      if (requireImprovement && bestForThis) next.push(bestForThis);
    }
    // Keep the top-K distinct partials by partial-cohesion.
    next.sort((a, b) => b.score - a.score);
    const seen = new Set<string>();
    const kept: PartialOutfit[] = [];
    for (const n of next) {
      const sig = slotMapSignature(n.partial.slots);
      if (seen.has(sig)) continue;
      seen.add(sig);
      kept.push(n.partial);
      if (kept.length >= beamK) break;
    }
    beam = kept;
  };

  for (const slot of remainingRequired) {
    expand(slot, false);
    if (beam.length === 0) return [];
  }
  // Optional slots: only filled when they improve the slot-map cohesion (§825).
  for (const slot of plan.optional) {
    if ((pools.get(slot)?.length ?? 0) === 0) continue;
    expand(slot, true);
  }

  // Materialize complete, distinct outfits (cohesion only; rotation added later).
  const out: BuiltOutfit[] = [];
  const sigs = new Set<string>();
  for (const partial of beam) {
    // ensure all required slots are present
    if (!plan.required.every((s) => partial.slots[s])) continue;
    const sig = slotMapSignature(partial.slots);
    if (sigs.has(sig)) continue;
    sigs.add(sig);
    const cohesionScore = scoreSlotMap(partial.slots, targetClimate);
    if (cohesionScore < 0) continue;
    out.push({ slots: partial.slots, cohesionScore, finalRankScore: cohesionScore });
  }
  return out;
}

/** scoreCohesionStage1 over the filled slot-map; -1 if a gate fails. */
function scoreSlotMap(
  slots: Partial<Record<OutfitSlot, BuilderItem>>,
  targetClimate: ClimateZone,
): number {
  const items = Object.values(slots) as BuilderItem[];
  const r = scoreCohesionStage1({ items, targetClimate });
  return r.passedGates ? r.cohesionScore : -1;
}

// ----------------------------------------------------------------------------
// 4) AssembleOutfits — score, rotation-adjust, de-dup, rank (§831/§833/§858)
// ----------------------------------------------------------------------------

/**
 * Build, score (REUSED scoreCohesionStage1 over the whole slot-map for
 * cohesion_score), rotation-adjust (finalRankScore), drop below MIN_COHESION,
 * enforce "any item in <=2 outfits", and return complete outfits ordered by
 * finalRankScore desc. An empty required-slot pool -> skipped with a structured
 * reason (never an incomplete outfit).
 */
export function assembleOutfits(
  items: BuilderItem[],
  activity: ActivityContext,
  targetClimate: ClimateZone,
  outerwearRequired: boolean,
  now: Date = new Date(),
): AssembleResult {
  const plan = slotPlanner(activity, outerwearRequired, targetClimate);

  // Pre-check required pools so we can emit a precise skip reason.
  for (const slot of plan.required) {
    const pool = candidateFilter(items, slot, targetClimate);
    if (pool.length === 0) {
      return {
        activity,
        outfits: [],
        skipped: true,
        skipReason: `no eligible item for required slot "${slot}" (climate=${targetClimate})`,
      };
    }
  }

  const built = combinationBuilder(items, plan, targetClimate, DEFAULT_BEAM_K);
  if (built.length === 0) {
    return {
      activity,
      outfits: [],
      skipped: true,
      skipReason: `could not assemble a complete outfit above MIN_COHESION (${MIN_COHESION}) for ${activity}`,
    };
  }

  // Rotation: max wear-count over the whole wardrobe is the frequency denominator.
  const maxWearCount = items.reduce((m, it) => Math.max(m, it.wear_count ?? 0), 0);

  // Score each outfit's finalRank.
  const scored = built.map((o) => {
    const pieces = Object.values(o.slots) as BuilderItem[];
    let sum = 0;
    for (const p of pieces) sum += rotationWeight(p, maxWearCount, now);
    const avg = pieces.length > 0 ? sum / pieces.length : 1;
    return {
      ...o,
      finalRankScore: finalRankScore(o.cohesionScore, avg),
    };
  });

  // Drop below MIN_COHESION (never pad a sparse closet below the floor).
  const eligible = scored.filter((o) => o.cohesionScore >= MIN_COHESION);
  // Best first.
  eligible.sort((a, b) => b.finalRankScore - a.finalRankScore);

  // Enforce: any item appears in <=2 of the returned outfits.
  const itemCounts = new Map<string, number>();
  const final: BuiltOutfit[] = [];
  for (const o of eligible) {
    const ids = (Object.values(o.slots) as BuilderItem[]).map((it) => it.id);
    if (ids.some((id) => (itemCounts.get(id) ?? 0) >= MAX_OUTFITS_PER_ITEM)) continue;
    for (const id of ids) itemCounts.set(id, (itemCounts.get(id) ?? 0) + 1);
    final.push(o);
  }

  if (final.length === 0) {
    return {
      activity,
      outfits: [],
      skipped: true,
      skipReason: `no outfit reached MIN_COHESION (${MIN_COHESION}) for ${activity}`,
    };
  }

  return { activity, outfits: final, skipped: false };
}
