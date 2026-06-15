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

  it('infers ONLY dominant_color (inferred, auto-settled) and mirrors it into items', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      // pre-save the bytes is the upload action's job; the handler reads the saved
      // file by image_name, so write it where storage resolves names from.
      const imageName = await saveFixture(c, 'navy.png');

      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c);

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

  it('seeds type/style/fit/material as needs_confirmation user-confirm chips', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      const imageName = await saveFixture(c, 'olive.png');

      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c);

      const { rows } = await c.query(
        `SELECT attr_name, source, needs_confirmation, value
           FROM item_attributes
          WHERE item_id = $1 AND attr_name = ANY($2)`,
        [itemId, ['category', 'style', 'fit', 'material']],
      );
      const byName = Object.fromEntries(rows.map((r) => [r.attr_name, r]));
      // category mirrors the existing item.category (a real value, not fabricated)
      expect(byName.category.value).toBe('tops');
      for (const name of ['category', 'style', 'fit', 'material']) {
        expect(byName[name], `missing ${name}`).toBeTruthy();
        expect(byName[name].needs_confirmation).toBe(true); // confirm chip
        expect(byName[name].source).toBe('inferred');
      }
    });
  });

  it('NEVER fabricates brand or size (stay NULL, inferred, no confirm guess)', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      const imageName = await saveFixture(c, 'navy.png');

      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c);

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

  it('writes a vision_jobs audit row (model=local-sharp-fallback, garment_processed)', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      const imageName = await saveFixture(c, 'olive.png');

      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c);

      const vj = await c.query(
        `SELECT model, garment_processed, status FROM vision_jobs WHERE item_id = $1`,
        [itemId],
      );
      expect(vj.rowCount).toBe(1);
      expect(vj.rows[0].model).toBe('local-sharp-fallback');
      expect(vj.rows[0].garment_processed).toBe(true);
      expect(vj.rows[0].status).toBe('done');
    });
  });

  it('is idempotent: a second run on an already-cataloged item does not double-process', async () => {
    await withRolledBackClient(async (c) => {
      const itemId = await insertDraftItem(c);
      const imageName = await saveFixture(c, 'navy.png');

      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c);
      await visionCatalogLocal(job({ item_id: itemId, image_name: imageName }), c);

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
