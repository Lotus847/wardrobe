// Item detail (Screen 1 detail). RSC reads one item + ALL its item_attributes.
// Shows garment/back/tag images, the dominant/secondary swatches, every
// attribute as a chip (confirm chip for needs_confirmation; "Scan the tag" for
// NULL brand/size without a tag image — never a fabricated guess). NO price.
import Link from 'next/link';
import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { getItem } from '@/lib/queries';
import { Thumb, type ThumbCategory } from '@/components/thumb';
import { AttributeChip } from '@/components/attribute-chip';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';

export const runtime = 'nodejs';

const TAG_ATTRS = new Set(['brand', 'size']);

export default async function ItemDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  const item = await getItem(id);
  if (!item) notFound();

  const images = [
    { url: item.primary_image_url, label: 'Front' },
    { url: item.back_image_url, label: 'Back' },
    { url: item.tag_image_url, label: 'Tag' },
  ].filter((i): i is { url: string; label: string } => !!i.url);

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <div className="flex items-center justify-between">
        <Link
          href="/wardrobe"
          className="text-sm text-muted-foreground hover:text-foreground hover:underline"
        >
          ← Back to wardrobe
        </Link>
        <span className="text-xs text-muted-foreground">
          {item.wear_count}× worn
        </span>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div className="space-y-3">
          <div className="aspect-square w-full overflow-hidden rounded-xl border bg-muted">
            {item.primary_image_url ? (
              <Thumb
                src={item.primary_image_url}
                alt={`${item.category} front`}
                category={item.category as ThumbCategory}
                className="h-full w-full"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
                No image
              </div>
            )}
          </div>
          {images.length > 1 ? (
            <div className="flex gap-2">
              {images.map((img) => (
                <div
                  key={img.label}
                  className="h-16 w-16 overflow-hidden rounded-md border bg-muted"
                >
                  <Thumb
                    src={img.url}
                    alt={`${item.category} ${img.label.toLowerCase()}`}
                    category={item.category as ThumbCategory}
                    className="h-full w-full"
                  />
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <div className="space-y-4">
          <div>
            <h1 className="text-2xl font-semibold capitalize">{item.category}</h1>
            <p className="text-sm capitalize text-muted-foreground">
              {[item.style, item.fit].filter(Boolean).join(' · ') || '—'}
            </p>
          </div>

          {/* Color swatches */}
          <div className="flex items-center gap-3">
            {item.dominant_color_hex ? (
              <div className="flex items-center gap-2">
                <span
                  className="h-7 w-7 rounded-full border shadow-sm"
                  style={{ backgroundColor: item.dominant_color_hex }}
                  aria-label={`Dominant color ${item.dominant_color_hex}`}
                />
                <span className="text-xs text-muted-foreground">
                  {item.dominant_color_hex}
                </span>
              </div>
            ) : null}
            {item.secondary_color_hex ? (
              <span
                className="h-5 w-5 rounded-full border shadow-sm"
                style={{ backgroundColor: item.secondary_color_hex }}
                aria-label={`Secondary color ${item.secondary_color_hex}`}
              />
            ) : null}
          </div>

          <Separator />

          {/* All attributes */}
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">Attributes</h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <DetailRow label="Category" value={item.category} />
              <DetailRow label="Style" value={item.style} />
              <DetailRow label="Fit" value={item.fit} />
              <DetailRow label="Pattern" value={item.pattern} />
              <DetailRow label="Material" value={item.material} />
              <DetailRow label="Climate" value={item.climate_zone} />
            </dl>
          </div>

          {/* Tag-authoritative attributes (brand/size) + confirm chips */}
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">From the tag</h2>
            <div className="flex flex-wrap items-center gap-2">
              {(() => {
                const tagRows = item.attributes.filter((a) =>
                  TAG_ATTRS.has(a.attr_name),
                );
                if (tagRows.length === 0) {
                  return (
                    <span className="text-xs text-muted-foreground">
                      No brand or size on file.
                    </span>
                  );
                }
                return tagRows.map((a) => (
                  <div key={a.id} className="flex items-center gap-1.5">
                    <span className="text-xs capitalize text-muted-foreground">
                      {a.attr_name}:
                    </span>
                    <AttributeChip
                      itemId={item.id}
                      attrName={a.attr_name}
                      value={a.value}
                      needsConfirmation={a.needs_confirmation}
                      hasTagImage={!!item.tag_image_url}
                      scanHref={`/wardrobe/${item.id}`}
                    />
                  </div>
                ));
              })()}
            </div>
          </div>

          {/* Unconfirmed (non-tag) attributes surfaced as confirm chips */}
          {(() => {
            const unconfirmed = item.attributes.filter(
              (a) => a.needs_confirmation && !TAG_ATTRS.has(a.attr_name),
            );
            if (unconfirmed.length === 0) return null;
            return (
              <div className="space-y-2">
                <h2 className="text-sm font-semibold">Confirm these</h2>
                <div className="flex flex-wrap gap-2">
                  {unconfirmed.map((a) => (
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
            );
          })()}

          <Separator />
          <Button asChild variant="outline" className="w-full">
            {/* Tag upload is Part 5; /wardrobe/upload may 404 until then. */}
            <Link href="/wardrobe/upload">Scan / re-scan the tag</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}

function DetailRow({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="capitalize">
        {value ? (
          <Badge variant="secondary" className="font-normal capitalize">
            {value}
          </Badge>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </dd>
    </>
  );
}
