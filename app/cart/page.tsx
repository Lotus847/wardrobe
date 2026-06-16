// Cart screen (Screen 3, Part 8 / X3) — RSC, two lanes:
//   • Active cart  — items the user swiped right (status='cart'). Per line: a
//     per-size availability chip row, a Remove (undoable) action, and Buy →
//     logBuyClick + open product_url (handled client-side in CartLineActions).
//   • Pending purchase — items the user clicked Buy on (status='purchased') that
//     are still awaiting a "did you buy it?" confirmation. Read-only here; the
//     actual resolve lives on the Purchases tab (/purchases).
//
// The money summary shows two figures: POTENTIAL (cart + pending counted once,
// straight from getBudget.potential_cents — the same dedupe the budget header uses)
// labelled against SPENT (Σ budget_ledger = getBudget.spent_cents). The app-wide
// <BudgetHeader/> already renders in the root layout; this screen adds the detail.
import { connection } from 'next/server';
import Link from 'next/link';
import { getCart, getPurchasesPending, getBudget } from '@/lib/queries';
import type { CartItem, CartSize, PendingPurchase, StockStatus } from '@/lib/queries';
import { formatCents } from '@/lib/format';
import { Thumb, type ThumbCategory } from '@/components/thumb';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { CartLineActions } from './_components/cart-line-actions';

export const runtime = 'nodejs';

// Tailwind classes per per-size stock verdict.
const SIZE_CHIP: Record<StockStatus, string> = {
  in_stock: 'border-emerald-300 text-emerald-700',
  sold_out: 'border-muted text-muted-foreground line-through',
  unknown: 'border-dashed text-muted-foreground',
};

function SizeChips({ sizes }: { sizes: CartSize[] }) {
  if (sizes.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">Sizes not checked yet</p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-muted-foreground">Sizes:</span>
      {sizes.map((s) => (
        <Badge
          key={s.size_label}
          variant="outline"
          className={`font-normal ${SIZE_CHIP[s.stock]}`}
          title={
            s.stock === 'in_stock'
              ? 'In stock'
              : s.stock === 'sold_out'
                ? 'Sold out'
                : 'Stock unknown'
          }
        >
          {s.size_label}
        </Badge>
      ))}
    </div>
  );
}

function CartLine({ item }: { item: CartItem }) {
  return (
    <Card className="flex gap-3 overflow-hidden p-3">
      <div className="relative aspect-square w-24 shrink-0 overflow-hidden rounded-lg bg-muted">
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

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {item.brand_name ? (
              <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {item.brand_name}
              </p>
            ) : null}
            <p className="truncate font-medium leading-tight">
              {item.title ?? item.category}
            </p>
          </div>
          <p className="shrink-0 font-semibold tabular-nums">
            {formatCents(item.price_cents)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="font-normal capitalize">
            {item.category}
          </Badge>
          {item.is_premium ? (
            <Badge className="bg-amber-500 font-normal text-white">Splurge</Badge>
          ) : null}
          {item.compatibility_flag ? (
            <Badge
              variant="outline"
              className="border-amber-300 font-normal text-amber-700"
            >
              Limited matches
            </Badge>
          ) : null}
        </div>

        <SizeChips sizes={item.sizes} />

        <div className="mt-1">
          <CartLineActions itemId={item.id} productUrl={item.product_url} />
        </div>
      </div>
    </Card>
  );
}

function PendingLine({ item }: { item: PendingPurchase }) {
  return (
    <Card className="flex items-center gap-3 overflow-hidden p-3">
      <div className="relative aspect-square w-16 shrink-0 overflow-hidden rounded-lg bg-muted">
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
          <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {item.brand_name}
          </p>
        ) : null}
        <p className="truncate font-medium leading-tight">
          {item.title ?? item.category}
        </p>
        <p className="text-xs text-muted-foreground">
          Awaiting confirmation · {formatCents(item.price_cents_at_click)}
        </p>
      </div>
      <Badge variant="secondary" className="shrink-0 font-normal">
        Pending
      </Badge>
    </Card>
  );
}

export default async function CartPage() {
  // DB reads must run per-request, not at build-time prerender.
  await connection();
  const [cart, pending, budget] = await Promise.all([
    getCart(),
    getPurchasesPending(),
    getBudget(),
  ]);

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold">Cart</h1>
        <p className="text-sm text-muted-foreground">
          Buy opens the retailer page and moves the item to pending — confirm it on
          the Purchases tab.
        </p>
      </div>

      {/* Money summary: potential (cart + pending, counted once) vs confirmed spend. */}
      <Card className="flex items-baseline justify-between gap-4 p-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            Potential subtotal
          </p>
          <p className="text-2xl font-semibold tabular-nums">
            {formatCents(budget.potential_cents)}
          </p>
          <p className="text-xs text-muted-foreground">
            cart + pending, counted once
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            Spent
          </p>
          <p className="text-2xl font-semibold tabular-nums">
            {formatCents(budget.spent_cents)}
          </p>
          <p className="text-xs text-muted-foreground">
            of {formatCents(budget.total_budget_cents)}
          </p>
        </div>
      </Card>

      {/* Active cart lane. */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">
          In your cart ({cart.length})
        </h2>
        {cart.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nothing in your cart yet.{' '}
            <Link href="/discover" className="font-medium underline">
              Discover pieces
            </Link>
            .
          </p>
        ) : (
          <div className="space-y-3">
            {cart.map((item) => (
              <CartLine key={item.id} item={item} />
            ))}
          </div>
        )}
      </section>

      {/* Pending-purchase lane (read-only here; resolve on /purchases). */}
      {pending.length > 0 ? (
        <>
          <Separator />
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-muted-foreground">
                Pending purchase ({pending.length})
              </h2>
              <Link
                href="/purchases"
                className="text-xs font-medium text-muted-foreground underline hover:text-foreground"
              >
                Resolve on Purchases
              </Link>
            </div>
            <div className="space-y-2">
              {pending.map((item) => (
                <PendingLine key={item.id} item={item} />
              ))}
            </div>
          </section>
        </>
      ) : null}
    </main>
  );
}
