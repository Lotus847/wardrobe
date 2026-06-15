import { describe, it, expect } from 'vitest';
import { withRolledBackClient } from './helpers/container.js';
import { seed } from '../scripts/seed.js';

// Task S1 — seed demo wardrobe. Every assertion runs inside a single
// rolled-back transaction so nothing persists between tests, and the real
// CHECK / FK / partial-unique constraints fire against the migrated schema.
describe('seed demo wardrobe', () => {
  it('populates owned items, preferences, allowlisted brands and a tier1 adapter', async () => {
    await withRolledBackClient(async (client) => {
      await seed(client);

      // >=12 owned items (chk_rec_linkage: owned => is_recommendation=FALSE)
      const owned = await client.query<{ count: string }>(
        `SELECT count(*) FROM items WHERE status = 'owned'`,
      );
      expect(Number(owned.rows[0]!.count)).toBeGreaterThanOrEqual(12);

      // exactly one preferences row
      const prefs = await client.query<{ count: string }>(
        `SELECT count(*) FROM preferences`,
      );
      expect(Number(prefs.rows[0]!.count)).toBe(1);

      // >=5 allowlisted brands
      const allowlisted = await client.query<{ count: string }>(
        `SELECT count(*) FROM brands WHERE is_allowlisted = TRUE`,
      );
      expect(Number(allowlisted.rows[0]!.count)).toBeGreaterThanOrEqual(5);

      // >=1 tier1 retailer adapter
      const tier1 = await client.query<{ count: string }>(
        `SELECT count(*) FROM retailer_adapters WHERE tier = 'tier1_shopify_json'`,
      );
      expect(Number(tier1.rows[0]!.count)).toBeGreaterThanOrEqual(1);

      // every owned item has a non-null primary_image_url
      const missingImage = await client.query<{ count: string }>(
        `SELECT count(*) FROM items WHERE status = 'owned' AND primary_image_url IS NULL`,
      );
      expect(Number(missingImage.rows[0]!.count)).toBe(0);

      // every owned item has a dominant_color item_attributes row, source='inferred'
      const ownedCount = Number(owned.rows[0]!.count);
      const domColor = await client.query<{ count: string }>(
        `SELECT count(*) FROM item_attributes ia
           JOIN items i ON i.id = ia.item_id
          WHERE i.status = 'owned'
            AND ia.attr_name = 'dominant_color'
            AND ia.source = 'inferred'`,
      );
      expect(Number(domColor.rows[0]!.count)).toBe(ownedCount);
    });
  });

  it('spans all six categories with neutral-anchored colors and placeholder images', async () => {
    await withRolledBackClient(async (client) => {
      await seed(client);

      const cats = await client.query<{ category: string }>(
        `SELECT DISTINCT category::text AS category FROM items WHERE status = 'owned'`,
      );
      const found = cats.rows.map((r) => r.category).sort();
      expect(found).toEqual(
        ['accessories', 'bottoms', 'hats', 'outerwear', 'shoes', 'tops'].sort(),
      );

      // dominant_color_hex set + primary_image_url is a /placeholder swatch URL
      const shaped = await client.query<{ count: string }>(
        `SELECT count(*) FROM items
          WHERE status = 'owned'
            AND dominant_color_hex IS NOT NULL
            AND primary_image_url LIKE '/placeholder/%?c=%&l=%'`,
      );
      const owned = await client.query<{ count: string }>(
        `SELECT count(*) FROM items WHERE status = 'owned'`,
      );
      expect(Number(shaped.rows[0]!.count)).toBe(Number(owned.rows[0]!.count));
    });
  });

  it('leaves NULL brand/size chip-state attribute rows for some items', async () => {
    await withRolledBackClient(async (client) => {
      await seed(client);

      // chip-state rows: brand/size with NULL value, source='inferred'
      const chipRows = await client.query<{ count: string }>(
        `SELECT count(*) FROM item_attributes
          WHERE attr_name IN ('brand', 'size')
            AND value IS NULL
            AND source = 'inferred'`,
      );
      expect(Number(chipRows.rows[0]!.count)).toBeGreaterThan(0);
    });
  });

  it('is idempotent — re-running does not duplicate owned items or brands', async () => {
    await withRolledBackClient(async (client) => {
      await seed(client);
      const afterFirst = await client.query<{ items: string; brands: string; prefs: string }>(
        `SELECT
           (SELECT count(*) FROM items WHERE status = 'owned') AS items,
           (SELECT count(*) FROM brands) AS brands,
           (SELECT count(*) FROM preferences) AS prefs`,
      );

      await seed(client); // second run must be a no-op

      const afterSecond = await client.query<{ items: string; brands: string; prefs: string }>(
        `SELECT
           (SELECT count(*) FROM items WHERE status = 'owned') AS items,
           (SELECT count(*) FROM brands) AS brands,
           (SELECT count(*) FROM preferences) AS prefs`,
      );

      expect(afterSecond.rows[0]!.items).toBe(afterFirst.rows[0]!.items);
      expect(afterSecond.rows[0]!.brands).toBe(afterFirst.rows[0]!.brands);
      expect(afterSecond.rows[0]!.prefs).toBe(afterFirst.rows[0]!.prefs);
    });
  });
});
