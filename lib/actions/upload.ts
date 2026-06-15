'use server';

// Upload Server Action — the local vision-catalog entry point.
//
// Flow: client downsamples the photo to <=1568px (canvas) and POSTs the bytes as
// FormData. Here we:
//   1. save the bytes locally (lib/storage.saveImageBytes) -> /api/images/<name>,
//   2. INSERT a draft `items` row (status='owned', is_recommendation=FALSE,
//      primary_image_url=<url>),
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
import { revalidateTag } from 'next/cache';
import type { Job } from '@wardrobe/db/types.js';
import { enqueueJob } from '@wardrobe/db/queue.js';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';
import { saveImageBytes } from '@/lib/storage';
import { visionCatalogLocal } from '../../worker/src/handlers/vision-catalog-local';

const VALID_CATEGORIES = new Set([
  'tops',
  'bottoms',
  'outerwear',
  'shoes',
  'hats',
  'accessories',
]);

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

export async function uploadItem(formData: FormData): Promise<UploadResult> {
  const file = formData.get('image');
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: 'No image provided.' };
  }

  // Category is one of the six taxonomy values; the local fallback cannot classify
  // it, so the user picks one on the upload form (it becomes a confirm chip the
  // catalog handler seeds). Default to 'tops' if omitted.
  const rawCategory = String(formData.get('category') ?? 'tops');
  const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'tops';

  const bytes = Buffer.from(await file.arrayBuffer());
  const url = await saveImageBytes(bytes, extFor(file));
  const imageName = url.split('/').pop()!;

  const pool = getPool();

  // INSERT the draft item.
  const { rows } = await pool.query(
    `INSERT INTO items (status, category, is_recommendation, primary_image_url)
     VALUES ('owned', $1::item_category, FALSE, $2)
     RETURNING id`,
    [category, url],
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
  // real worker draining the queued row is a no-op.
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

  revalidateTag(TAGS.wardrobe);
  return { ok: true, itemId };
}
