// Wardrobe screen (Screen 1) — the first viewable feature. RSC reads all
// owned/active items (NO price), hands them to the WardrobeGrid client island for
// group-by (category|style) and HSV color-sort. "Add item" links to the upload
// flow (Part 5 — /wardrobe/upload may 404 until then).
import Link from 'next/link';
import { connection } from 'next/server';
import { getWardrobeItems } from '@/lib/queries';
import { WardrobeGrid } from './_components/wardrobe-grid';
import { Button } from '@/components/ui/button';

export const runtime = 'nodejs';

export default async function WardrobePage() {
  // DB read must run per-request, not at build-time prerender.
  await connection();
  const items = await getWardrobeItems();

  return (
    <main className="mx-auto max-w-5xl animate-fade-up space-y-6 p-4 sm:p-6">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Your closet</p>
          <h1 className="text-3xl font-bold">Wardrobe</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {items.length} item{items.length === 1 ? '' : 's'} you own
          </p>
        </div>
        <Button asChild>
          {/* Upload flow is Part 5; /wardrobe/upload may 404 until then. */}
          <Link href="/wardrobe/upload">Add item</Link>
        </Button>
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-12 text-center">
          <p className="text-sm text-muted-foreground">
            Your wardrobe is empty.
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Add an item to get started, or run{' '}
            <code className="rounded bg-muted px-1 py-0.5">pnpm seed</code> to
            load the demo wardrobe.
          </p>
          <Button asChild className="mt-4">
            <Link href="/wardrobe/upload">Add your first item</Link>
          </Button>
        </div>
      ) : (
        <WardrobeGrid items={items} />
      )}
    </main>
  );
}
