'use server';

// Upload Server Action — the local AI vision-catalog entry point.
//
// Flow: client downsamples each photo to <=1568px (canvas) and POSTs the bytes as
// FormData. For each image we:
//   1. save the bytes locally (lib/storage.saveImageBytes) -> /api/images/<name>,
//   2. INSERT a draft `items` row (status='owned', is_recommendation=FALSE,
//      primary_image_url=<url>) with a PLACEHOLDER category — the local CLIP
//      classifier in the catalog handler decides + overwrites the real category,
//   3. enqueueJob('vision_catalog', {item_id, image_name}) — for PARITY with the
//      cloud path (a real worker loop would drain this), and
//   4. invoke the local handler INLINE (await visionCatalogLocal(job, pool)) so
//      cataloging completes immediately: `pnpm dev` runs no worker loop, so without
//      this the item would sit uncataloged until a tick. The queue row still exists
//      (a future real worker draining it is an idempotent no-op — the handler is
//      status-guarded on items.cataloged_at).
//
// The inline call shares the app's POOLED pool; the handler wraps its own
// transaction (it detects a Pool vs a checked-out client).
//
// Category is NO LONGER a user input: CLIP classifies it. The draft row is seeded
// with a placeholder ('tops') purely to satisfy the NOT NULL items.category column
// before the handler overwrites it. brand/size are NEVER fabricated (handler rule).
import { revalidateTag } from 'next/cache';
import type { Job } from '@wardrobe/db/types.js';
import { enqueueJob } from '@wardrobe/db/queue.js';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';
import { saveImageBytes } from '@/lib/storage';

// NOTE: the vision handler (→ lib/vision-clip → @huggingface/transformers, a
// Node-only native package) is imported DYNAMICALLY inside catalogOne — never at
// module top level. This page-imported 'use server' file is walked by Next's
// client-imported action-entry loader; a STATIC import of the handler pulls the
// native onnxruntime addon into a client-targeted compile and `next dev` fails with
// "Module not found: Can't resolve '@huggingface/transformers'". A dynamic import
// keeps it off every client graph and only resolves at runtime on the server (where
// serverExternalPackages externalizes it). `next build` tolerated the static import;
// `next dev` does not.

/** Placeholder category for the draft row; CLIP overwrites it during cataloging. */
const PLACEHOLDER_CATEGORY = 'tops';

/** Map a few common image content-types / filenames to a storage extension. */
function extFor(file: File): string {
  const type = file.type.toLowerCase();
  if (type.includes('png')) return 'png';
  if (type.includes('webp')) return 'webp';
  if (type.includes('jpeg') || type.includes('jpg')) return 'jpg';
  const dot = file.name.lastIndexOf('.');
  if (dot >= 0) return file.name.slice(dot + 1).toLowerCase();
  return 'jpg';
}

export interface UploadResult {
  ok: boolean;
  itemId?: string;
  error?: string;
}

/**
 * Catalog a SINGLE already-validated image File: save bytes → insert draft item →
 * enqueue (parity) → inline-catalog (sharp color + on-device CLIP). Shared by both
 * the single and bulk entry points. Does NOT revalidate (callers batch that).
 */
async function catalogOne(file: File): Promise<UploadResult> {
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: 'No image provided.' };
  }
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const url = await saveImageBytes(bytes, extFor(file));
    const imageName = url.split('/').pop()!;

    const pool = getPool();

    // INSERT the draft item with a placeholder category (CLIP overwrites it).
    const { rows } = await pool.query(
      `INSERT INTO items (status, category, is_recommendation, primary_image_url)
       VALUES ('owned', $1::item_category, FALSE, $2)
       RETURNING id`,
      [PLACEHOLDER_CATEGORY, url],
    );
    const itemId = rows[0].id as string;

    // Enqueue for parity with the cloud path (dedupe per item so a double-submit
    // does not stack jobs).
    await enqueueJob(
      pool,
      'vision_catalog',
      { item_id: itemId, image_name: imageName },
      { dedupeKey: `vision:${itemId}` },
    );

    // Invoke the handler INLINE (dev has no worker loop). Status-guarded, so a later
    // real worker draining the queued row is a no-op. Dynamic import (see top-of-file
    // note) keeps the Node-only CLIP/onnx graph out of the client action bundle.
    const { visionCatalogLocal } = await import(
      '../../worker/src/handlers/vision-catalog-local'
    );
    const job = {
      id: itemId,
      type: 'vision_catalog',
      status: 'running',
      priority: 0,
      payload: { item_id: itemId, image_name: imageName },
      dedupe_key: `vision:${itemId}`,
      run_after: new Date(),
      attempts: 0,
      max_attempts: 5,
      locked_by: 'inline',
      last_error: null,
      created_at: new Date(),
      started_at: new Date(),
      finished_at: null,
    } satisfies Job;
    await visionCatalogLocal(job, pool);

    return { ok: true, itemId };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Upload failed' };
  }
}

/**
 * Single-photo upload (kept for backward compatibility / any caller). Category is
 * no longer required — CLIP classifies it; any 'category' form field is ignored.
 */
export async function uploadItem(formData: FormData): Promise<UploadResult> {
  const file = formData.get('image');
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: 'No image provided.' };
  }
  const res = await catalogOne(file);
  if (res.ok) revalidateTag(TAGS.wardrobe);
  return res;
}

/**
 * Bulk multi-photo upload. Accepts every 'image' file on the FormData and catalogs
 * each independently (one save + draft + inline-catalog per file). Returns a
 * per-file result array in submission order; a single failure does not abort the
 * rest (fail-soft per item). Revalidates once at the end if anything succeeded.
 */
export async function uploadItems(formData: FormData): Promise<UploadResult[]> {
  const files = formData
    .getAll('image')
    .filter((f): f is File => f instanceof File && f.size > 0);

  if (files.length === 0) {
    return [{ ok: false, error: 'No images provided.' }];
  }

  const results: UploadResult[] = [];
  for (const file of files) {
    // Sequential: each upload runs the CLIP pipeline; serialising avoids piling
    // multiple ~150ms inferences (and the one-time model load) onto each other.
    results.push(await catalogOne(file));
  }

  if (results.some((r) => r.ok)) revalidateTag(TAGS.wardrobe);
  return results;
}
