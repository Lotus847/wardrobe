// Purchases screen (Screen 4, Part 8 / X3) — RSC. The manual "did you buy it?"
// loop over the pending-purchase lane (items the user clicked Buy on: status=
// 'purchased' with a still-unconfirmed purchase_clicks row). Each line offers:
//   • "I bought it"   (confirmPurchase, amount prefilled from the snapshot price) —
//     flips the item to 'active' so it becomes outfit- and wardrobe-eligible,
//   • "Didn't buy it" (didntBuy — purchased -> archived),
//   • "Still deciding" (no-op; item stays pending).
// The app-wide <BudgetHeader/> already renders in the root layout.
import { connection } from 'next/server';
import Link from 'next/link';
import { getPurchasesPending, getBudget } from '@/lib/queries';
import type { PendingPurchase } from '@/lib/queries';
import { formatCents } from '@/lib/format';
import { Thumb, type ThumbCategory } from '@/components/thumb';
import { Card } from '@/components/ui/card';
import { PurchaseResolution } from './_components/purchase-resolution';

export const runtime = 'nodejs';

function PendingCard({ item }: { item: PendingPurchase }) {
  return (
    <Card className="space-y-3 p-4">
      <div className="flex gap-3">
        <div className="relative aspect-square w-20 shrink-0 overflow-hidden rounded-lg bg-muted">
          {item.primary_image_url ? (
            <Thumb
              src={item.primary_image_url}
              alt={item.title ?? item.category}
              category={item.category as ThumbCategory}
              className="h-full w-full"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[10px] text-muted-foreground">
              No image
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {item.brand_name ? (
            <p className="eyebrow truncate">{item.brand_name}</p>
          ) : null}
          <p className="truncate font-medium leading-tight">
            {item.title ?? item.category}
          </p>
          <p className="text-sm text-muted-foreground">
            Listed at{' '}
            <span className="font-medium tabular-nums text-foreground">
              {formatCents(item.price_cents_at_click)}
            </span>
          </p>
          <a
            href={item.product_url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-muted-foreground underline hover:text-foreground"
          >
            View on site
          </a>
        </div>
      </div>

      <PurchaseResolution
        itemId={item.id}
        priceCentsAtClick={item.price_cents_at_click}
      />
    </Card>
  );
}

export default async function PurchasesPage() {
  // DB reads must run per-request, not at build-time prerender.
  await connection();
  const [pending, budget] = await Promise.all([
    getPurchasesPending(),
    getBudget(),
  ]);

  return (
    <main className="mx-auto max-w-2xl animate-fade-up space-y-6 p-4 sm:p-6">
      <div>
        <p className="eyebrow">Confirm &amp; track</p>
        <h1 className="text-3xl font-bold">Purchases</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Confirm what you actually bought. Confirmed items join your wardrobe and
          become outfit-eligible.
        </p>
      </div>

      <Card className="flex items-baseline justify-between gap-4 p-5">
        <div>
          <p className="eyebrow">Spent so far</p>
          <p className="font-display text-3xl font-semibold tabular-nums text-primary">
            {formatCents(budget.spent_cents)}
          </p>
        </div>
        <p className="text-xs tabular-nums text-muted-foreground">
          {formatCents(budget.potential_cents)} potential · of{' '}
          {formatCents(budget.total_budget_cents)}
        </p>
      </Card>

      {pending.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          No pending purchases. When you Buy from your{' '}
          <Link href="/cart" className="font-medium underline">
            cart
          </Link>
          , the item lands here for you to confirm.
        </p>
      ) : (
        <div className="space-y-3">
          {pending.map((item) => (
            <PendingCard key={item.id} item={item} />
          ))}
        </div>
      )}
    </main>
  );
}
