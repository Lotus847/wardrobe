'use client';

// SwipeDeck — the discovery deck client island (Part 8 / X2).
//
// A Tinder-style stack over the server-fetched deck (DeckItem[], already ordered
// cohesion_score DESC with shoes excluded upstream). Interaction is three-way:
//   • pointer drag (CSS transform; release past a threshold commits the swipe),
//   • keyboard ← / → on the focused deck,
//   • on-screen Pass / Add buttons.
// right → swipeRight (recommended → cart), left → swipeLeft (recommended → pass).
//
// Optimistic: the swiped card leaves the local stack IMMEDIATELY (we do not wait
// on the Server Action). The action revalidates the deck/cart tags server-side; a
// no-op double-fire is harmless (swipes UNIQUE). When the local stack runs low
// (≤ REFILL_AT cards) we kick runDiscoveryNow() once and router.refresh() so the
// RSC re-reads a freshly surfaced deck — no manual "Find more" needed mid-stack.
//
// Each card SHOWS the buy-side detail: price, splurge/premium badge, the
// comparative note, a compatibility heads-up (works-with-only-N warning), and a
// stock chip (in stock / sold out / unknown → "check on site" when the last
// verify was a fail-soft).
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Heart, X, Sparkles, ExternalLink, AlertTriangle } from 'lucide-react';
import type { DeckItem, StockStatus } from '@/lib/queries';
import { swipeRight, swipeLeft } from '@/lib/actions/swipe';
import { formatCents } from '@/lib/format';
import { Thumb, type ThumbCategory } from '@/components/thumb';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

// Refill once the visible stack drops to ~5 cards (plan: "below ~5 cards").
const REFILL_AT = 5;
// Horizontal travel (px) past which releasing a drag commits the swipe.
const COMMIT_THRESHOLD = 110;

type Direction = 'left' | 'right';

function StockChip({
  status,
  failSoft,
}: {
  status: StockStatus;
  failSoft: boolean;
}) {
  if (status === 'in_stock') {
    return (
      <Badge variant="outline" className="border-olive/40 font-normal text-olive">
        In stock
      </Badge>
    );
  }
  if (status === 'sold_out') {
    return (
      <Badge variant="secondary" className="font-normal text-muted-foreground">
        Sold out
      </Badge>
    );
  }
  // unknown → if the last verify failed soft we couldn't read stock; tell the user
  // to eyeball it on the retailer site. Otherwise just an honest "unknown".
  return (
    <Badge variant="outline" className="font-normal">
      {failSoft ? 'Check on site' : 'Stock unknown'}
    </Badge>
  );
}

function DeckCard({
  item,
  drag,
  onPointerDown,
  isTop,
}: {
  item: DeckItem;
  drag: number;
  onPointerDown: (e: React.PointerEvent) => void;
  isTop: boolean;
}) {
  const rotation = isTop ? drag / 18 : 0;
  const intent: Direction | null =
    !isTop || Math.abs(drag) < 24 ? null : drag > 0 ? 'right' : 'left';

  return (
    <Card
      onPointerDown={isTop ? onPointerDown : undefined}
      className={cn(
        'absolute inset-0 flex select-none flex-col overflow-hidden',
        isTop
          ? 'cursor-grab touch-none shadow-card-hover active:cursor-grabbing'
          : 'scale-[0.95] opacity-80',
      )}
      style={{
        transform: `translateX(${drag}px) rotate(${rotation}deg)`,
        transition: drag === 0 ? 'transform 200ms ease-out' : 'none',
        zIndex: isTop ? 2 : 1,
      }}
      aria-hidden={!isTop}
    >
      <div className="relative aspect-square w-full shrink-0 overflow-hidden bg-muted">
        {item.primary_image_url ? (
          <Thumb
            src={item.primary_image_url}
            alt={item.title}
            category={item.category as ThumbCategory}
            className="h-full w-full"
            draggable={false}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
            No image
          </div>
        )}

        {item.is_premium ? (
          <Badge className="absolute left-3 top-3 gap-1 bg-primary text-primary-foreground shadow-card">
            <Sparkles className="h-3 w-3" aria-hidden /> Splurge
          </Badge>
        ) : null}

        {/* Drag-intent overlay — olive/right = Add, brick/left = Pass. A bordered
            stamp reads as an intentional sticker rather than a flat wash. */}
        {intent ? (
          <div
            className={cn(
              'absolute inset-0 flex items-center justify-center',
              intent === 'right' ? 'bg-olive/15' : 'bg-destructive/15',
            )}
          >
            <span
              className={cn(
                'rounded-lg border-2 px-5 py-1.5 font-display text-2xl font-bold uppercase tracking-widest',
                intent === 'right'
                  ? 'border-olive text-olive'
                  : 'border-destructive text-destructive',
              )}
            >
              {intent === 'right' ? 'Add' : 'Pass'}
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {item.brand_name ? (
              <p className="eyebrow truncate">{item.brand_name}</p>
            ) : null}
            <p className="truncate font-medium leading-tight">{item.title}</p>
          </div>
          <p className="shrink-0 font-display text-lg font-semibold tabular-nums text-primary">
            {formatCents(item.price_cents)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="font-normal capitalize">
            {item.category}
          </Badge>
          <StockChip
            status={item.stock_status}
            failSoft={item.last_verify_fail_soft}
          />
        </div>

        {item.comparative_notes ? (
          <p className="text-sm text-muted-foreground">{item.comparative_notes}</p>
        ) : null}

        {/* Compatibility heads-up. The flag is the "works with only N you own"
            warning; otherwise we show the positive count when we have one. */}
        {item.compatibility_flag ? (
          <p className="inline-flex items-center gap-1 text-sm font-medium text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            Works with only {item.compatibility_count ?? 0} item
            {item.compatibility_count === 1 ? '' : 's'} you own
          </p>
        ) : item.compatibility_count != null ? (
          <p className="text-sm text-muted-foreground">
            Works with {item.compatibility_count} item
            {item.compatibility_count === 1 ? '' : 's'} you own
          </p>
        ) : null}

        <a
          href={item.product_url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-auto inline-flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
          // Don't let a tap on the link start a card drag.
          onPointerDown={(e) => e.stopPropagation()}
        >
          View on site <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      </div>
    </Card>
  );
}

export function SwipeDeck({ items }: { items: DeckItem[] }) {
  const router = useRouter();
  // Local optimistic stack. Seeded from the server deck; resyncs if the RSC
  // re-reads a different deck (refill / "Find more").
  const [stack, setStack] = React.useState<DeckItem[]>(items);
  const [drag, setDrag] = React.useState(0);
  const dragStartX = React.useRef<number | null>(null);
  const refillFired = React.useRef(false);

  React.useEffect(() => {
    setStack(items);
    // A fresh server deck means we may refill again later.
    refillFired.current = false;
  }, [items]);

  const top = stack[0];

  const commit = React.useCallback(
    (dir: Direction) => {
      const card = stack[0];
      if (!card) return;

      // Optimistic: drop the top card now; fire the action in the background.
      setStack((prev) => prev.slice(1));
      setDrag(0);
      dragStartX.current = null;

      const action = dir === 'right' ? swipeRight : swipeLeft;
      void action(card.id)
        .then((res) => {
          if (!res.ok) {
            toast.error('Could not record that swipe');
          } else if (dir === 'right' && res.applied) {
            toast.success('Added to cart');
          }
          // A revalidated cart/budget count lives in the (RSC) nav + header; pull
          // the fresh server state without yanking the deck out from under us.
          router.refresh();
        })
        .catch(() => toast.error('Could not record that swipe'));
    },
    [stack, router],
  );

  // Refill when the stack runs low: kick a discovery run + refresh once.
  React.useEffect(() => {
    if (stack.length > REFILL_AT || refillFired.current) return;
    refillFired.current = true;
    void import('@/lib/actions/discovery')
      .then(({ runDiscoveryNow }) => runDiscoveryNow())
      .then(() => router.refresh())
      .catch(() => {
        /* fail-soft: the manual "Find more" button on the page still works */
      });
  }, [stack.length, router]);

  // Keyboard ← / → on the focused deck.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!top) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      commit('right');
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      commit('left');
    }
  };

  // Pointer drag handlers (attached to the top card / window during a drag).
  const onPointerDown = (e: React.PointerEvent) => {
    dragStartX.current = e.clientX;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (dragStartX.current == null) return;
    setDrag(e.clientX - dragStartX.current);
  };
  const onPointerUp = () => {
    if (dragStartX.current == null) return;
    if (drag > COMMIT_THRESHOLD) commit('right');
    else if (drag < -COMMIT_THRESHOLD) commit('left');
    else {
      // Snap back.
      setDrag(0);
      dragStartX.current = null;
    }
  };

  if (!top) {
    return (
      <div className="rounded-xl border border-dashed border-border p-12 text-center">
        <p className="text-sm font-medium text-foreground">
          You&rsquo;re all caught up — no more candidates in the deck.
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          Finding more for you&hellip;
        </p>
      </div>
    );
  }

  // Render the top card + one peek card behind it for depth.
  const peek = stack[1];

  return (
    <div
      className="mx-auto w-full max-w-sm space-y-4"
      role="group"
      aria-label="Discovery deck"
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div className="relative aspect-[3/4]">
        {peek ? (
          <DeckCard item={peek} drag={0} onPointerDown={() => {}} isTop={false} />
        ) : null}
        <DeckCard
          item={top}
          drag={drag}
          onPointerDown={onPointerDown}
          isTop
        />
      </div>

      <div className="flex items-center justify-center gap-5">
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-14 w-14 p-0 [&_svg]:size-6 hover:border-destructive/50 hover:text-destructive"
          onClick={() => commit('left')}
          aria-label="Pass"
        >
          <X aria-hidden />
        </Button>
        <Button
          type="button"
          variant="olive"
          size="lg"
          className="h-16 w-16 p-0 [&_svg]:size-7"
          onClick={() => commit('right')}
          aria-label="Add to cart"
        >
          <Heart aria-hidden />
        </Button>
      </div>

      <p className="text-center text-xs uppercase tracking-[0.12em] text-muted-foreground">
        {stack.length} in deck · drag, tap, or use ← / →
      </p>
    </div>
  );
}

export default SwipeDeck;
