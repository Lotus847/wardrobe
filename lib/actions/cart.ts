'use server';

// Cart Server Actions (Part 8 / X1). Thin wrappers over lib/buy-flow.ts.
//
//   deleteFromCart(itemId) — cart -> archived, soft-removing the cart line
//     (removed_at set, kept for learning + undo) + a reversal (negative) signal.
//   logBuyClick(itemId)    — cart -> purchased: a pending purchase_clicks row
//     (confirmed NULL) snapshotting price + product_url, and returns the
//     product_url for the client to open the retailer page in a new tab.
//
// Both revalidate the cart (which transitively busts the cart-tagged budget read);
// logBuyClick also revalidates purchases (the new pending lane) + budget.
import { revalidateTag } from 'next/cache';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';
import { deleteFromCartTx, logBuyClickTx, withTransaction } from '@/lib/buy-flow';

export interface CartActionResult {
  ok: boolean;
  applied: boolean;
}

export interface BuyClickActionResult extends CartActionResult {
  /** The retailer deep link for the client to open (null if none). */
  productUrl: string | null;
}

export async function deleteFromCart(
  itemId: string,
): Promise<CartActionResult> {
  const res = await withTransaction(getPool(), (client) =>
    deleteFromCartTx(client, itemId),
  );
  revalidateTag(TAGS.cart);
  revalidateTag(TAGS.budget);
  return { ok: true, applied: res.applied };
}

export async function logBuyClick(
  itemId: string,
): Promise<BuyClickActionResult> {
  const res = await withTransaction(getPool(), (client) =>
    logBuyClickTx(client, itemId),
  );
  revalidateTag(TAGS.cart);
  revalidateTag(TAGS.purchases);
  revalidateTag(TAGS.budget);
  return { ok: true, applied: res.applied, productUrl: res.productUrl };
}
