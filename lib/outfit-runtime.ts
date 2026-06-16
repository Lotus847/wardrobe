// Render-safe lazy outfit generation for the /outfits RSC page.
//
// The `generateOutfits` Server Action calls revalidateTag(), which Next 15
// forbids DURING a render ("revalidateTag ... during render is unsupported").
// The page lazily generates a batch on first load *while rendering*, so it must
// use this variant: same connect + advisory-lock + idempotent tx, but WITHOUT
// revalidateTag — the page re-reads fresh rows immediately after, so there is
// nothing to invalidate. The revalidating action stays for button-driven
// (regenerate/accept/reject) mutations, which run outside render.
import { getPool } from '@/lib/db';
import { generateOutfitsTx } from '@/lib/outfit-generation';
import type { ClimateZone } from '@wardrobe/db/ztypes';

// MUST match OUTFIT_GEN_LOCK_KEY in lib/actions/outfits.ts so render-time
// generation and the regenerate button mutually exclude on the same lock.
const OUTFIT_GEN_LOCK_KEY = 7263987654322n;

/**
 * Generate today's outfit batch for `(date, zone)` if missing — render-safe
 * (no revalidateTag). Idempotent + advisory-lock guarded; a concurrent holder
 * simply bails (the batch is idempotent, so the caller's re-read sees it).
 * Returns whether the live climate fetch failed soft (zone stays authoritative).
 */
export async function ensureOutfits(
  date: string,
  zone: ClimateZone,
): Promise<{ climateFailSoft: boolean }> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const lock = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [OUTFIT_GEN_LOCK_KEY],
    );
    if (lock.rows[0]?.locked !== true) {
      return { climateFailSoft: false };
    }
    try {
      await client.query('BEGIN');
      const result = await generateOutfitsTx(client, date, zone);
      await client.query('COMMIT');
      return { climateFailSoft: result.climate.failSoft };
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
