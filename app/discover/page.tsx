// Discover screen (Screen 2) — the Tinder-style swipe deck. RSC reads the first
// deck batch (getDeck → recommended-lineage rows ordered cohesion_score DESC,
// shoes already excluded upstream at surfacing) and hands it to the SwipeDeck
// client island. Right→cart (no confirm), left→pass. The app-wide BudgetHeader
// already renders in the root layout, so this screen just hosts the deck.
//
// "Find more" runs discovery on demand. The empty state self-triggers discovery:
// SwipeDeck's refill effect fires whenever its stack is at/under the low-water
// mark (which includes an empty deck), so an empty deck kicks runDiscoveryNow()
// and refreshes — no separate empty-state handler needed.
import { connection } from 'next/server';
import { getDeck } from '@/lib/queries';
import { SwipeDeck } from '@/components/swipe-deck';
import { FindMoreButton } from './_components/find-more-button';

export const runtime = 'nodejs';

export default async function DiscoverPage() {
  // DB read must run per-request, not at build-time prerender.
  await connection();
  const deck = await getDeck();

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Discover</h1>
          <p className="text-sm text-muted-foreground">
            Swipe right to add, left to pass.
          </p>
        </div>
        <FindMoreButton />
      </div>

      <SwipeDeck items={deck} />
    </main>
  );
}
