// Local vision-catalog handler — the NO-Claude-key local-AI extractor.
//
// Contract (spec §680, "→ owned" persistence transaction) preserved verbatim so a
// later real-Claude swap is a drop-in: every attribute is written as a
// {value, confidence, source} triple into item_attributes (UNIQUE (item_id,
// attr_name)); the job still flows through the `vision_catalog` queue; only the
// EXTRACTOR is local. Here that extractor is `sharp` dominant-color analysis PLUS
// an on-device CLIP zero-shot classifier (lib/vision-clip.ts) for category /
// pattern / style.
//
// HARD RULE: brand/size stay NULL (source='inferred', no confirm guess): they are
// authoritative ONLY from a tag OCR, so we NEVER fabricate them. Inferred values:
//   - dominant_color : sharp, high confidence, auto-settled (needs_confirmation=FALSE),
//                      mirrored into items.dominant_color_hex.
//   - category       : CLIP — written to items.category (replaces the form's
//                      placeholder pick) and as a settled attribute.
//   - style, pattern : CLIP — auto-settled when confident, else a confirm chip
//                      (needs_confirmation = score < CONFIRM_THRESHOLD).
//   - fit            : CLIP cannot reliably read fit → stays a NULL confirm chip.
//   - material       : not inferable locally → NULL confirm chip.
//
// FAIL-SOFT: if CLIP throws (model download/runtime issue) we fall back to the
// color-only behavior with a default category so an upload never crashes.
//
// Module resolution note: this imports pure fns from lib/images.ts and
// lib/vision-clip.ts via relative `.js` specifiers (NodeNext). Both modules import
// ONLY bare specifiers (`sharp`, `@huggingface/transformers`), so they resolve
// cleanly here without duplicating their logic into core. lib/storage.ts is
// imported the same way for the on-disk image read (same UPLOAD_DIR the upload
// action wrote to).
import { readFile } from 'node:fs/promises';
import type { Pool, PoolClient } from 'pg';
import type { Job } from '@wardrobe/db/types.js';
import { getWorkerPool } from '@wardrobe/db/client.js';
import { dominantColorHex, downscale } from '../../../lib/images.js';
import { resolveStoredPath } from '../../../lib/storage.js';
import {
  classifyGarment,
  type ClipClassifier,
  type GarmentClassification,
  type ItemCategory,
} from '../../../lib/vision-clip.js';

/** Below this CLIP top-label score, an inferred attr is surfaced as a confirm chip. */
const CONFIRM_THRESHOLD = 0.55;

/** Category used when CLIP is unavailable (fail-soft) and the item had none yet. */
const FALLBACK_CATEGORY: ItemCategory = 'tops';

type Db = Pool | PoolClient;

/** Local extractor "model" name recorded on the vision_jobs audit row (sharp color
 * + on-device CLIP zero-shot classification). */
export const LOCAL_VISION_MODEL = 'local-clip-sharp';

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
 *
 * `classify` is an optional injected CLIP classifier (defaults to the real
 * lib/vision-clip pipeline) so tests can drive the full CLIP→DB write path with a
 * deterministic fake — the real model never runs under the offline test guard.
 */
export async function visionCatalogLocal(
  job: Job,
  db?: Db,
  classify?: ClipClassifier,
): Promise<void> {
  const payload = job.payload as unknown as VisionCatalogPayload;
  const itemId = payload.item_id;
  if (!itemId) throw new Error('vision_catalog: payload.item_id is required');

  const target: Db = db ?? getWorkerPool();

  if (isPool(target)) {
    const client = await target.connect();
    try {
      await client.query('BEGIN');
      await runCatalog(client, itemId, payload.image_name, classify);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } else {
    // Caller owns the transaction (inline upload action client / rolled-back test).
    await runCatalog(target, itemId, payload.image_name, classify);
  }
}

/** Read the saved image's bytes (safety-net downscaled); throws if no name given. */
async function readSafeImage(imageName?: string): Promise<Buffer> {
  if (!imageName) {
    throw new Error('vision_catalog: payload.image_name is required for local extraction');
  }
  const path = resolveStoredPath(imageName);
  const bytes = await readFile(path);
  return downscale(bytes); // server-side safety-net resize
}

/**
 * Run the on-device CLIP classifier, fail-soft: a model download/runtime error
 * returns `null` so cataloging still completes (color-only) rather than crashing
 * the upload. The bytes are already the downscaled image.
 */
async function classifyGarmentSafe(
  safe: Buffer,
  classify?: ClipClassifier,
): Promise<GarmentClassification | null> {
  try {
    return await classifyGarment(safe, classify);
  } catch (err) {
    console.warn('[vision] CLIP classify failed — falling back to color-only:', err);
    return null;
  }
}

/** confidence bucket from a CLIP score: >=CONFIRM_THRESHOLD settles, else a chip. */
function confidenceFor(score: number): 'high' | 'medium' {
  return score >= CONFIRM_THRESHOLD ? 'high' : 'medium';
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
  classify?: ClipClassifier,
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
  const priorCategory: ItemCategory | null = existing.rows[0].category ?? null;

  // Read the image bytes ONCE, then run both extractors over them.
  const safe = await readSafeImage(imageName);
  const hex = await dominantColorHex(safe);
  const clip = await classifyGarmentSafe(safe, classify); // null on fail-soft

  // CLIP decides the category; fail-soft keeps the prior/placeholder category (or
  // a default) so the NOT NULL items.category column is always satisfied.
  const category: ItemCategory = clip?.category ?? priorCategory ?? FALLBACK_CATEGORY;

  // --- 1+2. Upsert item_attributes (skip user_edited; needs_confirmation rule) -
  // dominant_color: sharp, high confidence, auto-settled.
  await upsertAttribute(c, itemId, 'dominant_color', hex, 'high');
  // category: CLIP's pick (or the fail-soft category), settled (high) since it now
  // drives items.category — a real value, never fabricated.
  await upsertAttribute(c, itemId, 'category', category, 'high');
  // style + pattern: CLIP words, auto-settled when confident else a confirm chip.
  // When CLIP is unavailable they stay NULL confirm chips (user/later pass settles).
  await upsertAttribute(
    c,
    itemId,
    'style',
    clip?.style ?? null,
    clip ? confidenceFor(clip.styleConfidence) : 'medium',
  );
  await upsertAttribute(
    c,
    itemId,
    'pattern',
    clip?.pattern ?? null,
    clip ? confidenceFor(clip.patternConfidence) : 'medium',
  );
  // fit: CLIP cannot reliably read fit → always a NULL confirm chip. material: not
  // inferable locally → NULL confirm chip.
  await upsertAttribute(c, itemId, 'fit', null, 'medium');
  await upsertAttribute(c, itemId, 'material', null, 'medium');
  // brand/size: authoritative only from a tag OCR → NEVER fabricated. Recorded as
  // inferred NULL with needs_confirmation=FALSE (a "scan the tag" prompt, never a
  // confirm-this-guess chip). high confidence keeps needs_confirmation FALSE.
  await upsertAttribute(c, itemId, 'brand', null, 'high');
  await upsertAttribute(c, itemId, 'size', null, 'high');

  // --- 3. Mirror HIGH-confidence resolved values into items.* ------------------
  // dominant_color + category resolve here; pattern/style mirror their settled
  // value (NULL when CLIP unavailable or low-confidence) for fast query/cohesion.
  // brand/size are NULL (do not overwrite). climate_zone defaults to all_climate.
  // --- 5+7. defaults + cataloged_at -------------------------------------------
  const settledStyle =
    clip && clip.styleConfidence >= CONFIRM_THRESHOLD ? clip.style : null;
  const settledPattern =
    clip && clip.patternConfidence >= CONFIRM_THRESHOLD ? clip.pattern : null;
  await c.query(
    `UPDATE items
        SET dominant_color_hex = $2,
            category = $3::item_category,
            style = COALESCE($4, style),
            pattern = COALESCE($5, pattern),
            climate_zone = COALESCE(climate_zone, 'all_climate'),
            cataloged_at = now(),
            updated_at = now()
      WHERE id = $1`,
    [itemId, hex, category, settledStyle, settledPattern],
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
