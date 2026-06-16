'use client';

// WardrobeGrid — the interactive wardrobe view. All grouping/sorting is pure
// CLIENT state over the server-fetched items (no round-trip):
//   • group by:  category (default) | style
//   • sort:      default (catalog order) | color (HSV hue, reusing hexToHsv
//                from @wardrobe/core for the sort key)
//
// Cards show thumbnail + dominant-color swatch + style/fit/pattern chips +
// wear count. There is intentionally NO price element — owned items carry no price.
import * as React from 'react';
import Link from 'next/link';
import { hexToHsv } from '@wardrobe/core';
import type { WardrobeItem } from '@/lib/queries';
import { Thumb, type ThumbCategory } from '@/components/thumb';
import { AttributeChip } from '@/components/attribute-chip';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

type GroupMode = 'category' | 'style';
type SortMode = 'default' | 'color';

const CATEGORY_ORDER: ThumbCategory[] = [
  'tops',
  'bottoms',
  'outerwear',
  'shoes',
  'hats',
  'accessories',
];

/** HSV-hue sort key. Neutrals (no/low chroma) sort last, grouped by lightness. */
function colorSortKey(hex: string | null): number {
  if (!hex) return Number.POSITIVE_INFINITY;
  const hsv = hexToHsv(hex);
  if (!hsv) return Number.POSITIVE_INFINITY;
  // Saturated colors first (by hue); near-neutrals pushed past the hue band.
  if (hsv.s < 0.12) return 360 + (1 - hsv.v); // greys/whites/blacks last, dark->light
  return hsv.h;
}

function titleCase(s: string): string {
  return s.replace(/(^|[\s-])([a-z])/g, (_, sep, c) => sep + c.toUpperCase());
}

function chipValues(item: WardrobeItem): string[] {
  // style / fit / pattern descriptive chips (no brand/size here — those are the
  // tag-authoritative attributes surfaced via AttributeChip on the detail view).
  return [item.style, item.fit, item.pattern].filter(
    (v): v is string => !!v,
  );
}

function ItemCard({ item }: { item: WardrobeItem }) {
  const swatch = item.dominant_color_hex ?? undefined;
  const secondary = item.secondary_color_hex ?? undefined;

  return (
    <Card className="group overflow-hidden transition-shadow hover:shadow-card-hover">
      <Link href={`/wardrobe/${item.id}`} className="block">
        <div className="relative aspect-square w-full overflow-hidden bg-muted">
          {item.primary_image_url ? (
            <Thumb
              src={item.primary_image_url}
              alt={item.style ? `${titleCase(item.style)} ${item.category}` : item.category}
              category={item.category as ThumbCategory}
              className="h-full w-full transition-transform duration-300 group-hover:scale-[1.06]"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
              No image
            </div>
          )}
          {/* dominant-color swatch overlay */}
          <div className="absolute bottom-2 left-2 flex items-center gap-1">
            {swatch ? (
              <span
                className="h-5 w-5 rounded-full border border-black/10 shadow-sm"
                style={{ backgroundColor: swatch }}
                title={swatch}
                aria-label={`Dominant color ${swatch}`}
              />
            ) : null}
            {secondary ? (
              <span
                className="h-4 w-4 rounded-full border border-black/10 shadow-sm"
                style={{ backgroundColor: secondary }}
                title={secondary}
                aria-label={`Secondary color ${secondary}`}
              />
            ) : null}
          </div>
        </div>
      </Link>
      <div className="space-y-2 p-3">
        <div className="flex items-center justify-between">
          <Link
            href={`/wardrobe/${item.id}`}
            className="font-display text-sm font-semibold capitalize hover:text-primary"
          >
            {item.category}
          </Link>
          <span className="text-xs tabular-nums text-muted-foreground" title="Times worn">
            {item.wear_count}× worn
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {chipValues(item).map((v) => (
            <Badge key={v} variant="secondary" className="font-normal capitalize">
              {v}
            </Badge>
          ))}
        </div>
        {/* Tag-authoritative chips: surfaces "Scan the tag" for null brand/size. */}
        <div className="flex flex-wrap gap-1">
          {item.attributes
            .filter(
              (a) =>
                (a.attr_name === 'brand' || a.attr_name === 'size') &&
                (a.needs_confirmation || (a.value == null && !item.tag_image_url)),
            )
            .map((a) => (
              <AttributeChip
                key={a.id}
                itemId={item.id}
                attrName={a.attr_name}
                value={a.value}
                needsConfirmation={a.needs_confirmation}
                hasTagImage={!!item.tag_image_url}
                scanHref={`/wardrobe/${item.id}`}
              />
            ))}
        </div>
      </div>
    </Card>
  );
}

export function WardrobeGrid({ items }: { items: WardrobeItem[] }) {
  const [group, setGroup] = React.useState<GroupMode>('category');
  const [sort, setSort] = React.useState<SortMode>('default');

  const groups = React.useMemo(() => {
    // Build group -> items map.
    const map = new Map<string, WardrobeItem[]>();
    for (const it of items) {
      const key = group === 'category' ? it.category : it.style ?? 'unspecified';
      const bucket = map.get(key);
      if (bucket) bucket.push(it);
      else map.set(key, [it]);
    }

    // Order the group keys: categories in canonical order; styles alphabetically.
    let keys = [...map.keys()];
    if (group === 'category') {
      keys.sort(
        (a, b) =>
          CATEGORY_ORDER.indexOf(a as ThumbCategory) -
          CATEGORY_ORDER.indexOf(b as ThumbCategory),
      );
    } else {
      keys.sort((a, b) => a.localeCompare(b));
    }

    // Sort within each group.
    return keys.map((key) => {
      const bucket = [...map.get(key)!];
      if (sort === 'color') {
        bucket.sort(
          (a, b) =>
            colorSortKey(a.dominant_color_hex) - colorSortKey(b.dominant_color_hex),
        );
      }
      return { key, items: bucket };
    });
  }, [items, group, sort]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
        <div className="flex items-center gap-2">
          <span className="eyebrow">Group</span>
          <div className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-card/60 p-0.5">
            {(['category', 'style'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGroup(g)}
                aria-pressed={group === g}
                className={cn(
                  'rounded-full px-3 py-1 capitalize transition-colors',
                  group === g
                    ? 'bg-primary font-medium text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {g}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="eyebrow">Sort</span>
          <div className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-card/60 p-0.5">
            {(
              [
                ['default', 'Catalog'],
                ['color', 'Color'],
              ] as const
            ).map(([s, label]) => (
              <button
                key={s}
                type="button"
                onClick={() => setSort(s)}
                aria-pressed={sort === s}
                className={cn(
                  'rounded-full px-3 py-1 transition-colors',
                  sort === s
                    ? 'bg-primary font-medium text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {groups.map(({ key, items: groupItems }) => (
        <section key={key}>
          <h2 className="rule-label mb-3">
            <span className="capitalize text-foreground">{titleCase(key)}</span>
            <span className="font-normal">({groupItems.length})</span>
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {groupItems.map((item) => (
              <ItemCard key={item.id} item={item} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export default WardrobeGrid;
