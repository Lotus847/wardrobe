'use client';

// Per-line resolution for the pending-purchase lane (Screen 4, Part 8 / X3):
//   • "I bought it"   → confirmPurchase(itemId, amountCents). The amount is
//     PREFILLED from the snapshot price (price_cents_at_click) but editable, since
//     the user may have paid a sale/shipping-adjusted price. Confirm flips the item
//     to 'active' (outfit-eligible) and writes the budget_ledger row.
//   • "Didn't buy it" → didntBuy(itemId) (purchased -> archived).
//   • "Still deciding" → stillDeciding(itemId) — explicit no-op; the item stays
//     pending. We just refresh so the lane reflects the (unchanged) choice.
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, X, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  confirmPurchase,
  didntBuy,
  stillDeciding,
} from '@/lib/actions/purchases';

export function PurchaseResolution({
  itemId,
  priceCentsAtClick,
}: {
  itemId: string;
  /** Snapshot price at buy-click; prefills the amount-paid field. */
  priceCentsAtClick: number | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  // Dollars string for the controlled input, prefilled from the snapshot cents.
  const [amount, setAmount] = React.useState(
    priceCentsAtClick != null ? (priceCentsAtClick / 100).toFixed(2) : '',
  );

  const onConfirm = () => {
    const dollars = Number.parseFloat(amount);
    const cents = Number.isFinite(dollars) ? Math.round(dollars * 100) : 0;
    startTransition(async () => {
      try {
        await confirmPurchase(itemId, cents);
        toast.success('Confirmed — added to your wardrobe');
        router.refresh();
      } catch {
        toast.error('Could not confirm that purchase');
      }
    });
  };

  const onDidntBuy = () =>
    startTransition(async () => {
      try {
        await didntBuy(itemId);
        toast('Removed — marked as not bought');
        router.refresh();
      } catch {
        toast.error('Could not update that item');
      }
    });

  const onStillDeciding = () =>
    startTransition(async () => {
      try {
        await stillDeciding(itemId);
        toast('Kept as pending');
        router.refresh();
      } catch {
        toast.error('Could not update that item');
      }
    });

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Amount paid
        <span className="flex items-center rounded-lg border border-input bg-card px-2 shadow-card focus-within:ring-2 focus-within:ring-ring">
          <span aria-hidden className="text-muted-foreground">
            $
          </span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={pending}
            aria-label="Amount paid in dollars"
            className="w-24 bg-transparent py-1.5 pl-1 text-sm tabular-nums text-foreground outline-none"
          />
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="olive"
          onClick={onConfirm}
          disabled={pending}
        >
          <Check className="h-4 w-4" aria-hidden /> I bought it
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onDidntBuy}
          disabled={pending}
        >
          <X className="h-4 w-4" aria-hidden /> Didn&rsquo;t buy it
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onStillDeciding}
          disabled={pending}
        >
          <Clock className="h-4 w-4" aria-hidden /> Still deciding
        </Button>
      </div>
    </div>
  );
}

export default PurchaseResolution;
