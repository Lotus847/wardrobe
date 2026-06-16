// Buy-flow transaction logic (the non-'use server' half of Part 8 / X1). A
// 'use server' module may only export async functions and pulls in next/cache, so
// it cannot be imported into a plain vitest db-project test. The pure DB logic
// therefore lives here: each *Tx function runs a set of status-guarded, idempotent
// statements against a caller-supplied transaction client, and the thin
// lib/actions/{swipe,cart,purchases}.ts wrappers add the connect/BEGIN/COMMIT +
// revalidateTag. The tests import these directly and exercise them inside a
// rolled-back transaction.
//
// Lifecycle (all recommendation-lineage, chk_rec_linkage-legal):
//   recommended --swipeRight--> cart --logBuyClick--> purchased --confirm--> active
//                \--swipeLeft--> passed                 \--didntBuy--> archived
//                                cart --deleteFromCart--> archived
//
// learned_signals here are SIMPLE inline INSERT/upsert rows only — a +1/-1 nudge
// per signal dimension of the item. Reweighting (a learning_rate-driven model) is
// a deferred Phase-2 concern and intentionally OUT OF SCOPE.
import type { Pool, PoolClient } from 'pg';

/** Anything with a `.query` (a pg.Pool or a checked-out PoolClient). */
type Queryable = Pick<PoolClient, 'query'>;

/** Result of a status-guarded mutation: applied=false means it was a no-op. */
export interface ApplyResult {
  applied: boolean;
}

/** logBuyClick also hands back the buy URL for the client to open. */
export interface BuyClickResult extends ApplyResult {
  productUrl: string | null;
}

// ----------------------------------------------------------------------------
// learned_signals — simple inline ±1 nudges (no reweighting; Phase-2 OUT OF SCOPE)
// ----------------------------------------------------------------------------

type SignalPolarity = 1 | -1;

/** Per-event weight nudge magnitude. Reweighting by learning_rate is Phase-2. */
const SIGNAL_WEIGHT = 1;

interface ItemSignalRow {
  category: string | null;
  style: string | null;
  fit: string | null;
  color: string | null;
  brand: string | null;
}

/**
 * Emit one positive (right/add) or negative (left/remove) signal row per
 * available signal dimension of the item (category/style/fit/color/brand). The
 * brand name prefers the recommendation's brand, falling back to the item's. Each
 * is an upsert keyed by (signal_dim, signal_key) that bumps the event count and
 * nudges the weight by ±1; nothing is written for a dimension the item lacks.
 */
async function recordItemSignals(
  db: Queryable,
  itemId: string,
  polarity: SignalPolarity,
): Promise<void> {
  const { rows } = await db.query<ItemSignalRow>(
    `SELECT i.category::text AS category, i.style, i.fit,
            i.dominant_color_hex AS color,
            COALESCE(rb.name, ib.name) AS brand
       FROM items i
       LEFT JOIN brands ib ON ib.id = i.brand_id
       LEFT JOIN recommendations r ON r.item_id = i.id
       LEFT JOIN brands rb ON rb.id = r.brand_id
      WHERE i.id = $1`,
    [itemId],
  );
  const it = rows[0];
  if (!it) return;

  const dims: Array<[string, string | null]> = [
    ['category', it.category],
    ['style', it.style],
    ['fit', it.fit],
    ['color', it.color],
    ['brand', it.brand],
  ];
  const weight = SIGNAL_WEIGHT * polarity;
  const pos = polarity > 0 ? 1 : 0;
  const neg = polarity < 0 ? 1 : 0;

  for (const [dim, key] of dims) {
    if (!key) continue;
    await db.query(
      `INSERT INTO learned_signals
         (signal_dim, signal_key, weight, positive_events, negative_events)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (signal_dim, signal_key) DO UPDATE SET
         weight = learned_signals.weight + EXCLUDED.weight,
         positive_events = learned_signals.positive_events + EXCLUDED.positive_events,
         negative_events = learned_signals.negative_events + EXCLUDED.negative_events,
         updated_at = now()`,
      [dim, key, weight, pos, neg],
    );
  }
}

// ----------------------------------------------------------------------------
// swipe.ts logic
// ----------------------------------------------------------------------------

/**
 * Swipe-right: recommended -> cart. The status flip is the idempotency gate (only
 * a 'recommended' candidate transitions), so a double-fire updates 0 rows and is a
 * NO-OP — no duplicate swipe/cart row, no re-incremented signal. The swipes UNIQUE
 * (item_id) + ON CONFLICT DO NOTHING is the DB-level safety net for the same
 * "one terminal deck decision per candidate" invariant.
 */
export async function swipeRightTx(
  db: Queryable,
  itemId: string,
): Promise<ApplyResult> {
  const upd = await db.query(
    `UPDATE items
        SET status = 'cart', added_to_cart_at = now(), updated_at = now()
      WHERE id = $1 AND status = 'recommended'
      RETURNING id`,
    [itemId],
  );
  if (upd.rowCount === 0) return { applied: false };

  // Terminal deck decision (one per candidate).
  await db.query(
    `INSERT INTO swipes (item_id, direction) VALUES ($1, 'right_like')
     ON CONFLICT (item_id) DO NOTHING`,
    [itemId],
  );

  // Cart line, snapshotting compatibility_flag from the recommendation AT ADD.
  await db.query(
    `INSERT INTO cart (item_id, compatibility_flag)
     SELECT $1, COALESCE(r.compatibility_flag, FALSE)
       FROM items i
       LEFT JOIN recommendations r ON r.item_id = i.id
      WHERE i.id = $1
     ON CONFLICT (item_id) DO NOTHING`,
    [itemId],
  );

  await recordItemSignals(db, itemId, 1);
  return { applied: true };
}

/**
 * Swipe-left: recommended -> passed. Status flip is the idempotency gate; records
 * the terminal deck decision (direction left_pass) and a negative signal. No cart
 * line is created.
 */
export async function swipeLeftTx(
  db: Queryable,
  itemId: string,
): Promise<ApplyResult> {
  const upd = await db.query(
    `UPDATE items
        SET status = 'passed', updated_at = now()
      WHERE id = $1 AND status = 'recommended'
      RETURNING id`,
    [itemId],
  );
  if (upd.rowCount === 0) return { applied: false };

  await db.query(
    `INSERT INTO swipes (item_id, direction) VALUES ($1, 'left_pass')
     ON CONFLICT (item_id) DO NOTHING`,
    [itemId],
  );

  await recordItemSignals(db, itemId, -1);
  return { applied: true };
}

// ----------------------------------------------------------------------------
// cart.ts logic
// ----------------------------------------------------------------------------

/**
 * Delete-from-cart: cart -> archived, soft-removing the cart line (removed_at set,
 * the row is kept for learning + undo). Emits a reversal (negative) signal. Status
 * flip is the idempotency gate.
 */
export async function deleteFromCartTx(
  db: Queryable,
  itemId: string,
): Promise<ApplyResult> {
  const upd = await db.query(
    `UPDATE items
        SET status = 'archived', archived_at = now(), updated_at = now()
      WHERE id = $1 AND status = 'cart'
      RETURNING id`,
    [itemId],
  );
  if (upd.rowCount === 0) return { applied: false };

  await db.query(
    `UPDATE cart SET removed_at = now() WHERE item_id = $1 AND removed_at IS NULL`,
    [itemId],
  );

  await recordItemSignals(db, itemId, -1);
  return { applied: true };
}

/**
 * Log a buy click: cart -> purchased. Snapshots price + product_url from the
 * recommendation into a purchase_clicks row (confirmed_purchased NULL = pending),
 * and returns the product_url for the client to open in a new tab. The status flip
 * gates the INSERT so a re-click does not stack duplicate pending rows (the URL is
 * still returned). purchase_clicks.product_url is NOT NULL, so a candidate with no
 * recommendation URL is a no-op.
 */
export async function logBuyClickTx(
  db: Queryable,
  itemId: string,
): Promise<BuyClickResult> {
  const recRes = await db.query<{
    recommendation_id: string;
    product_url: string;
    price_cents: number | null;
  }>(
    `SELECT id AS recommendation_id, product_url, price_cents
       FROM recommendations WHERE item_id = $1`,
    [itemId],
  );
  const rec = recRes.rows[0];
  if (!rec?.product_url) return { applied: false, productUrl: null };

  const upd = await db.query(
    `UPDATE items SET status = 'purchased', updated_at = now()
      WHERE id = $1 AND status = 'cart'
      RETURNING id`,
    [itemId],
  );
  if (upd.rowCount === 0) {
    // Already purchased (or not in cart): hand back the URL, but do not stack a
    // duplicate pending click.
    return { applied: false, productUrl: rec.product_url };
  }

  await db.query(
    `INSERT INTO purchase_clicks
       (item_id, recommendation_id, product_url, price_cents_at_click, confirmed_purchased)
     VALUES ($1, $2, $3, $4, NULL)`,
    [itemId, rec.recommendation_id, rec.product_url, rec.price_cents],
  );

  return { applied: true, productUrl: rec.product_url };
}

// ----------------------------------------------------------------------------
// purchases.ts logic
// ----------------------------------------------------------------------------

/**
 * Confirm a purchase in ONE transaction: purchased -> active, write a budget_ledger
 * row (integer cents), mark the canonical (latest) pending click confirmed TRUE
 * with the actual spend, and resolve any SIBLING pending clicks for the item to
 * FALSE so they leave the pending lane and stop inflating budget potential. Status
 * flip is the idempotency gate (double-confirm = no-op).
 */
export async function confirmPurchaseTx(
  db: Queryable,
  itemId: string,
  amountCents: number,
): Promise<ApplyResult> {
  const upd = await db.query(
    `UPDATE items
        SET status = 'active', purchased_confirmed_at = now(), updated_at = now()
      WHERE id = $1 AND status = 'purchased'
      RETURNING id`,
    [itemId],
  );
  if (upd.rowCount === 0) return { applied: false };

  const pend = await db.query<{ id: string }>(
    `SELECT id FROM purchase_clicks
      WHERE item_id = $1 AND confirmed_purchased IS NULL
      ORDER BY clicked_at DESC
      LIMIT 1`,
    [itemId],
  );
  const clickId = pend.rows[0]?.id ?? null;

  if (clickId) {
    await db.query(
      `UPDATE purchase_clicks
          SET confirmed_purchased = TRUE, confirmed_at = now(), amount_paid_cents = $2
        WHERE id = $1`,
      [clickId, amountCents],
    );
    // Sibling pending clicks (duplicate buy-clicks) resolve to FALSE.
    await db.query(
      `UPDATE purchase_clicks
          SET confirmed_purchased = FALSE, confirmed_at = now()
        WHERE item_id = $1 AND confirmed_purchased IS NULL`,
      [itemId],
    );
  }

  await db.query(
    `INSERT INTO budget_ledger (purchase_click_id, item_id, amount_cents)
     VALUES ($1, $2, $3)`,
    [clickId, itemId, amountCents],
  );

  return { applied: true };
}

/**
 * "Didn't buy it": purchased -> archived. Resolves any pending clicks to FALSE so
 * the item leaves the pending lane and stops counting toward budget potential. No
 * budget_ledger row. Status flip is the idempotency gate.
 */
export async function didntBuyTx(
  db: Queryable,
  itemId: string,
): Promise<ApplyResult> {
  const upd = await db.query(
    `UPDATE items
        SET status = 'archived', archived_at = now(), updated_at = now()
      WHERE id = $1 AND status = 'purchased'
      RETURNING id`,
    [itemId],
  );
  if (upd.rowCount === 0) return { applied: false };

  await db.query(
    `UPDATE purchase_clicks
        SET confirmed_purchased = FALSE, confirmed_at = now()
      WHERE item_id = $1 AND confirmed_purchased IS NULL`,
    [itemId],
  );
  return { applied: true };
}

// ----------------------------------------------------------------------------
// budget potential (shared by getBudget + the X1 dedupe test)
// ----------------------------------------------------------------------------

/**
 * Budget POTENTIAL (not-yet-spent) = open cart lines + clicked-but-unconfirmed
 * purchase clicks, deduped by item_id so a clicked-but-still-in-cart item is
 * counted ONCE (pending wins; the cart line is dropped). Single source of truth
 * for getBudget and the X1 count-once test.
 */
export async function potentialCentsTx(db: Queryable): Promise<number> {
  const { rows } = await db.query<{ potential_cents: number }>(
    `WITH pending AS (
       SELECT DISTINCT ON (pc.item_id) pc.item_id,
              COALESCE(pc.price_cents_at_click, 0) AS cents
         FROM purchase_clicks pc
        WHERE pc.confirmed_purchased IS NULL
        ORDER BY pc.item_id, pc.clicked_at DESC
     ),
     cart_open AS (
       SELECT c.item_id, COALESCE(r.price_cents, 0) AS cents
         FROM cart c
         LEFT JOIN recommendations r ON r.item_id = c.item_id
        WHERE c.removed_at IS NULL
          AND c.item_id NOT IN (SELECT item_id FROM pending)
     )
     SELECT COALESCE(
              (SELECT SUM(cents) FROM pending) +
              (SELECT COALESCE(SUM(cents), 0) FROM cart_open),
              0
            )::int AS potential_cents`,
  );
  return rows[0]?.potential_cents ?? 0;
}

// ----------------------------------------------------------------------------
// transaction helper (used by the 'use server' action wrappers)
// ----------------------------------------------------------------------------

/**
 * Run `fn` inside a single BEGIN/COMMIT, rolling back + rethrowing on error and
 * always releasing the client. Mirrors the connect/BEGIN/COMMIT shape used by the
 * outfit actions so the buy-flow actions stay thin wrappers.
 */
export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
