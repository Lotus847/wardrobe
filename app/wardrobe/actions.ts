'use server';

// Wardrobe Server Actions.
//
// Part 5 moved the real confirmAttribute implementation to lib/actions/attributes.ts
// (it now mirrors the settled value into items.* and runs in a transaction). A
// "use server" file may only EXPORT async function declarations (no re-export
// statements), so this is a thin async delegator that keeps the existing chip
// wiring (components/attribute-chip.tsx imports `confirmAttribute` from
// '@/app/wardrobe/actions') working unchanged.
import { confirmAttribute as confirmAttributeImpl } from '@/lib/actions/attributes';

export async function confirmAttribute(
  itemId: string,
  attrName: string,
  value?: string | null,
): Promise<{ ok: true }> {
  return confirmAttributeImpl(itemId, attrName, value);
}
