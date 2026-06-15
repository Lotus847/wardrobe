'use server';

// Wardrobe Server Actions.
//
// `confirmAttribute` is the minimal end-to-end placeholder for the chip UI: it
// promotes an item_attributes row to a user-confirmed value (source='user_edited',
// needs_confirmation=FALSE) and busts the 'wardrobe' cache tag so the chip stops
// asking. Part 5 EXTENDS this (validation, mirroring high-confidence values into
// items.*, audit). The signature is stable so the chip wiring built now survives.
import { revalidateTag } from 'next/cache';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';

export async function confirmAttribute(
  itemId: string,
  attrName: string,
): Promise<{ ok: true }> {
  const pool = getPool();
  await pool.query(
    `UPDATE item_attributes
       SET source = 'user_edited',
           needs_confirmation = FALSE,
           updated_at = now()
     WHERE item_id = $1 AND attr_name = $2`,
    [itemId, attrName],
  );
  revalidateTag(TAGS.wardrobe);
  return { ok: true };
}
