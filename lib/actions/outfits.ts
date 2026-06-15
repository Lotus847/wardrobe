'use server';

// Outfit Server Actions (O3). A 'use server' module may only export async
// functions, so the generation core lives in lib/outfit-generation.ts and the
// query in lib/queries.ts; these are the thin, lock-guarded mutation entrypoints.
//
//   generateOutfits(date, zone) — advisory-lock guarded + idempotent. Loads
//     owned/active items, resolves climate (Open-Meteo, fail-soft), assembles per
//     activity, persists outfits + outfit_items (decision='pending').
//   acceptOutfit(outfitId)      — ONE transaction: decision='accepted' +
//     wear_log + wear_log_items + wear_count++ + last_worn_at=now(); guarded
//     `decision <> 'pending'` no-op (double-accept safe).
//   rejectOutfit(outfitId)      — decision='rejected'; NO wear writes.
//   regenerate(date, zone)      — clear that climate's PENDING outfits for the
//     date, then rebuild.
//
// Each mutation calls revalidateTag(TAGS.outfits) so the cached read refreshes.
import { revalidateTag } from 'next/cache';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';
import {
  generateOutfitsTx,
  acceptOutfitTx,
  rejectOutfitTx,
} from '@/lib/outfit-generation';
import type { ClimateZone } from '@wardrobe/db/ztypes';

/**
 * Distinct advisory-lock key for outfit generation (NOT the worker-tick key in
 * worker/src/constants.ts). Non-blocking: a concurrent generation simply skips
 * (the batch is idempotent, so the loser sees the winner's rows on its read).
 */
const OUTFIT_GEN_LOCK_KEY = 7263987654322n;

export interface GenerateOutfitsResult {
  ok: boolean;
  /** TRUE when a concurrent generation held the lock (we did not generate). */
  lockBusy?: boolean;
  reused?: boolean;
  outfitCount?: number;
  /** Banner: the climate fetch failed soft (zone still authoritative). */
  climateFailSoft?: boolean;
}

/** Today's local date as YYYY-MM-DD (the suggested_for_date half of the key). */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function generateOutfits(
  date: string,
  zone: ClimateZone,
): Promise<GenerateOutfitsResult> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    // Non-blocking advisory lock guards the lazy-trigger path.
    const lock = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [OUTFIT_GEN_LOCK_KEY],
    );
    if (lock.rows[0]?.locked !== true) {
      // Another request is generating this batch; it is idempotent, so just bail.
      return { ok: true, lockBusy: true };
    }
    try {
      await client.query('BEGIN');
      const result = await generateOutfitsTx(client, date, zone);
      await client.query('COMMIT');
      revalidateTag(TAGS.outfits);
      return {
        ok: true,
        reused: result.reused,
        outfitCount: result.outfitCount,
        climateFailSoft: result.climate.failSoft,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [OUTFIT_GEN_LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}

/** Convenience: generate for today's date in `zone`. */
export async function generateOutfitsToday(
  zone: ClimateZone,
): Promise<GenerateOutfitsResult> {
  return generateOutfits(todayIso(), zone);
}

export interface OutfitDecisionResult {
  ok: boolean;
  /** TRUE when the outfit was already decided (no-op) or not found. */
  noop?: boolean;
}

/**
 * Accept an outfit in ONE transaction: decision='accepted'/decided_at, a wear_log
 * row + wear_log_items for each piece, and wear_count++/last_worn_at=now() on each
 * worn item. Guarded `decision <> 'pending'` -> double-accept is a no-op.
 */
export async function acceptOutfit(
  outfitId: string,
): Promise<OutfitDecisionResult> {
  const pool = getPool();
  const client = await pool.connect();
  let noop = false;
  try {
    await client.query('BEGIN');
    const res = await acceptOutfitTx(client, outfitId);
    noop = res.noop;
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // Wear stats changed the wardrobe rotation view too.
  revalidateTag(TAGS.outfits);
  revalidateTag(TAGS.wardrobe);
  return { ok: true, noop };
}

/**
 * Reject an outfit: decision='rejected'/decided_at, NO wear writes. Guarded
 * `decision <> 'pending'` -> no-op on a re-reject.
 */
export async function rejectOutfit(
  outfitId: string,
): Promise<OutfitDecisionResult> {
  const pool = getPool();
  const res = await rejectOutfitTx(pool, outfitId);
  revalidateTag(TAGS.outfits);
  return { ok: true, noop: res.noop };
}

/**
 * Regenerate the (date, zone) batch: clear that climate's PENDING outfits for the
 * date (kept accepted/rejected outfits are preserved as history), then rebuild.
 * Advisory-lock guarded like generateOutfits.
 */
export async function regenerate(
  date: string,
  zone: ClimateZone,
): Promise<GenerateOutfitsResult> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const lock = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [OUTFIT_GEN_LOCK_KEY],
    );
    if (lock.rows[0]?.locked !== true) {
      return { ok: true, lockBusy: true };
    }
    try {
      await client.query('BEGIN');
      // Drop only the PENDING outfits for this (date, zone). outfit_items cascade.
      await client.query(
        `DELETE FROM outfits
           WHERE suggested_for_date = $1 AND climate_zone = $2 AND decision = 'pending'`,
        [date, zone],
      );
      const result = await generateOutfitsTx(client, date, zone);
      await client.query('COMMIT');
      revalidateTag(TAGS.outfits);
      return {
        ok: true,
        reused: result.reused,
        outfitCount: result.outfitCount,
        climateFailSoft: result.climate.failSoft,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [OUTFIT_GEN_LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}
