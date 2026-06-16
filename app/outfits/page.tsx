// Outfits screen (Screen 5 / Home). RSC: reads prefs for the default zone, lets a
// climate toggle pick the per-climate batch via ?zone=, lazy-generates today's
// batch if none exists (idempotent + advisory-lock guarded), and renders 3-5
// head-to-toe outfits grouped by activity. Color swatches + the deterministic
// local note; accept/reject buttons. There are NO prices on this path.
import Link from 'next/link';
import { connection } from 'next/server';
import { getPreferences, getOutfitsForClimate, type OutfitView, type OutfitSlotItem } from '@/lib/queries';
import { generateOutfits } from '@/lib/actions/outfits';
import { OutfitActions } from './_components/outfit-actions';
import { RegenerateButton } from './_components/regenerate-button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Thumb, type ThumbCategory } from '@/components/thumb';
import { cn } from '@/lib/utils';
import type { ClimateZone } from '@wardrobe/db/ztypes';

export const runtime = 'nodejs';

type ToggleZone = Extract<ClimateZone, 'chicago_cold' | 'miami_warm'>;

const ZONE_LABEL: Record<ToggleZone, string> = {
  chicago_cold: 'Chicago',
  miami_warm: 'Miami',
};

const ACTIVITY_LABEL: Record<OutfitView['activity'], string> = {
  gym: 'Gym',
  hangout: 'Hangout',
  nice_dinner: 'Nice dinner',
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function normalizeZone(raw: string | undefined, fallback: ClimateZone): ToggleZone {
  if (raw === 'chicago_cold' || raw === 'miami_warm') return raw;
  if (fallback === 'miami_warm') return 'miami_warm';
  return 'chicago_cold';
}

function OutfitSlotStack({ items }: { items: OutfitSlotItem[] }) {
  return (
    <div className="flex flex-wrap gap-3">
      {items.map((it) => (
        <div key={`${it.slot}-${it.item_id}`} className="w-20 space-y-1">
          <div className="relative aspect-square w-full overflow-hidden rounded-lg border bg-muted">
            {it.primary_image_url ? (
              <Thumb
                src={it.primary_image_url}
                alt={it.style ? `${it.style} ${it.category}` : it.category}
                category={it.category as ThumbCategory}
                className="h-full w-full"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[10px] text-muted-foreground">
                no image
              </div>
            )}
            {it.dominant_color_hex ? (
              <span
                className="absolute bottom-1 left-1 h-4 w-4 rounded-full border border-black/10 shadow-sm"
                style={{ backgroundColor: it.dominant_color_hex }}
                title={it.dominant_color_hex}
                aria-label={`${it.slot} color ${it.dominant_color_hex}`}
              />
            ) : null}
          </div>
          <p className="truncate text-center text-[10px] capitalize text-muted-foreground">
            {it.slot}
          </p>
        </div>
      ))}
    </div>
  );
}

export default async function OutfitsPage({
  searchParams,
}: {
  searchParams: Promise<{ zone?: string }>;
}) {
  // Per-request DB reads — never at build-time prerender.
  await connection();
  const sp = await searchParams;

  const prefs = await getPreferences();
  const zone = normalizeZone(sp.zone, prefs?.home_climate ?? 'chicago_cold');
  const date = todayIso();

  // Lazy-generate: if no batch exists for (today, zone), generate it (idempotent,
  // advisory-lock guarded). This is safe to call every load.
  let outfits = await getOutfitsForClimate(date, zone);
  let climateFailSoft = false;
  if (outfits.length === 0) {
    const gen = await generateOutfits(date, zone);
    climateFailSoft = gen.climateFailSoft ?? false;
    outfits = await getOutfitsForClimate(date, zone);
  }

  // Group by activity (stable order).
  const order: OutfitView['activity'][] = ['gym', 'hangout', 'nice_dinner'];
  const byActivity = order
    .map((a) => ({ activity: a, list: outfits.filter((o) => o.activity === a) }))
    .filter((g) => g.list.length > 0);

  return (
    <main className="mx-auto max-w-3xl animate-fade-up space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Today · {date}</p>
          <h1 className="text-3xl font-bold">Today’s outfits</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {outfits.length} look{outfits.length === 1 ? '' : 's'} curated for{' '}
            {ZONE_LABEL[zone]}
          </p>
        </div>
        <RegenerateButton date={date} zone={zone} />
      </div>

      {/* Climate toggle — the toggle is authoritative for the zone. */}
      <div
        className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-card/60 p-1 text-sm"
        role="group"
        aria-label="Climate"
      >
        {(['chicago_cold', 'miami_warm'] as ToggleZone[]).map((z) => (
          <Link
            key={z}
            href={`/outfits?zone=${z}`}
            aria-current={zone === z ? 'true' : undefined}
            className={cn(
              'rounded-full px-4 py-1 font-medium transition-colors',
              zone === z
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {ZONE_LABEL[z]}
          </Link>
        ))}
      </div>

      {climateFailSoft ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-sm text-destructive">
          Could not reach the weather service — showing {ZONE_LABEL[zone]} looks
          without a live temperature check (outerwear optional).
        </div>
      ) : null}

      {byActivity.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-12 text-center">
          <p className="text-sm text-muted-foreground">
            No outfits could be assembled for {ZONE_LABEL[zone]} today.
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Your closet may be too sparse for this climate, or every combination
            fell below the cohesion floor. Add a few owned items, then regenerate.
          </p>
        </div>
      ) : (
        <div className="space-y-9">
          {byActivity.map(({ activity, list }) => (
            <section key={activity} className="space-y-3">
              <h2 className="rule-label">{ACTIVITY_LABEL[activity]}</h2>
              {list.map((o) => (
                <Card key={o.id} className="space-y-4 p-5 transition-shadow hover:shadow-card-hover">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      {o.cohesion_score != null ? (
                        <Badge
                          variant="outline"
                          className="border-olive/40 font-normal text-olive"
                        >
                          cohesion {o.cohesion_score.toFixed(2)}
                        </Badge>
                      ) : null}
                      {o.llm_judge_notes ? (
                        <p className="text-xs text-muted-foreground">
                          {o.llm_judge_notes}
                        </p>
                      ) : null}
                    </div>
                    <OutfitActions outfitId={o.id} decision={o.decision} />
                  </div>
                  <OutfitSlotStack items={o.items} />
                </Card>
              ))}
            </section>
          ))}
        </div>
      )}
    </main>
  );
}
