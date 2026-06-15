'use client';

// Plain <img> wrapper for LOCAL image URLs (/api/images/... and /placeholder/...).
// Deliberately NOT next/image: local routes bypass the remote-pattern optimizer,
// so a raw <img> keeps things simple and avoids next.config remotePatterns churn.
// On load error it falls back to a category-tinted /placeholder SVG.
import * as React from 'react';
import { cn } from '@/lib/utils';

export type ThumbCategory =
  | 'tops'
  | 'bottoms'
  | 'outerwear'
  | 'shoes'
  | 'hats'
  | 'accessories';

// Muted per-category swatch colors for the broken-image fallback (hex, no '#').
const CATEGORY_TINT: Record<ThumbCategory, string> = {
  tops: '2e7d8a',
  bottoms: '3b4a6b',
  outerwear: '4a4e54',
  shoes: '6b4a3b',
  hats: '7a5c2e',
  accessories: '5c3b6b',
};

const FALLBACK_TINT = '9aa0a6';

export interface ThumbProps
  extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt'> {
  src: string;
  alt: string;
  category?: ThumbCategory;
}

export function Thumb({ src, alt, category, className, ...rest }: ThumbProps) {
  const [errored, setErrored] = React.useState(false);

  const fallbackSrc = React.useMemo(() => {
    const tint = (category && CATEGORY_TINT[category]) || FALLBACK_TINT;
    const slug = category ?? 'item';
    return `/placeholder/${slug}?c=${tint}&l=${encodeURIComponent(alt || slug)}`;
  }, [category, alt]);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={errored ? fallbackSrc : src}
      alt={alt}
      className={cn('object-cover', className)}
      onError={() => {
        if (!errored) setErrored(true);
      }}
      {...rest}
    />
  );
}

export default Thumb;
