// D3 — discovery_run over the seeded allowlist (real Postgres, INJECTED fixture fetch).
//
// The handler fetches each allowlisted tier-1 brand's Shopify collection feed (here
// the recorded Taylor Stitch fixture, injected — tests stay offline), turns the feed
// products into candidates, runs the price/climate/shoe gates + cohesion, writes
// recommendations + recommendation_sizes + comparativeNote, and SURFACES the
// survivors (items.status='recommended'). Tier-4 brands become unknown manual rows.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Job } from '@wardrobe/db/types.js';
import { withRolledBackClient } from '@wardrobe/db/tests/helpers/container.js';
import { seed } from '@wardrobe/db/scripts/seed.js';
import { discoveryRunLocal } from '../src/handlers/discovery-run-local.js';
import { stockVerifyLocal } from '../src/handlers/stock-verify-local.js';
import { getHandler, HANDLERS } from '../src/handlers/index.js';

const PRODUCTS_JSON = readFileSync(
  fileURLToPath(new URL('../src/scraper/fixtures/taylorstitch-products.json', import.meta.url)),
  'utf8',
);

/** A fetch double that returns the fixture feed for ANY tier-1 store URL. */
function fixtureFetch(): typeof fetch {
  return (async () => new Response(PRODUCTS_JSON, { status: 200 })) as unknown as typeof fetch;
}

const job = (type: Job['type']): Job => ({
  id: '00000000-0000-0000-0000-0000000000d3',
  type,
  status: 'running',
  priority: 0,
  payload: {},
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

describe('discoveryRunLocal handler (real Postgres, injected fixture fetch)', () => {
  it('is wired into the HANDLERS registry (replaces the discovery_run noop)', () => {
    expect(getHandler('discovery_run')).toBe(discoveryRunLocal);
    expect(HANDLERS.discovery_run).toBe(discoveryRunLocal);
    expect(getHandler('stock_verify')).toBe(stockVerifyLocal);
  });

  it('tier-1 brands produce recommendations with real price_cents + recommendation_sizes, flipped to items.status=recommended', async () => {
    await withRolledBackClient(async (c) => {
      await seed(c);
      await discoveryRunLocal(job('discovery_run'), c, { fetchImpl: fixtureFetch(), honorRobots: false });

      // recommendations were written with real prices from the fixture feed.
      // NOTE: surfaced_at lives on `recommendations` (not `items`) per the
      // canonical migration; the handler stamps it there.
      const recs = await c.query(
        `SELECT r.id, r.title, r.price_cents, r.stock_status, r.cohesion_score,
                r.comparative_notes, r.passed_price_band, r.passed_climate_gate,
                r.surfaced_at,
                i.status, i.is_recommendation, i.category, i.recommendation_id
           FROM recommendations r JOIN items i ON i.id = r.item_id`,
      );
      expect(recs.rowCount).toBeGreaterThan(0);

      // At least one SURFACED recommendation (in_stock candidate from the feed).
      const surfaced = recs.rows.filter((r) => r.status === 'recommended');
      expect(surfaced.length).toBeGreaterThan(0);
      for (const s of surfaced) {
        expect(s.is_recommendation).toBe(true);
        expect(s.surfaced_at).not.toBeNull();
        expect(s.recommendation_id).not.toBeNull();
        expect(s.comparative_notes).toBeTruthy();
      }
      // The tier-1 (priced) surfaced rows carry a real positive price; tier-4
      // manual rows carry a NULL price (no price scraped) and surface as a CTA.
      const pricedSurfaced = surfaced.filter((s) => s.price_cents != null);
      expect(pricedSurfaced.length).toBeGreaterThan(0);
      for (const s of pricedSurfaced) {
        expect(s.price_cents).toBeGreaterThan(0);
      }

      // The fully-in-stock Apres Pant ($128) was surfaced with per-size rows.
      const apres = recs.rows.find((r) => r.price_cents === 12800);
      expect(apres).toBeTruthy();
      expect(apres!.status).toBe('recommended');
      const sizes = await c.query(
        `SELECT size_label, stock FROM recommendation_sizes WHERE recommendation_id = $1`,
        [apres!.id],
      );
      expect(sizes.rowCount).toBe(6); // XS..XXL
      expect(sizes.rows.every((s) => s.stock === 'in_stock')).toBe(true);
    });
  });

  it('NEVER surfaces a shoe — the footwear product is never status=recommended (RELEASE-BLOCKER)', async () => {
    await withRolledBackClient(async (c) => {
      await seed(c);
      await discoveryRunLocal(job('discovery_run'), c, { fetchImpl: fixtureFetch(), honorRobots: false });

      // No recommended item is a shoe, full stop.
      const shoes = await c.query(
        `SELECT count(*)::int AS n FROM items
          WHERE status = 'recommended' AND category = 'shoes'`,
      );
      expect(shoes.rows[0].n).toBe(0);

      // And the specific Army Sneaker title never reached a surfaced recommendation.
      const sneaker = await c.query(
        `SELECT i.status FROM recommendations r JOIN items i ON i.id = r.item_id
          WHERE r.title ILIKE '%sneaker%'`,
      );
      for (const row of sneaker.rows) {
        expect(row.status).not.toBe('recommended');
      }
    });
  });

  it('an ALL-SOLD-OUT product is not surfaced (status stays non-recommended)', async () => {
    await withRolledBackClient(async (c) => {
      await seed(c);
      await discoveryRunLocal(job('discovery_run'), c, { fetchImpl: fixtureFetch(), honorRobots: false });

      // The 6-Point Pant ($138) is all sold out in the fixture → not surfaced.
      const soldOut = await c.query(
        `SELECT r.stock_status, i.status FROM recommendations r JOIN items i ON i.id = r.item_id
          WHERE r.title ILIKE '%6 point pant%'`,
      );
      for (const row of soldOut.rows) {
        expect(row.stock_status).toBe('sold_out');
        expect(row.status).not.toBe('recommended');
      }
    });
  });

  it('tier-4 brands produce unknown + deep-link recommendations (never live-scraped)', async () => {
    await withRolledBackClient(async (c) => {
      await seed(c);
      await discoveryRunLocal(job('discovery_run'), c, { fetchImpl: fixtureFetch(), honorRobots: false });

      // Each tier-4 brand contributes a manual unknown recommendation row with a
      // real deep-link product_url and tier_used=tier4_manual.
      const tier4 = await c.query(
        `SELECT r.product_url, r.stock_status, r.tier_used, i.status
           FROM recommendations r
           JOIN brands b ON b.id = r.brand_id
           JOIN items i ON i.id = r.item_id
          WHERE b.is_allowlisted = FALSE`,
      );
      expect(tier4.rowCount).toBeGreaterThan(0);
      for (const row of tier4.rows) {
        expect(row.stock_status).toBe('unknown');
        expect(row.tier_used).toBe('tier4_manual');
        expect(row.product_url).toMatch(/^https?:\/\//);
        // tier-4 unknown IS surfaceable (manual CTA), per spec §755.
        expect(row.status).toBe('recommended');
      }
    });
  });

  it('is idempotent — a second run does not duplicate recommendations', async () => {
    await withRolledBackClient(async (c) => {
      await seed(c);
      await discoveryRunLocal(job('discovery_run'), c, { fetchImpl: fixtureFetch(), honorRobots: false });
      const after1 = await c.query(`SELECT count(*)::int AS n FROM recommendations`);
      await discoveryRunLocal(job('discovery_run'), c, { fetchImpl: fixtureFetch(), honorRobots: false });
      const after2 = await c.query(`SELECT count(*)::int AS n FROM recommendations`);
      expect(after2.rows[0].n).toBe(after1.rows[0].n);
    });
  });

  it('never throws on a network failure — fails soft and writes nothing crashy', async () => {
    await withRolledBackClient(async (c) => {
      await seed(c);
      const throwing = (async () => {
        throw new Error('ECONNRESET');
      }) as unknown as typeof fetch;
      await expect(
        discoveryRunLocal(job('discovery_run'), c, { fetchImpl: throwing, honorRobots: false }),
      ).resolves.toBeUndefined();
      // tier-4 manual rows still appear (they never fetch).
      const manual = await c.query(
        `SELECT count(*)::int AS n FROM recommendations WHERE tier_used = 'tier4_manual'`,
      );
      expect(manual.rows[0].n).toBeGreaterThan(0);
    });
  });
});

describe('stockVerifyLocal handler (re-verify recommended/cart sizes)', () => {
  it('re-verifies a tier-1 recommendation and updates stock_status/stock_checked_at', async () => {
    await withRolledBackClient(async (c) => {
      await seed(c);
      await discoveryRunLocal(job('discovery_run'), c, { fetchImpl: fixtureFetch(), honorRobots: false });

      // Force a recommendation stale so re-verify picks it up.
      await c.query(
        `UPDATE recommendations SET stock_checked_at = now() - interval '2 days'`,
      );
      await stockVerifyLocal(job('stock_verify'), c, { fetchImpl: fixtureFetch(), honorRobots: false });

      const rechecked = await c.query(
        `SELECT count(*)::int AS n FROM recommendations
          WHERE stock_checked_at > now() - interval '1 minute'`,
      );
      expect(rechecked.rows[0].n).toBeGreaterThan(0);
    });
  });
});
