'use server';

// Attribute confirm action — promotes one item_attributes row to a user-confirmed
// value. A tap on a "confirm?" chip (components/attribute-chip.tsx) calls this:
// it rewrites the triple to source='user_edited', needs_confirmation=FALSE
// (authoritative thereafter — the catalog upsert never clobbers user_edited rows),
// optionally rewrites the value, mirrors the settled value into the matching
// items.* column for fast query + cohesion, and busts the wardrobe cache tag.
//
// This is the Part 5 home for confirmAttribute (it supersedes the placeholder in
// app/wardrobe/actions.ts, which now re-exports this). `value` is optional so the
// existing 2-arg chip wiring (confirm in place) keeps working; pass a value to
// also rewrite it (an inline edit).
import { revalidateTag } from 'next/cache';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';

// attr_name -> items.* column it mirrors into. Only these settle into items for
// fast query/cohesion. brand/size are tag-authoritative and resolved elsewhere
// (brand via brands FK), so they are NOT direct text-mirror targets here.
const MIRROR_COLUMNS: Record<string, string> = {
  dominant_color: 'dominant_color_hex',
  secondary_color: 'secondary_color_hex',
  category: 'category',
  style: 'style',
  fit: 'fit',
  material: 'material',
  pattern: 'pattern',
};

export async function confirmAttribute(
  itemId: string,
  attrName: string,
  value?: string | null,
): Promise<{ ok: true }> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Rewrite the provenance row. When `value` is provided, also rewrite it;
    // otherwise keep the existing value and just confirm it.
    const { rows } = await client.query(
      `UPDATE item_attributes
          SET source = 'user_edited',
              needs_confirmation = FALSE,
              value = COALESCE($3, value),
              updated_at = now()
        WHERE item_id = $1 AND attr_name = $2
        RETURNING value`,
      [itemId, attrName, value ?? null],
    );

    // Mirror the settled value into items.* (user-confirmed settles immediately).
    const column = MIRROR_COLUMNS[attrName];
    const settled = rows[0]?.value ?? value ?? null;
    if (column) {
      if (column === 'category') {
        // category is an enum column — cast and only set when non-null.
        if (settled != null) {
          await client.query(
            `UPDATE items SET category = $2::item_category, updated_at = now() WHERE id = $1`,
            [itemId, settled],
          );
        }
      } else {
        await client.query(
          `UPDATE items SET ${column} = $2, updated_at = now() WHERE id = $1`,
          [itemId, settled],
        );
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  revalidateTag(TAGS.wardrobe);
  return { ok: true };
}
