'use client';

// Per-line actions for the active-cart lane (Part 8 / X3): Delete (with undo) and
// Buy. Both are client-only because:
//   • Buy must open the retailer product_url in a NEW TAB from a user gesture
//     (logBuyClick returns the URL; window.open after the await would be popup-
//     blocked, so we open synchronously on click using the URL we already have and
//     fire-and-await the action to flip cart -> purchased).
//   • Delete is optimistic + offers an UNDO toast. The X1 deleteFromCart action is
//     a soft-remove (removed_at set, cart row kept), but there is no restore action
//     in scope, so "undo" re-adds via the swipe-right flow (recommended -> cart) is
//     NOT possible post-archive. Instead the undo simply isn't destructive until the
//     toast dismisses: we delay the actual Server Action call by the toast lifetime
//     and cancel it if the user clicks Undo. This keeps X3 within the X1 action set.
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Trash2, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { deleteFromCart, logBuyClick } from '@/lib/actions/cart';

const UNDO_MS = 5000;

export function CartLineActions({
  itemId,
  productUrl,
}: {
  itemId: string;
  /** Snapshot of the recommendation URL; if null there is nothing to buy. */
  productUrl: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  const onDelete = () => {
    // Optimistic + undoable: schedule the (irreversible) archive, but let the user
    // cancel within the toast window before it fires.
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      void deleteFromCart(itemId)
        .then((r) => {
          if (!r.ok) toast.error('Could not remove that item');
          router.refresh();
        })
        .catch(() => toast.error('Could not remove that item'));
    }, UNDO_MS);

    toast('Removed from cart', {
      duration: UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          cancelled = true;
          clearTimeout(timer);
          router.refresh();
        },
      },
    });
  };

  const onBuy = () => {
    if (!productUrl) {
      toast.error('No product link to open');
      return;
    }
    // Open synchronously on the click gesture so the popup is not blocked, THEN
    // record the buy click (cart -> pending purchase) and refresh the lanes.
    window.open(productUrl, '_blank', 'noopener,noreferrer');
    setBusy(true);
    void logBuyClick(itemId)
      .then((r) => {
        if (!r.ok && r.applied === false) {
          // Already moved (double-buy) — harmless; still refresh to resync lanes.
        }
        toast.success('Moved to pending — confirm it on the Purchases tab');
        router.refresh();
      })
      .catch(() => toast.error('Could not record that buy'))
      .finally(() => setBusy(false));
  };

  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        size="sm"
        onClick={onBuy}
        disabled={busy || !productUrl}
      >
        <ExternalLink className="h-4 w-4" aria-hidden /> Buy
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={onDelete}
        aria-label="Remove from cart"
      >
        <Trash2 className="h-4 w-4" aria-hidden /> Remove
      </Button>
    </div>
  );
}

export default CartLineActions;
