'use server';

// Purchase-resolution Server Actions (Part 8 / X1). Thin wrappers over
// lib/buy-flow.ts — the manual "did you buy it?" loop.
//
//   confirmPurchase(itemId, amountCents) — purchased -> active in ONE transaction:
//     write a budget_ledger row (integer cents), mark the canonical pending click
//     confirmed TRUE with the actual spend, resolve sibling pending clicks to
//     FALSE. The newly-active item becomes outfit- and wardrobe-eligible.
//   didntBuy(itemId)    — purchased -> archived; pending clicks resolved FALSE.
//   stillDeciding(itemId) — no-op (the item stays pending); only re-renders.
//
// confirmPurchase/didntBuy revalidate purchases + budget; confirmPurchase also
// revalidates outfits (active item is now eligible) + wardrobe (active items show
// in the wardrobe grid).
import { revalidateTag } from 'next/cache';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';
import { confirmPurchaseTx, didntBuyTx, withTransaction } from '@/lib/buy-flow';

export interface PurchaseActionResult {
  ok: boolean;
  applied: boolean;
}

/** Coerce client-supplied money to a non-negative integer number of cents. */
function toCents(amount: number): number {
  return Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
}

export async function confirmPurchase(
  itemId: string,
  amountCents: number,
): Promise<PurchaseActionResult> {
  const res = await withTransaction(getPool(), (client) =>
    confirmPurchaseTx(client, itemId, toCents(amountCents)),
  );
  revalidateTag(TAGS.purchases);
  revalidateTag(TAGS.budget);
  revalidateTag(TAGS.outfits);
  revalidateTag(TAGS.wardrobe);
  return { ok: true, applied: res.applied };
}

export async function didntBuy(itemId: string): Promise<PurchaseActionResult> {
  const res = await withTransaction(getPool(), (client) =>
    didntBuyTx(client, itemId),
  );
  revalidateTag(TAGS.purchases);
  revalidateTag(TAGS.budget);
  return { ok: true, applied: res.applied };
}

export async function stillDeciding(
  _itemId: string,
): Promise<PurchaseActionResult> {
  // Intentional no-op: the item stays 'purchased' / pending. Re-render the
  // pending lane (unchanged) so the UI reflects the explicit choice.
  revalidateTag(TAGS.purchases);
  return { ok: true, applied: false };
}
