import { describe, it, expect, vi, beforeEach } from 'vitest';

// Unit test for the BULK upload fan-out. We mock every side-effecting dependency
// (DB pool, queue, storage, cache revalidation, and the inline catalog handler)
// so the test verifies ONLY uploadItems' orchestration: one result per provided
// `image` file, in order, fail-soft per item, and the empty-input case. No real
// DB, no real model, offline-safe.

// --- mocks (hoisted by vitest) ----------------------------------------------
const insertedCategories: string[] = [];
let nextItemSeq = 0;

vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));

vi.mock('@/lib/queries', () => ({ TAGS: { wardrobe: 'wardrobe' } }));

vi.mock('@/lib/storage', () => ({
  saveImageBytes: vi.fn(async (_buf: Buffer, ext: string) => `/api/images/abc.${ext}`),
}));

vi.mock('@wardrobe/db/queue.js', () => ({ enqueueJob: vi.fn(async () => {}) }));

// A fake pooled pool: INSERT ... RETURNING id hands back a deterministic uuid and
// records the category column it was given (placeholder check).
vi.mock('@/lib/db', () => ({
  getPool: () => ({
    query: vi.fn(async (sql: string, params: unknown[]) => {
      if (/INSERT INTO items/i.test(sql)) {
        insertedCategories.push(String(params[0]));
        nextItemSeq += 1;
        return { rows: [{ id: `00000000-0000-0000-0000-00000000000${nextItemSeq}` }] };
      }
      return { rows: [] };
    }),
  }),
}));

// The inline catalog handler: a no-op (the real CLIP/DB path is covered by the
// worker suite). Lets uploadItems complete without touching Postgres or the model.
vi.mock('../../worker/src/handlers/vision-catalog-local', () => ({
  visionCatalogLocal: vi.fn(async () => {}),
}));

import { uploadItems, uploadItem } from './upload';

function imageFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' });
}

beforeEach(() => {
  insertedCategories.length = 0;
  nextItemSeq = 0;
});

describe('uploadItems (bulk fan-out)', () => {
  it('returns one ok result per provided image, in order', async () => {
    const fd = new FormData();
    fd.append('image', imageFile('a.jpg'));
    fd.append('image', imageFile('b.jpg'));
    fd.append('image', imageFile('c.jpg'));

    const results = await uploadItems(fd);
    expect(results).toHaveLength(3);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.map((r) => r.itemId)).toEqual([
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002',
      '00000000-0000-0000-0000-000000000003',
    ]);
  });

  it('seeds the draft rows with the placeholder category (CLIP overwrites it)', async () => {
    const fd = new FormData();
    fd.append('image', imageFile('a.jpg'));
    fd.append('image', imageFile('b.jpg'));
    await uploadItems(fd);
    // category is never taken from the form any more; both rows use the placeholder
    expect(insertedCategories).toEqual(['tops', 'tops']);
  });

  it('returns a single error result when no images are provided', async () => {
    const results = await uploadItems(new FormData());
    expect(results).toHaveLength(1);
    expect(results[0]!.ok).toBe(false);
    expect(results[0]!.error).toMatch(/no images/i);
  });

  it('ignores empty/zero-byte image entries', async () => {
    const fd = new FormData();
    fd.append('image', imageFile('a.jpg'));
    fd.append('image', new File([], 'empty.jpg', { type: 'image/jpeg' }));
    const results = await uploadItems(fd);
    expect(results).toHaveLength(1); // only the non-empty file
    expect(results[0]!.ok).toBe(true);
  });

  it('single uploadItem still works and ignores any category form field', async () => {
    const fd = new FormData();
    fd.append('image', imageFile('a.jpg'));
    fd.append('category', 'outerwear'); // ignored now
    const res = await uploadItem(fd);
    expect(res.ok).toBe(true);
    expect(res.itemId).toBe('00000000-0000-0000-0000-000000000001');
    expect(insertedCategories).toEqual(['tops']); // placeholder, not 'outerwear'
  });
});
