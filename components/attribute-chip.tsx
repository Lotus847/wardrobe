'use client';

// AttributeChip — renders one item_attributes provenance row as an interactive
// chip, in one of three states:
//
//   1. needs_confirmation === true  -> a tappable "{value}? ✓ confirm" chip; on
//      tap it calls the confirmAttribute Server Action, which rewrites the row to
//      source='user_edited', needs_confirmation=FALSE (Part 5 extends it).
//   2. NULL brand/size with no tag image -> a "Scan the tag" prompt (links to the
//      item detail page to upload the interior tag). NEVER a fabricated guess.
//   3. otherwise (settled value) -> a plain read-only chip.
//
// Brand/size are authoritative ONLY from a tag OCR, so we never invent them.
import * as React from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { ScanLine, Check } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { confirmAttribute } from '@/app/wardrobe/actions';

export interface AttributeChipProps {
  itemId: string;
  attrName: string;
  value: string | null;
  needsConfirmation: boolean;
  /** Whether the item has a tag image (gates the "scan the tag" prompt). */
  hasTagImage: boolean;
  /** Where "Scan the tag" links (the item detail/upload-tag page). */
  scanHref: string;
}

const TAG_ATTRS = new Set(['brand', 'size']);

export function AttributeChip({
  itemId,
  attrName,
  value,
  needsConfirmation,
  hasTagImage,
  scanHref,
}: AttributeChipProps) {
  const [pending, startTransition] = React.useTransition();
  const [confirmed, setConfirmed] = React.useState(false);

  // Case 2: NULL brand/size with no tag image -> "Scan the tag" prompt, never a guess.
  if (value == null && TAG_ATTRS.has(attrName) && !hasTagImage) {
    return (
      <Link
        href={scanHref}
        className={cn(
          'inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-0.5',
          'text-xs font-medium text-muted-foreground transition-colors',
          'hover:border-primary/40 hover:text-primary',
        )}
        aria-label={`Scan the tag to add ${attrName}`}
      >
        <ScanLine className="h-3 w-3" aria-hidden />
        Scan the tag
        <span className="opacity-70">({attrName})</span>
      </Link>
    );
  }

  // Nothing to show for a null non-tag attribute.
  if (value == null) return null;

  // Case 1: unconfirmed attribute -> tappable confirm chip.
  if (needsConfirmation && !confirmed) {
    const onConfirm = () => {
      startTransition(async () => {
        try {
          await confirmAttribute(itemId, attrName);
          setConfirmed(true);
          toast.success(`Confirmed ${attrName}: ${value}`);
        } catch {
          toast.error(`Could not confirm ${attrName}`);
        }
      });
    };
    return (
      <button
        type="button"
        onClick={onConfirm}
        disabled={pending}
        className={cn(
          'inline-flex items-center gap-1 rounded-full border border-dashed border-olive/50 bg-olive/5 px-2.5 py-0.5',
          'text-xs font-medium transition-colors hover:bg-olive/10 disabled:opacity-50',
        )}
        aria-label={`Confirm ${attrName} is ${value}`}
      >
        <span className="capitalize">{value}</span>
        <Check className="h-3 w-3 text-olive" aria-hidden />
        <span className="text-muted-foreground">{pending ? '…' : 'confirm?'}</span>
      </button>
    );
  }

  // Case 3: settled / just-confirmed value -> read-only chip.
  return (
    <Badge variant="secondary" className="font-normal capitalize">
      {value}
    </Badge>
  );
}

export default AttributeChip;
