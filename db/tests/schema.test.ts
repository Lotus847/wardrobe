import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startSchemaContainer, type ContainerHandle } from './helpers/container.js';

let h: ContainerHandle;

beforeAll(async () => {
  h = await startSchemaContainer();
}, 120_000);

afterAll(async () => {
  await h.stop();
});

describe('canonical schema structure', () => {
  it('creates the key domain tables', async () => {
    const expected = [
      'brands', 'retailer_adapters', 'items', 'item_attributes',
      'recommendations', 'recommendation_sizes', 'swipes', 'cart',
      'purchase_clicks', 'outfits', 'outfit_items', 'wear_log',
      'wear_log_items', 'preferences', 'learned_signals', 'budget_ledger',
      'vision_jobs', 'jobs',
    ];
    const { rows } = await h.pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [expected],
    );
    const found = rows.map((r) => r.table_name).sort();
    expect(found).toEqual([...expected].sort());
  });

  it('creates the canonical ENUM types with verbatim labels', async () => {
    const { rows } = await h.pool.query<{ typname: string; labels: string[] }>(
      `SELECT t.typname,
              json_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
         FROM pg_type t
         JOIN pg_enum e ON e.enumtypid = t.oid
        WHERE t.typname IN ('item_status','job_type','job_status','climate_zone')
        GROUP BY t.typname`,
    );
    const byName = Object.fromEntries(rows.map((r) => [r.typname, r.labels]));
    expect(byName.item_status).toEqual([
      'owned', 'recommended', 'cart', 'purchased', 'active', 'passed', 'archived',
    ]);
    expect(byName.job_type).toEqual(['vision_catalog', 'stock_verify', 'discovery_run']);
    expect(byName.job_status).toEqual(['queued', 'running', 'done', 'failed', 'canceled']);
    expect(byName.climate_zone).toEqual(['chicago_cold', 'miami_warm', 'all_climate']);
  });

  it('has pgcrypto so gen_random_uuid() works', async () => {
    const { rows } = await h.pool.query<{ uuid: string }>(`SELECT gen_random_uuid() AS uuid`);
    expect(rows[0]!.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('has the discovery-eligible partial index and idx_jobs_dedupe', async () => {
    const { rows } = await h.pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public'
          AND indexname IN ('idx_brands_discovery_eligible','idx_jobs_dedupe','idx_jobs_due')`,
    );
    const names = rows.map((r) => r.indexname).sort();
    expect(names).toEqual(['idx_brands_discovery_eligible', 'idx_jobs_dedupe', 'idx_jobs_due']);
  });
});

describe('chk_rec_linkage invariant', () => {
  it('REJECTS an owned-lineage row in active status (is_recommendation=FALSE, status=active)', async () => {
    await expect(
      h.inRolledBackTx(async (client) => {
        await client.query(
          `INSERT INTO items (status, category, is_recommendation)
           VALUES ('active', 'tops', FALSE)`,
        );
      }),
    ).rejects.toThrow(/chk_rec_linkage/);
  });

  it('ACCEPTS an owned-lineage row in owned status', async () => {
    const id = await h.inRolledBackTx(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO items (status, category, is_recommendation)
         VALUES ('owned', 'tops', FALSE) RETURNING id`,
      );
      return rows[0]!.id;
    });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('ACCEPTS a recommendation-lineage row in active status', async () => {
    const id = await h.inRolledBackTx(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO items (status, category, is_recommendation)
         VALUES ('active', 'shoes', TRUE) RETURNING id`,
      );
      return rows[0]!.id;
    });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('REJECTS a recommendation-lineage row in owned status', async () => {
    await expect(
      h.inRolledBackTx(async (client) => {
        await client.query(
          `INSERT INTO items (status, category, is_recommendation)
           VALUES ('owned', 'tops', TRUE)`,
        );
      }),
    ).rejects.toThrow(/chk_rec_linkage/);
  });
});
