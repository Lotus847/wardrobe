import { describe, it, expect } from 'vitest';
import type { PoolClient } from 'pg';
import { withRolledBackClient } from './helpers/container.js';
import {
  swipeRightTx,
  swipeLeftTx,
  deleteFromCartTx,
  logBuyClickTx,
  confirmPurchaseTx,
  didntBuyTx,
  potentialCentsTx,
} from '../../lib/buy-flow.js';

// Task X1 — buy-flow Server-Action transaction logic (the plain, non-'use server'
// half that both the actions and these tests import). Every assertion runs inside
// a single rolled-back transaction so nothing persists between tests and the real
// CHECK (chk_rec_linkage) / FK / UNIQUE constraints fire against the migrated
// schema.

interface RecItemOpts {
  brandName: string;
  category?: string;
  style?: string;
  fit?: string;
  color?: string;
  productUrl?: string;
  title?: string;
  priceCents?: number;
  compatFlag?: boolean;
  cohesion?: number;
}

/** Insert a recommendation-lineage deck candidate (status='recommended'). */
async function insertRecItem(
  client: PoolClient,
  opts: RecItemOpts,
): Promise<{ itemId: string; brandId: string; recId: string }> {
  const brand = await client.query<{ id: string }>(
    `INSERT INTO brands (name) VALUES ($1) RETURNING id`,
    [opts.brandName],
  );
  const brandId = brand.rows[0]!.id;

  const item = await client.query<{ id: string }>(
    `INSERT INTO items
       (status, category, is_recommendation, style, fit, dominant_color_hex,
        brand_id, primary_image_url, climate_zone)
     VALUES ('recommended', $1::item_category, TRUE, $2, $3, $4, $5, $6, 'all_climate')
     RETURNING id`,
    [
      opts.category ?? 'tops',
      opts.style ?? 'minimal',
      opts.fit ?? 'tapered',
      opts.color ?? '#2E3138',
      brandId,
      '/placeholder/x?c=2E3138&l=x',
    ],
  );
  const itemId = item.rows[0]!.id;

  const rec = await client.query<{ id: string }>(
    `INSERT INTO recommendations
       (item_id, brand_id, product_url, title, price_cents, compatibility_flag, cohesion_score)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [
      itemId,
      brandId,
      opts.productUrl ?? 'https://example.com/p',
      opts.title ?? 'Test Item',
      opts.priceCents ?? 12000,
      opts.compatFlag ?? false,
      opts.cohesion ?? 0.9,
    ],
  );
  const recId = rec.rows[0]!.id;
  await client.query(`UPDATE items SET recommendation_id = $2 WHERE id = $1`, [
    itemId,
    recId,
  ]);
  return { itemId, brandId, recId };
}

async function count(client: PoolClient, sql: string, params: unknown[]): Promise<number> {
  const { rows } = await client.query<{ n: string }>(sql, params);
  return Number(rows[0]!.n);
}

describe('buy-flow: swipe', () => {
  it('swipeRight writes swipes(right_like) + cart + status=cart + positive signal, snapshotting compatibility_flag', async () => {
    await withRolledBackClient(async (client) => {
      const { itemId } = await insertRecItem(client, {
        brandName: 'SwipeRightCo',
        compatFlag: true,
      });

      const res = await swipeRightTx(client, itemId);
      expect(res.applied).toBe(true);

      // swipes: exactly one terminal deck decision, direction right_like
      const swipe = await client.query<{ direction: string }>(
        `SELECT direction FROM swipes WHERE item_id = $1`,
        [itemId],
      );
      expect(swipe.rowCount).toBe(1);
      expect(swipe.rows[0]!.direction).toBe('right_like');

      // cart: one open line, compatibility_flag snapshotted from the recommendation
      const cart = await client.query<{ compatibility_flag: boolean; removed_at: string | null }>(
        `SELECT compatibility_flag, removed_at FROM cart WHERE item_id = $1`,
        [itemId],
      );
      expect(cart.rowCount).toBe(1);
      expect(cart.rows[0]!.compatibility_flag).toBe(true);
      expect(cart.rows[0]!.removed_at).toBeNull();

      // items.status -> cart
      const item = await client.query<{ status: string }>(
        `SELECT status FROM items WHERE id = $1`,
        [itemId],
      );
      expect(item.rows[0]!.status).toBe('cart');

      // at least one positive learned_signals row
      const positive = await count(
        client,
        `SELECT count(*) AS n FROM learned_signals WHERE weight > 0`,
        [],
      );
      expect(positive).toBeGreaterThanOrEqual(1);

      // the category signal recorded exactly one positive event
      const catSig = await client.query<{ positive_events: number; weight: string }>(
        `SELECT positive_events, weight FROM learned_signals
          WHERE signal_dim = 'category' AND signal_key = 'tops'`,
        [],
      );
      expect(catSig.rows[0]!.positive_events).toBe(1);
      expect(Number(catSig.rows[0]!.weight)).toBeGreaterThan(0);
    });
  });

  it('a SECOND swipeRight is a no-op — no duplicate swipe/cart row, signals not re-incremented', async () => {
    await withRolledBackClient(async (client) => {
      const { itemId } = await insertRecItem(client, { brandName: 'DoubleFireCo' });

      const first = await swipeRightTx(client, itemId);
      const second = await swipeRightTx(client, itemId);
      expect(first.applied).toBe(true);
      expect(second.applied).toBe(false); // double-fire NO-OP

      const swipes = await count(
        client,
        `SELECT count(*) AS n FROM swipes WHERE item_id = $1`,
        [itemId],
      );
      const carts = await count(
        client,
        `SELECT count(*) AS n FROM cart WHERE item_id = $1`,
        [itemId],
      );
      expect(swipes).toBe(1);
      expect(carts).toBe(1);

      // the category signal was not double-counted
      const catSig = await client.query<{ positive_events: number }>(
        `SELECT positive_events FROM learned_signals
          WHERE signal_dim = 'category' AND signal_key = 'tops'`,
        [],
      );
      expect(catSig.rows[0]!.positive_events).toBe(1);
    });
  });

  it('swipeLeft -> status=passed + swipes(left_pass) + negative signal', async () => {
    await withRolledBackClient(async (client) => {
      const { itemId } = await insertRecItem(client, { brandName: 'SwipeLeftCo' });

      const res = await swipeLeftTx(client, itemId);
      expect(res.applied).toBe(true);

      const item = await client.query<{ status: string }>(
        `SELECT status FROM items WHERE id = $1`,
        [itemId],
      );
      expect(item.rows[0]!.status).toBe('passed');

      const swipe = await client.query<{ direction: string }>(
        `SELECT direction FROM swipes WHERE item_id = $1`,
        [itemId],
      );
      expect(swipe.rowCount).toBe(1);
      expect(swipe.rows[0]!.direction).toBe('left_pass');

      const negative = await count(
        client,
        `SELECT count(*) AS n FROM learned_signals WHERE weight < 0`,
        [],
      );
      expect(negative).toBeGreaterThanOrEqual(1);

      // no cart line was created for a left swipe
      const carts = await count(
        client,
        `SELECT count(*) AS n FROM cart WHERE item_id = $1`,
        [itemId],
      );
      expect(carts).toBe(0);
    });
  });
});

describe('buy-flow: budget potential dedupe', () => {
  it('counts a clicked-but-unconfirmed item ONCE (pending wins over its still-open cart line)', async () => {
    await withRolledBackClient(async (client) => {
      const { itemId } = await insertRecItem(client, {
        brandName: 'BuyOnceCo',
        priceCents: 12000,
      });

      await swipeRightTx(client, itemId); // -> cart (open line, 12000)
      const click = await logBuyClickTx(client, itemId); // -> purchased + pending click (12000)
      expect(click.applied).toBe(true);
      expect(click.productUrl).toBe('https://example.com/p');

      // The item is simultaneously an OPEN cart line AND a PENDING purchase click.
      const openCart = await count(
        client,
        `SELECT count(*) AS n FROM cart WHERE item_id = $1 AND removed_at IS NULL`,
        [itemId],
      );
      const pending = await count(
        client,
        `SELECT count(*) AS n FROM purchase_clicks WHERE item_id = $1 AND confirmed_purchased IS NULL`,
        [itemId],
      );
      expect(openCart).toBe(1);
      expect(pending).toBe(1);

      // ...yet budget potential counts it exactly ONCE (12000, not 24000).
      const potential = await potentialCentsTx(client);
      expect(potential).toBe(12000);
    });
  });
});

describe('buy-flow: cart + purchase lifecycle (chk_rec_linkage path)', () => {
  it('deleteFromCart soft-archives (cart.removed_at set, status=archived) + reversal signal', async () => {
    await withRolledBackClient(async (client) => {
      const { itemId } = await insertRecItem(client, { brandName: 'DeleteCo' });
      await swipeRightTx(client, itemId);

      const res = await deleteFromCartTx(client, itemId);
      expect(res.applied).toBe(true);

      const item = await client.query<{ status: string }>(
        `SELECT status FROM items WHERE id = $1`,
        [itemId],
      );
      expect(item.rows[0]!.status).toBe('archived');

      const cart = await client.query<{ removed_at: string | null }>(
        `SELECT removed_at FROM cart WHERE item_id = $1`,
        [itemId],
      );
      expect(cart.rows[0]!.removed_at).not.toBeNull(); // soft-delete, undo-able

      // the soft-removed line no longer counts toward potential
      const potential = await potentialCentsTx(client);
      expect(potential).toBe(0);
    });
  });

  it('confirmPurchase -> status=active + budget_ledger row + pending click resolved TRUE', async () => {
    await withRolledBackClient(async (client) => {
      const { itemId } = await insertRecItem(client, {
        brandName: 'ConfirmCo',
        priceCents: 12000,
      });
      await swipeRightTx(client, itemId);
      await logBuyClickTx(client, itemId);

      const res = await confirmPurchaseTx(client, itemId, 11500);
      expect(res.applied).toBe(true);

      const item = await client.query<{ status: string }>(
        `SELECT status FROM items WHERE id = $1`,
        [itemId],
      );
      expect(item.rows[0]!.status).toBe('active');

      const ledger = await client.query<{ amount_cents: number }>(
        `SELECT amount_cents FROM budget_ledger WHERE item_id = $1`,
        [itemId],
      );
      expect(ledger.rowCount).toBe(1);
      expect(ledger.rows[0]!.amount_cents).toBe(11500);

      const click = await client.query<{ confirmed_purchased: boolean; amount_paid_cents: number }>(
        `SELECT confirmed_purchased, amount_paid_cents FROM purchase_clicks WHERE item_id = $1`,
        [itemId],
      );
      expect(click.rows[0]!.confirmed_purchased).toBe(true);
      expect(click.rows[0]!.amount_paid_cents).toBe(11500);

      // confirmed spend no longer counts toward potential
      const potential = await potentialCentsTx(client);
      expect(potential).toBe(0);
    });
  });

  it('didntBuy -> status=archived + pending click resolved FALSE (leaves potential)', async () => {
    await withRolledBackClient(async (client) => {
      const { itemId } = await insertRecItem(client, {
        brandName: 'DidntBuyCo',
        priceCents: 9000,
      });
      await swipeRightTx(client, itemId);
      await logBuyClickTx(client, itemId);

      const res = await didntBuyTx(client, itemId);
      expect(res.applied).toBe(true);

      const item = await client.query<{ status: string }>(
        `SELECT status FROM items WHERE id = $1`,
        [itemId],
      );
      expect(item.rows[0]!.status).toBe('archived');

      const stillPending = await count(
        client,
        `SELECT count(*) AS n FROM purchase_clicks WHERE item_id = $1 AND confirmed_purchased IS NULL`,
        [itemId],
      );
      expect(stillPending).toBe(0);

      const potential = await potentialCentsTx(client);
      expect(potential).toBe(0);
    });
  });
});
