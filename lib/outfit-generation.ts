// Outfit generation core (the non-action half of O3). Kept OUT of the
// 'use server' actions file (which may only export async functions) so it can
// export plain helpers and be unit-callable.
//
// generateOutfitsTx(client, date, zone):
//   - advisory-lock guarded by the CALLER (the action checks out a client, takes
//     pg_try_advisory_lock, then calls this);
//   - idempotent on (suggested_for_date, climate_zone, activity): if a batch for
//     this (date, zone) already exists, it is a no-op (returns existing count);
//   - loads owned/active items, resolves the live climate (Open-Meteo, fail-soft),
//     runs assembleOutfits per activity, persists outfits + outfit_items
//     (decision='pending'), writing a DETERMINISTIC local note to
//     llm_judge_notes (there is NO LLM locally).
//
// All writes share the caller's transaction (one BEGIN/COMMIT in the action).
import type { PoolClient } from 'pg';
import {
  assembleOutfits,
  type BuilderItem,
  type BuiltOutfit,
} from '@wardrobe/core';
import type {
  ClimateZone,
  ActivityContext,
  OutfitSlot,
} from '@wardrobe/db/ztypes';
import { resolveClimate, type ResolvedClimate } from './weather';

/** Activities we curate a daily outfit for (one per activity_context value). */
const ACTIVITIES: ActivityContext[] = ['gym', 'hangout', 'nice_dinner'];

/** Row shape the generator loads per eligible item. */
interface DbItem {
  id: string;
  category: BuilderItem['category'];
  dominant_color_hex: string | null;
  secondary_color_hex: string | null;
  formality_rank: number | null;
  fit: string | null;
  climate_zone: ClimateZone;
  wear_count: number;
  last_worn_at: string | null;
}

export interface GenerateResult {
  /** TRUE when an existing batch was reused (idempotent no-op). */
  reused: boolean;
  /** Number of outfit rows that exist for (date, zone) after the call. */
  outfitCount: number;
  /** The resolved climate (so the UI can show a fail-soft banner). */
  climate: ResolvedClimate;
}

/** Deterministic local "judge" note — neutral-anchored hint + the cohesion value. */
export function localJudgeNote(outfit: BuiltOutfit): string {
  const pieces = Object.values(outfit.slots).filter(Boolean) as BuilderItem[];
  const withHex = pieces.filter((p) => p.dominant_color_hex);
  return `neutral-anchored, ${pieces.length} pieces, cohesion ${outfit.cohesionScore.toFixed(
    2,
  )}${withHex.length ? '' : ' (no color data)'}`;
}

function toBuilderItem(r: DbItem): BuilderItem {
  return {
    id: r.id,
    category: r.category,
    dominant_color_hex: r.dominant_color_hex,
    secondary_color_hex: r.secondary_color_hex,
    formality_rank: r.formality_rank,
    fit: r.fit,
    climate_zone: r.climate_zone,
    wear_count: r.wear_count ?? 0,
    last_worn_at: r.last_worn_at,
  };
}

/** Count existing outfit rows for (date, zone), optionally only the pending ones. */
async function countBatch(
  client: PoolClient,
  date: string,
  zone: ClimateZone,
  pendingOnly = false,
): Promise<number> {
  const { rows } = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM outfits
       WHERE suggested_for_date = $1 AND climate_zone = $2
       ${pendingOnly ? `AND decision = 'pending'` : ''}`,
    [date, zone],
  );
  return rows[0]?.n ?? 0;
}

/**
 * Generate (or reuse) the daily per-climate outfit batch inside the caller's
 * transaction. Idempotent on (suggested_for_date, climate_zone, activity).
 *
 * `fetchImpl` is forwarded to resolveClimate so callers/tests can inject a
 * fixture fetch (the live default is the global fetch).
 */
export async function generateOutfitsTx(
  client: PoolClient,
  date: string,
  zone: ClimateZone,
  fetchImpl?: typeof fetch,
): Promise<GenerateResult> {
  // Resolve climate first (used for the banner even on the reuse path).
  const climate = fetchImpl
    ? await resolveClimate(zone, fetchImpl)
    : await resolveClimate(zone);

  // Idempotency: an existing PENDING batch for (date, zone) is a no-op. We count
  // pending-only so regenerate (which deletes pending) always rebuilds; decided
  // (accepted/rejected) outfits are preserved and re-insert is guarded per
  // activity by ON CONFLICT (suggested_for_date, climate_zone, activity).
  const existingPending = await countBatch(client, date, zone, true);
  if (existingPending > 0) {
    const total = await countBatch(client, date, zone);
    return { reused: true, outfitCount: total, climate };
  }

  // Load owned/active eligible items.
  const { rows } = await client.query<DbItem>(
    `SELECT id, category, dominant_color_hex, secondary_color_hex,
            formality_rank, fit, climate_zone, wear_count, last_worn_at
       FROM items
      WHERE status IN ('owned', 'active')`,
  );
  const items = rows.map(toBuilderItem);

  const now = new Date();
  let inserted = 0;

  for (const activity of ACTIVITIES) {
    const res = assembleOutfits(items, activity, zone, climate.outerwearRequired, now);
    if (res.skipped || res.outfits.length === 0) continue;
    // One curated outfit per activity (the activity column is part of the
    // idempotency key, so we persist the single best per activity).
    const best = res.outfits[0]!;

    // Insert the outfit. ON CONFLICT (date, zone, activity) DO NOTHING makes a
    // concurrent/duplicate generation a no-op even under the advisory lock.
    const ins = await client.query<{ id: string }>(
      `INSERT INTO outfits
         (activity, climate_zone, cohesion_score, llm_judge_notes, decision,
          suggested_for_date)
       VALUES ($1, $2, $3, $4, 'pending', $5)
       ON CONFLICT (suggested_for_date, climate_zone, activity) DO NOTHING
       RETURNING id`,
      [activity, zone, best.cohesionScore, localJudgeNote(best), date],
    );
    const outfitId = ins.rows[0]?.id;
    if (!outfitId) continue; // conflict -> already present, skip its items

    for (const [slot, item] of Object.entries(best.slots)) {
      if (!item) continue;
      await client.query(
        `INSERT INTO outfit_items (outfit_id, item_id, slot)
         VALUES ($1, $2, $3::outfit_slot)
         ON CONFLICT DO NOTHING`,
        [outfitId, item.id, slot as OutfitSlot],
      );
    }
    inserted++;
  }

  const outfitCount = await countBatch(client, date, zone);
  return { reused: false, outfitCount, climate };
}

export interface DecisionTxResult {
  /** TRUE when the outfit was already decided (or missing) — a no-op. */
  noop: boolean;
}

/**
 * Accept-an-outfit transaction body (shared by the Server Action). Inside the
 * caller's transaction: flip decision='accepted'/decided_at ONLY if still pending
 * (atomic guard), insert wear_log + wear_log_items for each non-archived piece,
 * and wear_count++/last_worn_at=now() on each. Double-accept is a no-op.
 */
export async function acceptOutfitTx(
  client: PoolClient,
  outfitId: string,
): Promise<DecisionTxResult> {
  const upd = await client.query(
    `UPDATE outfits
        SET decision = 'accepted', decided_at = now()
      WHERE id = $1 AND decision = 'pending'
      RETURNING id`,
    [outfitId],
  );
  if (upd.rowCount === 0) return { noop: true };

  const wl = await client.query<{ id: string }>(
    `INSERT INTO wear_log (outfit_id) VALUES ($1) RETURNING id`,
    [outfitId],
  );
  const wearLogId = wl.rows[0]!.id;

  // Archived-mid-pending: never log a retired item.
  const pieces = await client.query<{ item_id: string; slot: string }>(
    `SELECT oi.item_id, oi.slot
       FROM outfit_items oi
       JOIN items it ON it.id = oi.item_id
      WHERE oi.outfit_id = $1 AND it.status <> 'archived'`,
    [outfitId],
  );
  for (const p of pieces.rows) {
    await client.query(
      `INSERT INTO wear_log_items (wear_log_id, item_id, slot)
       VALUES ($1, $2, $3::outfit_slot)
       ON CONFLICT (wear_log_id, item_id) DO NOTHING`,
      [wearLogId, p.item_id, p.slot],
    );
    await client.query(
      `UPDATE items
          SET wear_count = wear_count + 1, last_worn_at = now(), updated_at = now()
        WHERE id = $1`,
      [p.item_id],
    );
  }
  return { noop: false };
}

/** Anything with a `.query` (a pg.Pool or a checked-out PoolClient). */
type Queryable = Pick<PoolClient, 'query'>;

/**
 * Reject-an-outfit: decision='rejected'/decided_at, NO wear writes. Single
 * statement, so it accepts a Pool or a client. Re-reject is a no-op.
 */
export async function rejectOutfitTx(
  client: Queryable,
  outfitId: string,
): Promise<DecisionTxResult> {
  const upd = await client.query(
    `UPDATE outfits
        SET decision = 'rejected', decided_at = now()
      WHERE id = $1 AND decision = 'pending'`,
    [outfitId],
  );
  return { noop: upd.rowCount === 0 };
}
