'use server';

// Discovery-deck swipe Server Actions (Part 8 / X1). Thin wrappers over the pure
// transaction logic in lib/buy-flow.ts (a 'use server' module may only export
// async functions, so the SQL lives there and is unit-tested directly).
//
//   swipeRight(itemId) — recommended -> cart: terminal swipes(right_like) row, a
//     cart line snapshotting compatibility_flag at add, and a positive learned
//     signal. Double-fire is a NO-OP (status-guarded + swipes UNIQUE).
//   swipeLeft(itemId)  — recommended -> passed: terminal swipes(left_pass) row +
//     a negative learned signal.
//
// Each revalidates the deck (the card left the deck); swipeRight also revalidates
// the cart (which transitively busts the budget read — getBudget is cart-tagged).
import { revalidateTag } from 'next/cache';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';
import { swipeRightTx, swipeLeftTx, withTransaction } from '@/lib/buy-flow';

export interface SwipeResult {
  ok: boolean;
  /** FALSE when the swipe was a no-op (already swiped / not on the deck). */
  applied: boolean;
}

export async function swipeRight(itemId: string): Promise<SwipeResult> {
  const res = await withTransaction(getPool(), (client) =>
    swipeRightTx(client, itemId),
  );
  revalidateTag(TAGS.deck);
  revalidateTag(TAGS.cart);
  return { ok: true, applied: res.applied };
}

export async function swipeLeft(itemId: string): Promise<SwipeResult> {
  const res = await withTransaction(getPool(), (client) =>
    swipeLeftTx(client, itemId),
  );
  revalidateTag(TAGS.deck);
  return { ok: true, applied: res.applied };
}
