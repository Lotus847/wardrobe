// MUST be first: sets LOCAL_DATA_DIR to a temp dir before any module that loads
// lib/storage.ts (its UPLOAD_DIR is computed once at module load).
import './_data-dir.js';
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Job } from '@wardrobe/db/types.js';
import { withRolledBackClient } from '@wardrobe/db/tests/helpers/container.js';
import { visionCatalogLocal } from '../src/handlers/vision-catalog-local.js';
import { getHandler, HANDLERS } from '../src/handlers/index.js';
import type { ClipClassifier } from '../../lib/vision-clip.js';

// A deterministic fake CLIP classifier injected into the handler so the full
// CLIP -> DB write path is exercised WITHOUT the real model (the offline guard
// blocks the download). Picks the FIRST candidate label of each axis as winner
// with the given score, so category='tops', pattern='solid', style='athletic'.
function fakeClip(score: number): ClipClassifier {
  return async (_image: Blob, labels: string[]) =>
    labels.map((label, i) => ({ label, score: i === 0 ? score : 0.01 }));
}

// A classifier that throws — drives the handler's fail-soft branch deterministically
// (and FAST), without waiting on the real model's offline download to time out.
const fakeClipThrows: ClipClassifier = async () => {
  throw new Error('clip unavailable (test fail-soft)');
};

const fixture = (name: string): Buffer =>
  readFileSync(
    fileURLToPath(new URL(`../../test/fixtures/swatches/${name}`, import.meta.url)),
  );

const job = (payload: Record<string, unknown>): Job => ({
  id: '00000000-0000-0000-0000-0000000000aa',
  type: 'vision_catalog',
  status: 'running',
  priority: 0,
  payload,
  dedupe_key: null,
  run_after: new Date(),
  attempts: 0,
  max_attempts: 5,
  locked_by: 'w',
  last_error: null,
  created_at: new Date(),
  started_at: new Date(),
  finished_at: null,
});

/** Insert a fresh draft `owned` item with NO catalog yet; return its id. */
async function insertDraftItem(c: import('pg').PoolClient): Promise<string> {
  const { rows } = await c.query(
    `INSERT INTO items (status, category, is_recommendation)
     VALUES ('owned', 'tops', FALSE)
     RETURNING id`,
  );
  return rows[0].id as string;
}

describe('visionCatalogLocal handler (real Postgres)', () => {
  it('is wired into the HANDLERS registry (replaces the vision_catalog noop)', () => {
    expect(getHandler('vision_catalog')).toBe(visionCatalogLocal);
    expect(HANDLERS.vision_catalog).toBe(visionCatalogLocal);
  });

  it('infers dominant_color (inferred, high, auto-settled) and mirrors it into items', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      // pre-save the bytes is the upload action's job; the handler reads the saved
      // file by image_name, so write it where storage resolves names from.
      const imageName = await saveFixture(c, 'navy.png');

      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c, fakeClip(0.9));

      const attr = await c.query(
        `SELECT value, confidence, source, needs_confirmation
           FROM item_attributes WHERE item_id = $1 AND attr_name = 'dominant_color'`,
        [itemId],
      );
      expect(attr.rowCount).toBe(1);
      expect(attr.rows[0].source).toBe('inferred');
      expect(attr.rows[0].needs_confirmation).toBe(false); // auto-settled
      expect(attr.rows[0].confidence).toBe('high');
      expect(attr.rows[0].value).toMatch(/^#[0-9a-f]{6}$/);

      const item = await c.query(
        'SELECT dominant_color_hex, cataloged_at FROM items WHERE id = $1',
        [itemId],
      );
      // high-confidence dominant_color mirrors into items.dominant_color_hex
      expect(item.rows[0].dominant_color_hex).toBe(attr.rows[0].value);
      expect(item.rows[0].cataloged_at).not.toBeNull();
    });
  });

  it('fail-soft (CLIP throws): style/pattern/fit/material stay NULL confirm chips', async () => {
    // The classifier throws -> color-only fail-soft path: category falls back to the
    // draft category (settled), and style/pattern/fit/material are NULL confirm
    // chips for the user to settle. (A throwing fake exercises the SAME branch the
    // real offline model takes, deterministically and without the download wait.)
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      const imageName = await saveFixture(c, 'olive.png');

      await visionCatalogLocal(
        job({ item_id: itemId, image_name: imageName }),
        c,
        fakeClipThrows,
      );

      const { rows } = await c.query(
        `SELECT attr_name, source, needs_confirmation, value
           FROM item_attributes
          WHERE item_id = $1 AND attr_name = ANY($2)`,
        [itemId, ['category', 'style', 'pattern', 'fit', 'material']],
      );
      const byName = Object.fromEntries(rows.map((r) => [r.attr_name, r]));
      // category is a real value (draft 'tops' fail-soft), settled, never fabricated
      expect(byName.category.value).toBe('tops');
      expect(byName.category.needs_confirmation).toBe(false);
      // the unsettleable axes are NULL confirm chips
      for (const name of ['style', 'pattern', 'fit', 'material']) {
        expect(byName[name], `missing ${name}`).toBeTruthy();
        expect(byName[name].value).toBeNull();
        expect(byName[name].needs_confirmation).toBe(true); // confirm chip
        expect(byName[name].source).toBe('inferred');
      }
    });
  });

  it('with CLIP (injected fake): writes category/style/pattern from the classifier', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c); // draft category 'tops'
      const imageName = await saveFixture(c, 'olive.png');

      // High confidence (>=0.55) -> all axes auto-settle. Fake winners (first
      // label of each axis): category='tops', pattern='solid', style='athletic'.
      await visionCatalogLocal(
        job({ item_id: itemId, image_name: imageName }),
        c,
        fakeClip(0.9),
      );

      const { rows } = await c.query(
        `SELECT attr_name, value, needs_confirmation, confidence, source
           FROM item_attributes
          WHERE item_id = $1 AND attr_name = ANY($2)`,
        [itemId, ['category', 'style', 'pattern']],
      );
      const byName = Object.fromEntries(rows.map((r) => [r.attr_name, r]));
      expect(byName.category.value).toBe('tops');
      expect(byName.style.value).toBe('athletic');
      expect(byName.pattern.value).toBe('solid');
      for (const name of ['category', 'style', 'pattern']) {
        expect(byName[name].source).toBe('inferred');
        expect(byName[name].confidence).toBe('high');
        expect(byName[name].needs_confirmation).toBe(false); // auto-settled
      }

      // settled style/pattern mirror into items.*; category drives items.category
      const item = await c.query(
        'SELECT category, style, pattern FROM items WHERE id = $1',
        [itemId],
      );
      expect(item.rows[0].category).toBe('tops');
      expect(item.rows[0].style).toBe('athletic');
      expect(item.rows[0].pattern).toBe('solid');
    });
  });

  it('low-confidence CLIP style/pattern stay confirm chips and do NOT mirror', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      const imageName = await saveFixture(c, 'olive.png');

      // Below CONFIRM_THRESHOLD (0.55) -> style/pattern are confirm chips and the
      // items.* mirror stays NULL even though the attribute value is recorded.
      await visionCatalogLocal(
        job({ item_id: itemId, image_name: imageName }),
        c,
        fakeClip(0.3),
      );

      const { rows } = await c.query(
        `SELECT attr_name, value, needs_confirmation, confidence
           FROM item_attributes WHERE item_id = $1 AND attr_name = ANY($2)`,
        [itemId, ['style', 'pattern']],
      );
      const byName = Object.fromEntries(rows.map((r) => [r.attr_name, r]));
      for (const name of ['style', 'pattern']) {
        expect(byName[name].needs_confirmation).toBe(true);
        expect(byName[name].confidence).toBe('medium');
      }
      const item = await c.query(
        'SELECT style, pattern FROM items WHERE id = $1',
        [itemId],
      );
      expect(item.rows[0].style).toBeNull();
      expect(item.rows[0].pattern).toBeNull();
    });
  });

  it('NEVER fabricates brand or size (stay NULL, inferred, no confirm guess)', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      const imageName = await saveFixture(c, 'navy.png');

      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c, fakeClip(0.9));

      const { rows } = await c.query(
        `SELECT attr_name, value, source, needs_confirmation
           FROM item_attributes
          WHERE item_id = $1 AND attr_name = ANY($2)`,
        [itemId, ['brand', 'size']],
      );
      for (const r of rows) {
        expect(r.value, `${r.attr_name} must not be fabricated`).toBeNull();
        expect(r.source).toBe('inferred');
        expect(r.needs_confirmation).toBe(false); // never a guess-chip
      }
      // items.brand_id and items.size remain NULL
      const item = await c.query('SELECT brand_id, size FROM items WHERE id = $1', [itemId]);
      expect(item.rows[0].brand_id).toBeNull();
      expect(item.rows[0].size).toBeNull();
    });
  });

  it('writes a vision_jobs audit row (model=local-clip-sharp, garment_processed)', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      const imageName = await saveFixture(c, 'olive.png');

      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c, fakeClip(0.9));

      const vj = await c.query(
        `SELECT model, garment_processed, status FROM vision_jobs WHERE item_id = $1`,
        [itemId],
      );
      expect(vj.rowCount).toBe(1);
      expect(vj.rows[0].model).toBe('local-clip-sharp');
      expect(vj.rows[0].garment_processed).toBe(true);
      expect(vj.rows[0].status).toBe('done');
    });
  });

  it('is idempotent: a second run on an already-cataloged item does not double-process', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      const imageName = await saveFixture(c, 'navy.png');

      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c, fakeClip(0.9));
      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c, fakeClip(0.9));

      const attrCount = await c.query(
        `SELECT count(*)::int AS n FROM item_attributes WHERE item_id = $1 AND attr_name = 'dominant_color'`,
        [itemId],
      );
      expect(attrCount.rows[0].n).toBe(1); // unique (item_id, attr_name), upsert not duplicate
      const vjCount = await c.query(
        'SELECT count(*)::int AS n FROM vision_jobs WHERE item_id = $1',
        [itemId],
      );
      expect(vjCount.rows[0].n).toBe(1); // status-guard: no second audit row
    });
  });
});

// --- helper: persist a fixture's bytes under the storage upload dir ----------
// The handler resolves the saved image by name via lib/storage; saving here
// mirrors what the upload Server Action does before enqueueing the job.
async function saveFixture(
  _c: import('pg').PoolClient,
  name: string,
): Promise<string> {
  const { saveImageBytes } = await import('../../lib/storage.js');
  const url = await saveImageBytes(fixture(name), 'png');
  // saveImageBytes returns /api/images/<name>; the handler is given just the name.
  return url.split('/').pop()!;
}
