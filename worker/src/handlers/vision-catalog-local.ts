// Local vision-catalog handler — the NO-Claude-key fallback extractor.
//
// Contract (spec §680, "→ owned" persistence transaction) preserved verbatim so a
// later real-Claude swap is a drop-in: every attribute is written as a
// {value, confidence, source} triple into item_attributes (UNIQUE (item_id,
// attr_name)); the job still flows through the `vision_catalog` queue; only the
// EXTRACTOR is local. Here that extractor is `sharp` dominant-color analysis.
//
// HARD RULE: the local fallback infers exactly ONE real value — dominant_color
// (source='inferred', auto-settled needs_confirmation=FALSE, mirrored into
// items.dominant_color_hex). category/style/fit/material are seeded as
// needs_confirmation=TRUE "confirm chips" (the user settles them; category carries
// the item's known category value, the rest stay NULL placeholders — we do NOT
// invent style/fit/material). brand/size stay NULL (source='inferred', no confirm
// guess): they are authoritative ONLY from a tag OCR, so we NEVER fabricate them.
//
// Module resolution note: this imports the pure color fn from lib/images.ts via a
// relative `.js` specifier (NodeNext). lib/images.ts has no relative imports of its
// own (only the `sharp` bare specifier), so it resolves cleanly here without
// duplicating the function into core. lib/storage.ts is imported the same way for
// the on-disk image read (same UPLOAD_DIR the upload action wrote to).
import { readFile } from 'node:fs/promises';
import type { Pool, PoolClient } from 'pg';
import type { Job } from '@wardrobe/db/types.js';
import { getWorkerPool } from '@wardrobe/db/client.js';
import { dominantColorHex, downscale } from '../../../lib/images.js';
import { resolveStoredPath } from '../../../lib/storage.js';

type Db = Pool | PoolClient;

/** Local fallback "model" name recorded on the vision_jobs audit row. */
export const LOCAL_VISION_MODEL = 'local-sharp-fallback';

interface VisionCatalogPayload {
  item_id: string;
  image_name?: string;
}

/** Has-the-method discriminator: a Pool exposes connect(); a PoolClient does not BEGIN one for us. */
function isPool(db: Db): db is Pool {
  // Pool#connect returns a client; PoolClient also has connect on the prototype in
  // some pg versions, so we instead check for `query` + the absence of `release`
  // (only checked-out clients carry release()).
  return typeof (db as PoolClient).release !== 'function';
}

/**
 * The local catalog handler. Compatible with the JobHandler registry signature
 * (`(job) => Promise<void>`); the optional `db` lets the upload Server Action and
 * tests inject a pool/client. When `db` is a Pool (or omitted → the worker pool),
 * the work runs inside its own BEGIN/COMMIT transaction; when a PoolClient is
 * passed (e.g. the rolled-back test client), it runs on that existing transaction.
 */
export async function visionCatalogLocal(job: Job, db?: Db): Promise<void> {
  const payload = job.payload as unknown as VisionCatalogPayload;
  const itemId = payload.item_id;
  if (!itemId) throw new Error('vision_catalog: payload.item_id is required');

  const target: Db = db ?? getWorkerPool();

  if (isPool(target)) {
    const client = await target.connect();
    try {
      await client.query('BEGIN');
      await runCatalog(client, itemId, payload.image_name);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } else {
    // Caller owns the transaction (inline upload action client / rolled-back test).
    await runCatalog(target, itemId, payload.image_name);
  }
}

/** Compute the dominant color of the saved image; throws if no bytes are available. */
async function extractDominantColor(imageName?: string): Promise<string> {
  if (!imageName) {
    throw new Error('vision_catalog: payload.image_name is required for local color extraction');
  }
  const path = resolveStoredPath(imageName);
  const bytes = await readFile(path);
  const safe = await downscale(bytes); // server-side safety-net resize
  return dominantColorHex(safe);
}

/**
 * The single persistence transaction (spec §680), run on a client whose
 * transaction the CALLER owns. Idempotent: status-guarded against double-processing
 * (an already-`cataloged_at` item is skipped) and every attribute write upserts on
 * UNIQUE (item_id, attr_name) while NEVER overwriting a source='user_edited' row.
 */
async function runCatalog(
  c: PoolClient,
  itemId: string,
  imageName: string | undefined,
): Promise<void> {
  // --- status guard: skip if already cataloged (no double-processing) ---------
  const existing = await c.query(
    'SELECT cataloged_at, category FROM items WHERE id = $1 FOR UPDATE',
    [itemId],
  );
  if (existing.rowCount === 0) {
    throw new Error(`vision_catalog: item ${itemId} not found`);
  }
  if (existing.rows[0].cataloged_at != null) {
    return; // already cataloged — idempotent no-op
  }
  const category: string = existing.rows[0].category;

  const hex = await extractDominantColor(imageName);

  // --- 1+2. Upsert item_attributes (skip user_edited; needs_confirmation rule) -
  // The ONE inferred real value: dominant_color, high confidence, auto-settled.
  await upsertAttribute(c, itemId, 'dominant_color', hex, 'high');
  // Confirm chips: category carries the item's known category; style/fit/material
  // are NULL placeholders the user (or a later Claude pass) settles. All medium →
  // needs_confirmation=TRUE.
  await upsertAttribute(c, itemId, 'category', category, 'medium');
  await upsertAttribute(c, itemId, 'style', null, 'medium');
  await upsertAttribute(c, itemId, 'fit', null, 'medium');
  await upsertAttribute(c, itemId, 'material', null, 'medium');
  // brand/size: authoritative only from a tag OCR → NEVER fabricated. Recorded as
  // inferred NULL with needs_confirmation=FALSE (a "scan the tag" prompt, never a
  // confirm-this-guess chip). high confidence keeps needs_confirmation FALSE.
  await upsertAttribute(c, itemId, 'brand', null, 'high');
  await upsertAttribute(c, itemId, 'size', null, 'high');

  // --- 3. Mirror HIGH-confidence resolved values into items.* ------------------
  // Only dominant_color is high-confidence here; brand/size are NULL (do not
  // overwrite). climate_zone defaults to all_climate; formality_rank left NULL.
  // --- 5+7. defaults + cataloged_at -------------------------------------------
  await c.query(
    `UPDATE items
        SET dominant_color_hex = $2,
            climate_zone = COALESCE(climate_zone, 'all_climate'),
            cataloged_at = now(),
            updated_at = now()
      WHERE id = $1`,
    [itemId, hex],
  );

  // --- 6. vision_jobs audit row -----------------------------------------------
  await c.query(
    `INSERT INTO vision_jobs (item_id, model, garment_processed, tag_processed, status, completed_at)
     VALUES ($1, $2, TRUE, FALSE, 'done', now())`,
    [itemId, LOCAL_VISION_MODEL],
  );
}

/**
 * Upsert one item_attributes provenance row (source='inferred', vision_model=the
 * local model). needs_confirmation = (confidence IN (medium,low)) — the single
 * auto-settle-vs-chip rule. ON CONFLICT (item_id, attr_name) updates EXCEPT when
 * the stored row is already source='user_edited' (a user override is authoritative
 * thereafter — never clobbered by a re-catalog).
 */
async function upsertAttribute(
  c: PoolClient,
  itemId: string,
  attrName: string,
  value: string | null,
  confidence: 'high' | 'medium' | 'low',
): Promise<void> {
  const needsConfirmation = confidence === 'medium' || confidence === 'low';
  await c.query(
    `INSERT INTO item_attributes
       (item_id, attr_name, value, confidence, source, vision_model, needs_confirmation)
     VALUES ($1, $2, $3, $4::attr_confidence, 'inferred', $5, $6)
     ON CONFLICT (item_id, attr_name) DO UPDATE
       SET value = EXCLUDED.value,
           confidence = EXCLUDED.confidence,
           source = EXCLUDED.source,
           vision_model = EXCLUDED.vision_model,
           needs_confirmation = EXCLUDED.needs_confirmation,
           updated_at = now()
       WHERE item_attributes.source <> 'user_edited'`,
    [itemId, attrName, value, confidence, LOCAL_VISION_MODEL, needsConfirmation],
  );
}
